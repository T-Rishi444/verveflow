import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  WorkflowGraphSchema,
  validateWorkflowGraph,
  type WorkflowGraph,
} from "@mint/shared";
import { withTenantContext } from "../db/tenant-context.js";
import { recordAuditLog } from "../lib/audit.js";
import { Errors } from "../lib/errors.js";
import { requireAuth } from "../plugins/auth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CreateWorkflowSchema = z.object({
  name: z.string().min(2).max(160),
  description: z.string().max(1000).optional(),
  graph: WorkflowGraphSchema.optional(),
});

const UpdateWorkflowSchema = z.object({
  name: z.string().min(2).max(160).optional(),
  description: z.string().max(1000).nullable().optional(),
});

const SaveDraftSchema = z.object({
  graph: WorkflowGraphSchema,
});

const DEFAULT_GRAPH: WorkflowGraph = {
  nodes: [
    {
      id: "trigger_1",
      type: "trigger",
      label: "API Trigger",
      position: { x: 250, y: 60 },
      config: { description: "Inbound webhook trigger" },
    },
  ],
  edges: [],
};

export async function workflowRoutes(app: FastifyInstance) {
  // List workflows for current tenant
  app.get("/api/v1/workflows", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { status } = request.query as { status?: string };

    const workflows = await withTenantContext(auth.tenantId, async (client) => {
      const params: unknown[] = [];
      let where = "";
      if (status === "active" || status === "archived") {
        params.push(status);
        where = "WHERE w.status = $1";
      }

      const res = await client.query(
        `SELECT w.id, w.name, w.description, w.status, w.webhook_key,
                w.current_version_id, w.published_version_id,
                cv.version_number AS current_version_number,
                pv.version_number AS published_version_number,
                w.created_at, w.updated_at
         FROM workflows w
         LEFT JOIN workflow_versions cv ON cv.id = w.current_version_id
         LEFT JOIN workflow_versions pv ON pv.id = w.published_version_id
         ${where}
         ORDER BY w.updated_at DESC`,
        params
      );
      return res.rows;
    });

    return {
      workflows: workflows.map((w) => ({
        ...w,
        webhookUrl: `/api/v1/hooks/${auth.tenantSlug}/${w.id}`,
      })),
    };
  });

  // Get single workflow + latest draft & published versions
  app.get("/api/v1/workflows/:workflowId", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { workflowId } = request.params as { workflowId: string };
    if (!UUID_REGEX.test(workflowId)) throw Errors.badRequest("Invalid workflowId");

    const data = await withTenantContext(auth.tenantId, async (client) => {
      const wfRes = await client.query(
        `SELECT id, name, description, status, webhook_key,
                current_version_id, published_version_id, created_at, updated_at
         FROM workflows WHERE id = $1`,
        [workflowId]
      );
      const workflow = wfRes.rows[0];
      if (!workflow) throw Errors.notFound("Workflow not found");

      const versionsRes = await client.query(
        `SELECT id, version_number, graph, is_published, published_at, created_at
         FROM workflow_versions
         WHERE workflow_id = $1
         ORDER BY version_number DESC`,
        [workflowId]
      );

      return { workflow, versions: versionsRes.rows };
    });

    return {
      workflow: {
        ...data.workflow,
        webhookUrl: `/api/v1/hooks/${auth.tenantSlug}/${data.workflow.id}`,
      },
      versions: data.versions,
    };
  });

  // Create workflow with initial draft version
  app.post("/api/v1/workflows", { preHandler: [requireAuth] }, async (request, reply) => {
    const auth = request.auth!;
    const input = CreateWorkflowSchema.parse(request.body);
    const initialGraph = input.graph ?? DEFAULT_GRAPH;

    const result = await withTenantContext(auth.tenantId, async (client) => {
      const wfRes = await client.query<{ id: string; name: string; status: string }>(
        `INSERT INTO workflows (tenant_id, name, description, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, description, status, webhook_key, created_at, updated_at`,
        [auth.tenantId, input.name, input.description ?? null, auth.sub]
      );
      const wf = wfRes.rows[0]!;

      const verRes = await client.query<{ id: string; version_number: number }>(
        `INSERT INTO workflow_versions (tenant_id, workflow_id, version_number, graph, is_published, created_by)
         VALUES ($1, $2, 1, $3::jsonb, FALSE, $4)
         RETURNING id, version_number, graph, is_published, created_at`,
        [auth.tenantId, wf.id, JSON.stringify(initialGraph), auth.sub]
      );
      const version = verRes.rows[0]!;

      await client.query(
        "UPDATE workflows SET current_version_id = $1 WHERE id = $2",
        [version.id, wf.id]
      );

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "workflow.created",
        resourceType: "workflow",
        resourceId: wf.id,
        metadata: { name: wf.name },
      });

      return { workflow: { ...wf, current_version_id: version.id }, version };
    });

    return reply.status(201).send({
      workflow: {
        ...result.workflow,
        webhookUrl: `/api/v1/hooks/${auth.tenantSlug}/${result.workflow.id}`,
      },
      version: result.version,
    });
  });

  // Rename / update metadata
  app.patch("/api/v1/workflows/:workflowId", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { workflowId } = request.params as { workflowId: string };
    if (!UUID_REGEX.test(workflowId)) throw Errors.badRequest("Invalid workflowId");
    const input = UpdateWorkflowSchema.parse(request.body);

    const workflow = await withTenantContext(auth.tenantId, async (client) => {
      const sets: string[] = [];
      const values: unknown[] = [];
      if (input.name !== undefined) {
        values.push(input.name);
        sets.push(`name = $${values.length}`);
      }
      if (input.description !== undefined) {
        values.push(input.description);
        sets.push(`description = $${values.length}`);
      }
      if (sets.length === 0) throw Errors.badRequest("No fields provided to update");

      values.push(workflowId);
      const res = await client.query(
        `UPDATE workflows SET ${sets.join(", ")} WHERE id = $${values.length}
         RETURNING id, name, description, status, current_version_id, published_version_id, updated_at`,
        values
      );
      if (res.rowCount === 0) throw Errors.notFound("Workflow not found");

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "workflow.updated",
        resourceType: "workflow",
        resourceId: workflowId,
        metadata: input,
      });

      return res.rows[0];
    });

    return { workflow };
  });

  // Save draft graph (creates a new draft version if current version is already published, preserving immutability)
  app.put("/api/v1/workflows/:workflowId/draft", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { workflowId } = request.params as { workflowId: string };
    if (!UUID_REGEX.test(workflowId)) throw Errors.badRequest("Invalid workflowId");
    const { graph } = SaveDraftSchema.parse(request.body);

    const version = await withTenantContext(auth.tenantId, async (client) => {
      const wfRes = await client.query<{ id: string; current_version_id: string | null }>(
        "SELECT id, current_version_id FROM workflows WHERE id = $1",
        [workflowId]
      );
      const wf = wfRes.rows[0];
      if (!wf) throw Errors.notFound("Workflow not found");

      // Check if current version is mutable draft
      let saved;
      if (wf.current_version_id) {
        const curRes = await client.query<{ id: string; is_published: boolean }>(
          "SELECT id, is_published FROM workflow_versions WHERE id = $1",
          [wf.current_version_id]
        );
        const cur = curRes.rows[0];
        if (cur && !cur.is_published) {
          const updRes = await client.query(
            `UPDATE workflow_versions SET graph = $1::jsonb WHERE id = $2
             RETURNING id, version_number, graph, is_published, created_at`,
            [JSON.stringify(graph), cur.id]
          );
          saved = updRes.rows[0];
        }
      }

      if (!saved) {
        const nextVerRes = await client.query<{ next_num: number }>(
          "SELECT COALESCE(MAX(version_number), 0) + 1 AS next_num FROM workflow_versions WHERE workflow_id = $1",
          [workflowId]
        );
        const nextNum = nextVerRes.rows[0]!.next_num;
        const insRes = await client.query<{ id: string }>(
          `INSERT INTO workflow_versions (tenant_id, workflow_id, version_number, graph, is_published, created_by)
           VALUES ($1, $2, $3, $4::jsonb, FALSE, $5)
           RETURNING id, version_number, graph, is_published, created_at`,
          [auth.tenantId, workflowId, nextNum, JSON.stringify(graph), auth.sub]
        );
        saved = insRes.rows[0]!;
        await client.query(
          "UPDATE workflows SET current_version_id = $1 WHERE id = $2",
          [saved.id, workflowId]
        );
      }

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "workflow.draft_saved",
        resourceType: "workflow",
        resourceId: workflowId,
        metadata: { versionId: saved.id },
      });

      return saved;
    });

    return { version };
  });

  // Publish current draft version (runs FULL semantic graph validation before locking immutably)
  app.post("/api/v1/workflows/:workflowId/publish", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { workflowId } = request.params as { workflowId: string };
    if (!UUID_REGEX.test(workflowId)) throw Errors.badRequest("Invalid workflowId");

    const version = await withTenantContext(auth.tenantId, async (client) => {
      const wfRes = await client.query<{ id: string; current_version_id: string | null }>(
        "SELECT id, current_version_id FROM workflows WHERE id = $1",
        [workflowId]
      );
      const wf = wfRes.rows[0];
      if (!wf || !wf.current_version_id) {
        throw Errors.notFound("Workflow or draft version not found");
      }

      const verRes = await client.query<{
        id: string;
        version_number: number;
        graph: WorkflowGraph;
        is_published: boolean;
      }>(
        "SELECT id, version_number, graph, is_published FROM workflow_versions WHERE id = $1",
        [wf.current_version_id]
      );
      const ver = verRes.rows[0];
      if (!ver) throw Errors.notFound("Workflow version not found");

      if (ver.is_published) {
        throw Errors.badRequest("Current version is already published");
      }

      // Semantic graph validation (Non-Negotiable #4)
      const validation = validateWorkflowGraph(ver.graph);
      if (!validation.valid) {
        throw Errors.validation("Workflow graph failed validation and cannot be published", {
          errors: validation.errors,
        });
      }

      const pubRes = await client.query(
        `UPDATE workflow_versions
         SET is_published = TRUE, published_at = NOW()
         WHERE id = $1
         RETURNING id, version_number, graph, is_published, published_at, created_at`,
        [ver.id]
      );

      await client.query(
        "UPDATE workflows SET published_version_id = $1, status = 'active' WHERE id = $2",
        [ver.id, workflowId]
      );

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "workflow.published",
        resourceType: "workflow",
        resourceId: workflowId,
        metadata: { versionId: ver.id, versionNumber: ver.version_number },
      });

      return pubRes.rows[0];
    });

    return { version };
  });

  // Roll back live version to a previously published immutable snapshot
  app.post("/api/v1/workflows/:workflowId/rollback/:versionId", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { workflowId, versionId } = request.params as { workflowId: string; versionId: string };
    if (!UUID_REGEX.test(workflowId) || !UUID_REGEX.test(versionId)) {
      throw Errors.badRequest("Invalid workflowId or versionId");
    }

    const version = await withTenantContext(auth.tenantId, async (client) => {
      const verRes = await client.query<{
        id: string;
        version_number: number;
        is_published: boolean;
      }>(
        `SELECT id, version_number, is_published
         FROM workflow_versions
         WHERE id = $1 AND workflow_id = $2`,
        [versionId, workflowId]
      );
      const target = verRes.rows[0];
      if (!target) throw Errors.notFound("Target version not found");
      if (!target.is_published) {
        throw Errors.badRequest("Can only roll back to a previously published version");
      }

      await client.query(
        "UPDATE workflows SET published_version_id = $1, current_version_id = $1 WHERE id = $2",
        [target.id, workflowId]
      );

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "workflow.rolled_back",
        resourceType: "workflow",
        resourceId: workflowId,
        metadata: { targetVersionId: target.id, versionNumber: target.version_number },
      });

      return target;
    });

    return { rolledBackTo: version };
  });

  // Duplicate workflow
  app.post("/api/v1/workflows/:workflowId/duplicate", { preHandler: [requireAuth] }, async (request, reply) => {
    const auth = request.auth!;
    const { workflowId } = request.params as { workflowId: string };
    if (!UUID_REGEX.test(workflowId)) throw Errors.badRequest("Invalid workflowId");

    const created = await withTenantContext(auth.tenantId, async (client) => {
      const wfRes = await client.query<{
        name: string;
        description: string | null;
        current_version_id: string | null;
      }>(
        "SELECT name, description, current_version_id FROM workflows WHERE id = $1",
        [workflowId]
      );
      const src = wfRes.rows[0];
      if (!src) throw Errors.notFound("Workflow not found");

      let srcGraph: WorkflowGraph = DEFAULT_GRAPH;
      if (src.current_version_id) {
        const verRes = await client.query<{ graph: WorkflowGraph }>(
          "SELECT graph FROM workflow_versions WHERE id = $1",
          [src.current_version_id]
        );
        if (verRes.rows[0]) srcGraph = verRes.rows[0].graph;
      }

      const newWfRes = await client.query<{ id: string; name: string }>(
        `INSERT INTO workflows (tenant_id, name, description, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, description, status, webhook_key, created_at, updated_at`,
        [auth.tenantId, `${src.name} (Copy)`, src.description, auth.sub]
      );
      const newWf = newWfRes.rows[0]!;

      const newVerRes = await client.query<{ id: string }>(
        `INSERT INTO workflow_versions (tenant_id, workflow_id, version_number, graph, is_published, created_by)
         VALUES ($1, $2, 1, $3::jsonb, FALSE, $4)
         RETURNING id`,
        [auth.tenantId, newWf.id, JSON.stringify(srcGraph), auth.sub]
      );
      await client.query(
        "UPDATE workflows SET current_version_id = $1 WHERE id = $2",
        [newVerRes.rows[0]!.id, newWf.id]
      );

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "workflow.duplicated",
        resourceType: "workflow",
        resourceId: newWf.id,
        metadata: { sourceWorkflowId: workflowId },
      });

      return newWf;
    });

    return reply.status(201).send({ workflow: created });
  });

  // Archive workflow
  app.post("/api/v1/workflows/:workflowId/archive", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { workflowId } = request.params as { workflowId: string };
    if (!UUID_REGEX.test(workflowId)) throw Errors.badRequest("Invalid workflowId");

    const workflow = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `UPDATE workflows SET status = 'archived' WHERE id = $1
         RETURNING id, name, status, updated_at`,
        [workflowId]
      );
      if (res.rowCount === 0) throw Errors.notFound("Workflow not found");

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "workflow.archived",
        resourceType: "workflow",
        resourceId: workflowId,
      });

      return res.rows[0];
    });

    return { workflow };
  });

  // Delete workflow (allows deleting drafts/versions cleanly)
  app.delete("/api/v1/workflows/:workflowId", { preHandler: [requireAuth] }, async (request, reply) => {
    const auth = request.auth!;
    const { workflowId } = request.params as { workflowId: string };
    if (!UUID_REGEX.test(workflowId)) throw Errors.badRequest("Invalid workflowId");

    await withTenantContext(auth.tenantId, async (client) => {
      // Allow deleting immutable versions strictly when deleting their parent workflow explicitly
      await client.query("SELECT set_config('app.allow_tenant_delete', 'true', true)");
      const res = await client.query("DELETE FROM workflows WHERE id = $1 RETURNING id", [workflowId]);
      if (res.rowCount === 0) throw Errors.notFound("Workflow not found");

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "workflow.deleted",
        resourceType: "workflow",
        resourceId: workflowId,
      });
    });

    return reply.status(204).send();
  });
}
