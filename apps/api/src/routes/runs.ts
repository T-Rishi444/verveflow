import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantContext } from "../db/tenant-context.js";
import { Errors } from "../lib/errors.js";
import { requireAuth } from "../plugins/auth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RunListQuerySchema = z.object({
  workflowId: z.string().uuid().optional(),
  status: z.enum(["pending", "running", "paused", "completed", "failed"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function runRoutes(app: FastifyInstance) {
  // List workflow runs (run history)
  app.get("/api/v1/runs", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const query = RunListQuerySchema.parse(request.query);

    const runs = await withTenantContext(auth.tenantId, async (client) => {
      const conditions: string[] = [];
      const values: unknown[] = [];

      if (query.workflowId) {
        values.push(query.workflowId);
        conditions.push(`r.workflow_id = $${values.length}`);
      }
      if (query.status) {
        values.push(query.status);
        conditions.push(`r.status = $${values.length}`);
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      values.push(query.limit, query.offset);

      const res = await client.query(
        `SELECT r.id, r.workflow_id, w.name AS workflow_name,
                r.workflow_version_id, v.version_number,
                r.status, r.trigger_mode, r.trigger_payload,
                r.current_node_id, r.final_output, r.error_message,
                r.started_at, r.completed_at, r.created_at, r.updated_at
         FROM workflow_runs r
         JOIN workflows w ON w.id = r.workflow_id
         JOIN workflow_versions v ON v.id = r.workflow_version_id
         ${where}
         ORDER BY r.created_at DESC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values
      );
      return res.rows;
    });

    return { runs };
  });

  // Get full run detail including step-by-step node_runs
  app.get("/api/v1/runs/:runId", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { runId } = request.params as { runId: string };
    if (!UUID_REGEX.test(runId)) throw Errors.badRequest("Invalid runId");

    const data = await withTenantContext(auth.tenantId, async (client) => {
      const runRes = await client.query(
        `SELECT r.id, r.workflow_id, w.name AS workflow_name,
                r.workflow_version_id, v.version_number,
                r.status, r.trigger_mode, r.trigger_payload, r.execution_context,
                r.current_node_id, r.final_output, r.error_message,
                r.started_at, r.completed_at, r.created_at, r.updated_at
         FROM workflow_runs r
         JOIN workflows w ON w.id = r.workflow_id
         JOIN workflow_versions v ON v.id = r.workflow_version_id
         WHERE r.id = $1`,
        [runId]
      );
      const run = runRes.rows[0];
      if (!run) throw Errors.notFound("Workflow run not found");

      const nodeRunsRes = await client.query(
        `SELECT id, node_id, node_type, status, input_data, output_data,
                error_message, attempt_count, started_at, completed_at, created_at
         FROM node_runs
         WHERE run_id = $1
         ORDER BY created_at ASC`,
        [runId]
      );

      return { run, nodeRuns: nodeRunsRes.rows };
    });

    return data;
  });

  // Lightweight polling endpoint for async mode
  app.get("/api/v1/runs/:runId/status", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { runId } = request.params as { runId: string };
    if (!UUID_REGEX.test(runId)) throw Errors.badRequest("Invalid runId");

    const state = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `SELECT id, workflow_id, status, current_node_id, final_output, error_message,
                started_at, completed_at, updated_at
         FROM workflow_runs
         WHERE id = $1`,
        [runId]
      );
      return res.rows[0];
    });

    if (!state) throw Errors.notFound("Workflow run not found");
    return state;
  });
}
