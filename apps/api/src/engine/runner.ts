import type { EdgeBranch, WorkflowEdge, WorkflowGraph, WorkflowNode } from "@mint/shared";
import { getEnv } from "../config/env.js";
import { withTenantContext } from "../db/tenant-context.js";
import { evaluateCondition } from "./condition.js";
import { resolveTemplateToString, type ExecutionContext } from "./template.js";
import { executeWebhookNode } from "./webhook-runner.js";

/** Pure helper: returns the single trigger node of a graph. */
export function findTriggerNode(graph: WorkflowGraph): WorkflowNode | undefined {
  return graph.nodes.find((n) => n.type === "trigger");
}

/** Pure helper: finds the outgoing edge matching a specific branch (with sensible fallback to 'default'). */
export function findNextEdge(
  graph: WorkflowGraph,
  sourceNodeId: string,
  branch: EdgeBranch = "default"
): WorkflowEdge | undefined {
  const outgoing = graph.edges.filter((e) => e.source === sourceNodeId);
  if (outgoing.length === 0) return undefined;
  const exact = outgoing.find((e) => e.branch === branch);
  if (exact) return exact;
  if (branch === "success") {
    return outgoing.find((e) => e.branch === "default");
  }
  return undefined;
}

/** Pure helper: retrieves a node by id from a graph. */
export function findNodeById(graph: WorkflowGraph, nodeId: string): WorkflowNode | undefined {
  return graph.nodes.find((n) => n.id === nodeId);
}

export interface ExecutionJobPayload {
  jobId: string;
  tenantId: string;
  runId: string;
  jobType: "start_run" | "resume_run";
  nodeId: string | null;
  payload: Record<string, unknown>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Executes a workflow run from either:
 *  - `start_run`: beginning at the pinned version's Trigger node
 *  - `resume_run`: continuing from a paused Task node after completion/rejection
 *
 * Every node transition is checkpointed in PostgreSQL under strict tenant RLS so
 * execution state reliably survives crashes and server restarts.
 */
export async function executeWorkflowJob(job: ExecutionJobPayload): Promise<void> {
  const env = getEnv();

  // Load run + immutable pinned workflow version snapshot inside tenant context
  const loaded = await withTenantContext(job.tenantId, async (client) => {
    const res = await client.query<{
      run_status: string;
      trigger_payload: Record<string, unknown>;
      execution_context: ExecutionContext;
      graph: WorkflowGraph;
    }>(
      `SELECT r.status AS run_status,
              r.trigger_payload,
              r.execution_context,
              v.graph
       FROM workflow_runs r
       JOIN workflow_versions v ON v.id = r.workflow_version_id
       WHERE r.id = $1`,
      [job.runId]
    );
    return res.rows[0];
  });

  if (!loaded) {
    throw new Error(`WorkflowRun ${job.runId} not found for tenant ${job.tenantId}`);
  }

  // If already terminal, treat job as idempotent no-op
  if (loaded.run_status === "completed" || loaded.run_status === "failed") {
    return;
  }

  const graph = loaded.graph;
  const context: ExecutionContext =
    loaded.execution_context && Object.keys(loaded.execution_context).length > 0
      ? loaded.execution_context
      : { trigger: { payload: loaded.trigger_payload, receivedAt: new Date().toISOString() }, nodes: {} };

  if (!context.nodes) context.nodes = {};

  let currentNode: WorkflowNode | undefined;

  if (job.jobType === "start_run") {
    currentNode = findTriggerNode(graph);
    if (!currentNode) {
      await markRunFailed(job.tenantId, job.runId, "Workflow version has no trigger node");
      return;
    }

    // Mark run as running
    await withTenantContext(job.tenantId, async (client) => {
      await client.query(
        `UPDATE workflow_runs
         SET status = 'running', started_at = COALESCE(started_at, NOW()), current_node_id = $2
         WHERE id = $1`,
        [job.runId, currentNode!.id]
      );
    });
  } else {
    // resume_run from paused Task node
    const taskNodeId = job.nodeId;
    if (!taskNodeId) {
      await markRunFailed(job.tenantId, job.runId, "Resume job missing nodeId");
      return;
    }
    const taskNode = findNodeById(graph, taskNodeId);
    if (!taskNode) {
      await markRunFailed(job.tenantId, job.runId, `Paused node '${taskNodeId}' not found in pinned version`);
      return;
    }

    const outcome = job.payload.outcome === "rejected" ? "rejected" : "completed";
    const taskOutput = {
      taskId: job.payload.taskId,
      outcome,
      formData: job.payload.formData ?? {},
      completedBy: job.payload.completedBy ?? null,
      completedAt: new Date().toISOString(),
    };

    context.nodes[taskNodeId] = {
      status: outcome === "completed" ? "completed" : "failed",
      output: taskOutput,
    };

    await withTenantContext(job.tenantId, async (client) => {
      await client.query(
        `INSERT INTO node_runs (tenant_id, run_id, node_id, node_type, status, output_data, completed_at)
         VALUES ($1, $2, $3, 'task', $4, $5::jsonb, NOW())
         ON CONFLICT (tenant_id, run_id, node_id)
         DO UPDATE SET status = EXCLUDED.status,
                       output_data = EXCLUDED.output_data,
                       completed_at = NOW()`,
        [
          job.tenantId,
          job.runId,
          taskNodeId,
          outcome === "completed" ? "completed" : "failed",
          JSON.stringify(taskOutput),
        ]
      );

      await client.query(
        `UPDATE workflow_runs
         SET status = 'running', execution_context = $2::jsonb
         WHERE id = $1`,
        [job.runId, JSON.stringify(context)]
      );
    });

    const nextBranch: EdgeBranch = outcome === "completed" ? "success" : "failure";
    const nextEdge = findNextEdge(graph, taskNodeId, nextBranch);
    if (!nextEdge) {
      // No downstream node on that branch -> run finishes cleanly!
      await markRunCompleted(job.tenantId, job.runId, context, taskOutput);
      return;
    }
    currentNode = findNodeById(graph, nextEdge.target);
    if (!currentNode) {
      await markRunFailed(job.tenantId, job.runId, `Next node '${nextEdge.target}' not found`);
      return;
    }
  }

  // Main traversal loop (safety cap prevents runaway graphs)
  const MAX_STEPS = 100;
  let steps = 0;
  let lastOutput: unknown = context.trigger.payload;

  while (currentNode) {
    steps += 1;
    if (steps > MAX_STEPS) {
      await markRunFailed(job.tenantId, job.runId, `Execution exceeded maximum step limit (${MAX_STEPS})`);
      return;
    }

    const node = currentNode;

    // ── TRIGGER NODE ──────────────────────────────────────────────────────────
    if (node.type === "trigger") {
      const output = { payload: context.trigger.payload };
      context.nodes[node.id] = { status: "completed", output };
      lastOutput = output;

      await checkpointNodeComplete(job.tenantId, job.runId, node, null, output, context);

      const nextEdge = findNextEdge(graph, node.id, "default");
      if (!nextEdge) {
        await markRunCompleted(job.tenantId, job.runId, context, output);
        return;
      }
      currentNode = findNodeById(graph, nextEdge.target);
      continue;
    }

    // ── CONDITION NODE ────────────────────────────────────────────────────────
    if (node.type === "condition") {
      const evaluation = evaluateCondition(node.config, context);
      const output = {
        result: evaluation.passed,
        combinator: evaluation.combinator,
        rules: evaluation.rules,
      };
      context.nodes[node.id] = { status: "completed", output };
      lastOutput = output;

      await checkpointNodeComplete(job.tenantId, job.runId, node, node.config, output, context);

      const branch: EdgeBranch = evaluation.passed ? "true" : "false";
      const nextEdge = findNextEdge(graph, node.id, branch);
      if (!nextEdge) {
        await markRunFailed(
          job.tenantId,
          job.runId,
          `Condition node '${node.id}' missing '${branch}' outgoing edge`
        );
        return;
      }
      currentNode = findNodeById(graph, nextEdge.target);
      continue;
    }

    // ── OUTBOUND WEBHOOK NODE ─────────────────────────────────────────────────
    if (node.type === "webhook") {
      await checkpointNodeStart(job.tenantId, job.runId, node, node.config);

      let webhookResult;
      try {
        webhookResult = await executeWebhookNode(node, context, {
          allowPrivateIps: env.WEBHOOK_ALLOW_PRIVATE_IPS,
          maxResponseBytes: env.WEBHOOK_MAX_RESPONSE_BYTES,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        webhookResult = {
          ok: false,
          statusCode: null,
          headers: {},
          body: null,
          attempts: 1,
          error: message,
          durationMs: 0,
        };
      }

      const output = {
        ok: webhookResult.ok,
        statusCode: webhookResult.statusCode,
        body: webhookResult.body,
        attempts: webhookResult.attempts,
        durationMs: webhookResult.durationMs,
        error: webhookResult.error ?? null,
      };

      context.nodes[node.id] = {
        status: webhookResult.ok ? "completed" : "failed",
        output,
      };
      lastOutput = output;

      if (webhookResult.ok) {
        await checkpointNodeComplete(job.tenantId, job.runId, node, node.config, output, context, webhookResult.attempts);
        const nextEdge = findNextEdge(graph, node.id, "success");
        if (!nextEdge) {
          await markRunCompleted(job.tenantId, job.runId, context, output);
          return;
        }
        currentNode = findNodeById(graph, nextEdge.target);
        continue;
      }

      // Webhook failed: either route to 'failure' branch or halt run
      await checkpointNodeFailed(
        job.tenantId,
        job.runId,
        node,
        node.config,
        output,
        context,
        webhookResult.error ?? "Webhook failed",
        webhookResult.attempts
      );

      if (node.config.onFailure === "branch") {
        const failureEdge = findNextEdge(graph, node.id, "failure");
        if (failureEdge) {
          currentNode = findNodeById(graph, failureEdge.target);
          continue;
        }
      }

      await markRunFailed(job.tenantId, job.runId, webhookResult.error ?? "Webhook node failed");
      return;
    }

    // ── TASK NODE (Pause & Resume) ────────────────────────────────────────────
    if (node.type === "task") {
      const resolvedAssignee =
        node.config.assigneeMode === "template" && node.config.assigneeTemplate
          ? resolveTemplateToString(node.config.assigneeTemplate, context)
          : node.config.assigneeId ?? "";

      if (!UUID_REGEX.test(resolvedAssignee)) {
        await markRunFailed(
          job.tenantId,
          job.runId,
          `Task node '${node.id}' resolved invalid assignee user ID '${resolvedAssignee}'`
        );
        return;
      }

      const resolvedTitle = resolveTemplateToString(node.config.title, context);
      const resolvedDesc = node.config.description
        ? resolveTemplateToString(node.config.description, context)
        : null;
      const dueAt = node.config.dueInHours
        ? new Date(Date.now() + node.config.dueInHours * 3600_000).toISOString()
        : null;

      const taskCreated = await withTenantContext(job.tenantId, async (client) => {
        // Verify assignee belongs to this tenant
        const userRes = await client.query<{ id: string; is_active: boolean }>(
          "SELECT id, is_active FROM users WHERE id = $1",
          [resolvedAssignee]
        );
        if (!userRes.rows[0]) {
          throw new Error(`Assignee user '${resolvedAssignee}' does not belong to this tenant`);
        }

        // Verify task type belongs to this tenant
        const ttRes = await client.query<{ id: string }>(
          "SELECT id FROM task_types WHERE id = $1",
          [node.config.taskTypeId]
        );
        if (!ttRes.rows[0]) {
          throw new Error(`Task type '${node.config.taskTypeId}' not found in this tenant`);
        }

        const taskRes = await client.query<{ id: string }>(
          `INSERT INTO tasks (tenant_id, run_id, node_id, task_type_id, assignee_id, title, description, status, due_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
           RETURNING id`,
          [
            job.tenantId,
            job.runId,
            node.id,
            node.config.taskTypeId,
            resolvedAssignee,
            resolvedTitle,
            resolvedDesc,
            dueAt,
          ]
        );
        const taskId = taskRes.rows[0]!.id;

        // Notify assignee with direct link to the task form
        await client.query(
          `INSERT INTO notifications (tenant_id, user_id, title, body, link)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            job.tenantId,
            resolvedAssignee,
            `New Task Assigned: ${resolvedTitle}`,
            resolvedDesc ?? "You have a new workflow task awaiting your action.",
            `/tasks/${taskId}`,
          ]
        );

        // Checkpoint paused state
        await client.query(
          `INSERT INTO node_runs (tenant_id, run_id, node_id, node_type, status, input_data, started_at)
           VALUES ($1, $2, $3, 'task', 'paused', $4::jsonb, NOW())
           ON CONFLICT (tenant_id, run_id, node_id)
           DO UPDATE SET status = 'paused', input_data = EXCLUDED.input_data, started_at = NOW()`,
          [
            job.tenantId,
            job.runId,
            node.id,
            JSON.stringify({ taskId, assigneeId: resolvedAssignee, title: resolvedTitle }),
          ]
        );

        await client.query(
          `UPDATE workflow_runs
           SET status = 'paused', current_node_id = $2, execution_context = $3::jsonb
           WHERE id = $1`,
          [job.runId, node.id, JSON.stringify(context)]
        );

        return taskId;
      }).catch(async (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        await markRunFailed(job.tenantId, job.runId, msg);
        return null;
      });

      // Either paused successfully or failed cleanly — stop traversal
      void taskCreated;
      return;
    }
  }

  await markRunCompleted(job.tenantId, job.runId, context, lastOutput);
}

async function checkpointNodeStart(
  tenantId: string,
  runId: string,
  node: WorkflowNode,
  input: unknown
) {
  await withTenantContext(tenantId, async (client) => {
    await client.query(
      `INSERT INTO node_runs (tenant_id, run_id, node_id, node_type, status, input_data, started_at)
       VALUES ($1, $2, $3, $4, 'running', $5::jsonb, NOW())
       ON CONFLICT (tenant_id, run_id, node_id)
       DO UPDATE SET status = 'running', input_data = EXCLUDED.input_data, started_at = NOW()`,
      [tenantId, runId, node.id, node.type, JSON.stringify(input ?? null)]
    );
    await client.query(
      "UPDATE workflow_runs SET current_node_id = $2 WHERE id = $1",
      [runId, node.id]
    );
  });
}

async function checkpointNodeComplete(
  tenantId: string,
  runId: string,
  node: WorkflowNode,
  input: unknown,
  output: unknown,
  context: ExecutionContext,
  attempts = 1
) {
  await withTenantContext(tenantId, async (client) => {
    await client.query(
      `INSERT INTO node_runs (tenant_id, run_id, node_id, node_type, status, input_data, output_data, attempt_count, started_at, completed_at)
       VALUES ($1, $2, $3, $4, 'completed', $5::jsonb, $6::jsonb, $7, NOW(), NOW())
       ON CONFLICT (tenant_id, run_id, node_id)
       DO UPDATE SET status = 'completed',
                     output_data = EXCLUDED.output_data,
                     attempt_count = EXCLUDED.attempt_count,
                     completed_at = NOW()`,
      [tenantId, runId, node.id, node.type, JSON.stringify(input ?? null), JSON.stringify(output ?? null), attempts]
    );
    await client.query(
      "UPDATE workflow_runs SET execution_context = $2::jsonb, current_node_id = $3 WHERE id = $1",
      [runId, JSON.stringify(context), node.id]
    );
  });
}

async function checkpointNodeFailed(
  tenantId: string,
  runId: string,
  node: WorkflowNode,
  input: unknown,
  output: unknown,
  context: ExecutionContext,
  errorMessage: string,
  attempts = 1
) {
  await withTenantContext(tenantId, async (client) => {
    await client.query(
      `INSERT INTO node_runs (tenant_id, run_id, node_id, node_type, status, input_data, output_data, error_message, attempt_count, started_at, completed_at)
       VALUES ($1, $2, $3, $4, 'failed', $5::jsonb, $6::jsonb, $7, $8, NOW(), NOW())
       ON CONFLICT (tenant_id, run_id, node_id)
       DO UPDATE SET status = 'failed',
                     output_data = EXCLUDED.output_data,
                     error_message = EXCLUDED.error_message,
                     attempt_count = EXCLUDED.attempt_count,
                     completed_at = NOW()`,
      [
        tenantId,
        runId,
        node.id,
        node.type,
        JSON.stringify(input ?? null),
        JSON.stringify(output ?? null),
        errorMessage,
        attempts,
      ]
    );
    await client.query(
      "UPDATE workflow_runs SET execution_context = $2::jsonb, current_node_id = $3 WHERE id = $1",
      [runId, JSON.stringify(context), node.id]
    );
  });
}

async function markRunCompleted(
  tenantId: string,
  runId: string,
  context: ExecutionContext,
  finalOutput: unknown
) {
  await withTenantContext(tenantId, async (client) => {
    await client.query(
      `UPDATE workflow_runs
       SET status = 'completed',
           execution_context = $2::jsonb,
           final_output = $3::jsonb,
           current_node_id = NULL,
           completed_at = NOW()
       WHERE id = $1`,
      [runId, JSON.stringify(context), JSON.stringify(finalOutput ?? null)]
    );
  });
}

async function markRunFailed(tenantId: string, runId: string, errorMessage: string) {
  await withTenantContext(tenantId, async (client) => {
    await client.query(
      `UPDATE workflow_runs
       SET status = 'failed',
           error_message = $2,
           completed_at = NOW()
       WHERE id = $1`,
      [runId, errorMessage]
    );
  });
}
