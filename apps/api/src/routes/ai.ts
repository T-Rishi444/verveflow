import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  WorkflowGraphSchema,
  validateWorkflowGraph,
  type WorkflowGraph,
  type GraphValidationError,
} from "@mint/shared";
import { withTenantContext } from "../db/tenant-context.js";
import { generateAiCopilotReply, type TenantAiContext } from "../ai/llm-client.js";
import { recordAuditLog } from "../lib/audit.js";
import { Errors } from "../lib/errors.js";
import { requireAuth } from "../plugins/auth.js";

const CopilotRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().min(1).max(8000),
      })
    )
    .min(1)
    .max(30),
  currentDraftGraph: z.unknown().optional(),
});

const AcceptWorkflowSchema = z.object({
  name: z.string().min(2).max(160),
  description: z.string().max(1000).optional(),
  graph: WorkflowGraphSchema,
  publishImmediately: z.boolean().default(false),
});

/**
 * Verifies that every taskTypeId and static assigneeId referenced inside an AI-generated
 * workflow graph actually belongs to the requesting tenant (defense-in-depth against hallucinated
 * or cross-tenant UUIDs).
 */
export function validateTenantOwnershipOfGraph(
  graph: WorkflowGraph,
  ctx: TenantAiContext
): GraphValidationError[] {
  const validTaskTypeIds = new Set(ctx.taskTypes.map((t) => t.id));
  const validUserIds = new Set(ctx.users.map((u) => u.id));
  const errors: GraphValidationError[] = [];

  for (const node of graph.nodes) {
    if (node.type !== "task") continue;
    if (!validTaskTypeIds.has(node.config.taskTypeId)) {
      errors.push({
        code: "INVALID_TENANT_TASK_TYPE",
        nodeId: node.id,
        message: `Task node '${node.label}' references taskTypeId '${node.config.taskTypeId}' which does not belong to this tenant`,
      });
    }
    if (
      node.config.assigneeMode === "static" &&
      node.config.assigneeId &&
      !validUserIds.has(node.config.assigneeId)
    ) {
      errors.push({
        code: "INVALID_TENANT_ASSIGNEE",
        nodeId: node.id,
        message: `Task node '${node.label}' references assigneeId '${node.config.assigneeId}' which is not an active user in this tenant`,
      });
    }
  }
  return errors;
}

export async function aiRoutes(app: FastifyInstance) {
  /**
   * Multi-turn AI Workflow Copilot.
   * Strictly loads ONLY the requesting tenant's task types & active users under RLS.
   * Validates any generated graph against the EXACT same `validateWorkflowGraph()` schema
   * as manual workflow publishing before returning it to the UI for human review.
   */
  app.post("/api/v1/ai/workflow-copilot", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const input = CopilotRequestSchema.parse(request.body);

    // Load strictly tenant-scoped context under PostgreSQL RLS
    const tenantContext = await withTenantContext(auth.tenantId, async (client) => {
      const tenantRes = await client.query<{ name: string; slug: string }>(
        "SELECT name, slug FROM tenants WHERE id = $1",
        [auth.tenantId]
      );
      const taskTypesRes = await client.query<{
        id: string;
        name: string;
        description: string | null;
        fields: Array<{ key: string; label: string; type: string; required?: boolean }>;
      }>(
        "SELECT id, name, description, fields FROM task_types ORDER BY name ASC"
      );
      const usersRes = await client.query<{
        id: string;
        name: string;
        email: string;
        role: string;
      }>(
        "SELECT id, name, email, role FROM users WHERE is_active = TRUE ORDER BY name ASC"
      );

      const tenant = tenantRes.rows[0];
      if (!tenant) throw Errors.notFound("Tenant not found");

      return {
        tenantSlug: tenant.slug,
        tenantName: tenant.name,
        taskTypes: taskTypesRes.rows,
        users: usersRes.rows,
      } satisfies TenantAiContext;
    });

    const messages = [...input.messages];
    if (input.currentDraftGraph) {
      messages.push({
        role: "user",
        content: `Here is the current draft workflow graph being modified:\n${JSON.stringify(input.currentDraftGraph)}`,
      });
    }

    const aiReply = await generateAiCopilotReply(tenantContext, messages);

    if (aiReply.mode === "clarify") {
      return {
        mode: "clarify",
        message: aiReply.message,
        questions: aiReply.questions,
      };
    }

    // Validate generated graph using the EXACT same semantic validator as manual workflows
    const parsedGraph = WorkflowGraphSchema.safeParse(aiReply.graph);
    if (!parsedGraph.success) {
      return {
        mode: "invalid_graph",
        message: aiReply.message,
        workflowName: aiReply.workflowName,
        workflowDescription: aiReply.workflowDescription,
        graph: aiReply.graph,
        validationErrors: parsedGraph.error.issues.map((i) => ({
          code: "SCHEMA_INVALID",
          message: `${i.path.join(".") || "graph"}: ${i.message}`,
        })),
      };
    }

    const semantic = validateWorkflowGraph(parsedGraph.data);
    const ownershipErrors = validateTenantOwnershipOfGraph(parsedGraph.data, tenantContext);
    const allErrors = [...semantic.errors, ...ownershipErrors];

    if (allErrors.length > 0) {
      return {
        mode: "invalid_graph",
        message: aiReply.message,
        workflowName: aiReply.workflowName,
        workflowDescription: aiReply.workflowDescription,
        graph: parsedGraph.data,
        validationErrors: allErrors,
      };
    }

    return {
      mode: "workflow",
      message: aiReply.message,
      workflowName: aiReply.workflowName ?? "AI-Generated Workflow",
      workflowDescription: aiReply.workflowDescription ?? "",
      graph: parsedGraph.data,
      validationErrors: [],
    };
  });

  /**
   * Explicit human acceptance endpoint: validates the graph again on the server,
   * saves it as a draft workflow (and optionally publishes it immediately), and logs audit.
   */
  app.post("/api/v1/ai/accept-workflow", { preHandler: [requireAuth] }, async (request, reply) => {
    const auth = request.auth!;
    const input = AcceptWorkflowSchema.parse(request.body);

    const validation = validateWorkflowGraph(input.graph);
    if (!validation.valid) {
      throw Errors.validation("Generated workflow failed validation and cannot be saved", {
        errors: validation.errors,
      });
    }

    const created = await withTenantContext(auth.tenantId, async (client) => {
      const taskTypesRes = await client.query<{
        id: string;
        name: string;
        description: string | null;
        fields: Array<{ key: string; label: string; type: string; required?: boolean }>;
      }>("SELECT id, name, description, fields FROM task_types");
      const usersRes = await client.query<{
        id: string;
        name: string;
        email: string;
        role: string;
      }>("SELECT id, name, email, role FROM users WHERE is_active = TRUE");

      const ownershipErrors = validateTenantOwnershipOfGraph(input.graph, {
        tenantSlug: auth.tenantSlug,
        tenantName: auth.tenantSlug,
        taskTypes: taskTypesRes.rows,
        users: usersRes.rows,
      });
      if (ownershipErrors.length > 0) {
        throw Errors.validation("Generated workflow references invalid tenant resources", {
          errors: ownershipErrors,
        });
      }

      const wfRes = await client.query<{ id: string; name: string }>(
        `INSERT INTO workflows (tenant_id, name, description, status, created_by)
         VALUES ($1, $2, $3, 'active', $4)
         RETURNING id, name, description, status, webhook_key, created_at, updated_at`,
        [auth.tenantId, input.name, input.description ?? null, auth.sub]
      );
      const wf = wfRes.rows[0]!;

      const publishedAt = input.publishImmediately ? new Date().toISOString() : null;
      const verRes = await client.query<{ id: string; version_number: number }>(
        `INSERT INTO workflow_versions (tenant_id, workflow_id, version_number, graph, is_published, published_at, created_by)
         VALUES ($1, $2, 1, $3::jsonb, $4::boolean, $5::timestamptz, $6)
         RETURNING id, version_number, is_published, published_at`,
        [auth.tenantId, wf.id, JSON.stringify(input.graph), input.publishImmediately, publishedAt, auth.sub]
      );
      const ver = verRes.rows[0]!;

      const publishedVersionId = input.publishImmediately ? ver.id : null;
      await client.query(
        `UPDATE workflows
         SET current_version_id = $1::uuid,
             published_version_id = $2::uuid
         WHERE id = $3::uuid`,
        [ver.id, publishedVersionId, wf.id]
      );

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: input.publishImmediately ? "workflow.ai_accepted_published" : "workflow.ai_accepted_draft",
        resourceType: "workflow",
        resourceId: wf.id,
        metadata: { name: wf.name, versionId: ver.id },
      });

      return { workflow: wf, version: ver };
    });

    return reply.status(201).send(created);
  });
}
