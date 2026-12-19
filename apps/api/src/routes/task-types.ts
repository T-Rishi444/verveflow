import type { FastifyInstance } from "fastify";
import { TaskTypeDefinitionSchema } from "@mint/shared";
import { withTenantContext } from "../db/tenant-context.js";
import { recordAuditLog } from "../lib/audit.js";
import { Errors } from "../lib/errors.js";
import { requireAuth, requireTenantAdmin } from "../plugins/auth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function taskTypeRoutes(app: FastifyInstance) {
  app.get("/api/v1/task-types", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const taskTypes = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `SELECT id, name, description, fields, created_at, updated_at
         FROM task_types
         ORDER BY name ASC`
      );
      return res.rows;
    });
    return { taskTypes };
  });

  app.get("/api/v1/task-types/:taskTypeId", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { taskTypeId } = request.params as { taskTypeId: string };
    if (!UUID_REGEX.test(taskTypeId)) throw Errors.badRequest("Invalid taskTypeId");

    const taskType = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        "SELECT id, name, description, fields, created_at, updated_at FROM task_types WHERE id = $1",
        [taskTypeId]
      );
      return res.rows[0];
    });
    if (!taskType) throw Errors.notFound("Task type not found");
    return { taskType };
  });

  app.post("/api/v1/task-types", { preHandler: [requireTenantAdmin] }, async (request, reply) => {
    const auth = request.auth!;
    const input = TaskTypeDefinitionSchema.parse(request.body);

    const taskType = await withTenantContext(auth.tenantId, async (client) => {
      try {
        const res = await client.query<{ id: string; name: string }>(
          `INSERT INTO task_types (tenant_id, name, description, fields)
           VALUES ($1, $2, $3, $4::jsonb)
           RETURNING id, name, description, fields, created_at, updated_at`,
          [auth.tenantId, input.name, input.description ?? null, JSON.stringify(input.fields)]
        );
        const created = res.rows[0]!;
        await recordAuditLog(client, {
          tenantId: auth.tenantId,
          userId: auth.sub,
          action: "task_type.created",
          resourceType: "task_type",
          resourceId: created.id,
          metadata: { name: created.name },
        });
        return created;
      } catch (err: unknown) {
        if ((err as { code?: string }).code === "23505") {
          throw Errors.conflict(`Task type '${input.name}' already exists`);
        }
        throw err;
      }
    });

    return reply.status(201).send({ taskType });
  });

  app.put("/api/v1/task-types/:taskTypeId", { preHandler: [requireTenantAdmin] }, async (request) => {
    const auth = request.auth!;
    const { taskTypeId } = request.params as { taskTypeId: string };
    if (!UUID_REGEX.test(taskTypeId)) throw Errors.badRequest("Invalid taskTypeId");
    const input = TaskTypeDefinitionSchema.parse(request.body);

    const taskType = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `UPDATE task_types
         SET name = $1, description = $2, fields = $3::jsonb
         WHERE id = $4
         RETURNING id, name, description, fields, created_at, updated_at`,
        [input.name, input.description ?? null, JSON.stringify(input.fields), taskTypeId]
      );
      if (res.rowCount === 0) throw Errors.notFound("Task type not found");
      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "task_type.updated",
        resourceType: "task_type",
        resourceId: taskTypeId,
        metadata: { name: input.name },
      });
      return res.rows[0];
    });

    return { taskType };
  });

  app.delete("/api/v1/task-types/:taskTypeId", { preHandler: [requireTenantAdmin] }, async (request, reply) => {
    const auth = request.auth!;
    const { taskTypeId } = request.params as { taskTypeId: string };
    if (!UUID_REGEX.test(taskTypeId)) throw Errors.badRequest("Invalid taskTypeId");

    await withTenantContext(auth.tenantId, async (client) => {
      try {
        const res = await client.query("DELETE FROM task_types WHERE id = $1 RETURNING id", [taskTypeId]);
        if (res.rowCount === 0) throw Errors.notFound("Task type not found");
        await recordAuditLog(client, {
          tenantId: auth.tenantId,
          userId: auth.sub,
          action: "task_type.deleted",
          resourceType: "task_type",
          resourceId: taskTypeId,
        });
      } catch (err: unknown) {
        if ((err as { code?: string }).code === "23503") {
          throw Errors.conflict("Task type is referenced by existing tasks and cannot be deleted");
        }
        throw err;
      }
    });

    return reply.status(204).send();
  });
}
