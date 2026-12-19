import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { TaskField } from "@mint/shared";
import { withTenantContext } from "../db/tenant-context.js";
import { recordAuditLog } from "../lib/audit.js";
import { Errors } from "../lib/errors.js";
import { requireAuth, requireTenantAdmin } from "../plugins/auth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TaskActionSchema = z.object({
  outcome: z.enum(["completed", "rejected"]),
  formData: z.record(z.unknown()).default({}),
});

const ReassignTaskSchema = z.object({
  newAssigneeId: z.string().uuid(),
});

function validateRequiredTaskFields(fields: TaskField[], formData: Record<string, unknown>) {
  const missing: string[] = [];
  for (const field of fields) {
    if (!field.required) continue;
    const val = formData[field.key];
    const empty =
      val === undefined ||
      val === null ||
      (typeof val === "string" && val.trim() === "") ||
      (Array.isArray(val) && val.length === 0);
    if (empty && field.defaultValue === undefined) {
      missing.push(field.label || field.key);
    }
  }
  return missing;
}

export async function taskRoutes(app: FastifyInstance) {
  // List tasks (members see their own; admins can pass ?scope=all)
  app.get("/api/v1/tasks", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { status, scope } = request.query as { status?: string; scope?: string };

    const tasks = await withTenantContext(auth.tenantId, async (client) => {
      const conditions: string[] = [];
      const values: unknown[] = [];

      if (!(auth.role === "admin" && scope === "all")) {
        values.push(auth.sub);
        conditions.push(`t.assignee_id = $${values.length}`);
      }
      if (status === "pending" || status === "completed" || status === "rejected") {
        values.push(status);
        conditions.push(`t.status = $${values.length}`);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const res = await client.query(
        `SELECT t.id, t.run_id, t.node_id, t.title, t.description, t.status,
                t.form_data, t.due_at, t.completed_at, t.created_at,
                tt.id AS task_type_id, tt.name AS task_type_name, tt.fields AS task_type_fields,
                u.id AS assignee_id, u.name AS assignee_name, u.email AS assignee_email,
                u.is_active AS assignee_is_active,
                w.name AS workflow_name
         FROM tasks t
         JOIN task_types tt ON tt.id = t.task_type_id
         JOIN users u ON u.id = t.assignee_id
         JOIN workflow_runs r ON r.id = t.run_id
         JOIN workflows w ON w.id = r.workflow_id
         ${where}
         ORDER BY t.created_at DESC`,
        values
      );
      return res.rows;
    });

    return { tasks };
  });

  // Get single task detail (with task type schema)
  app.get("/api/v1/tasks/:taskId", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { taskId } = request.params as { taskId: string };
    if (!UUID_REGEX.test(taskId)) throw Errors.badRequest("Invalid taskId");

    const task = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `SELECT t.id, t.run_id, t.node_id, t.title, t.description, t.status,
                t.form_data, t.due_at, t.completed_at, t.created_at,
                tt.id AS task_type_id, tt.name AS task_type_name, tt.fields AS task_type_fields,
                u.id AS assignee_id, u.name AS assignee_name, u.email AS assignee_email,
                u.is_active AS assignee_is_active,
                w.name AS workflow_name, w.id AS workflow_id
         FROM tasks t
         JOIN task_types tt ON tt.id = t.task_type_id
         JOIN users u ON u.id = t.assignee_id
         JOIN workflow_runs r ON r.id = t.run_id
         JOIN workflows w ON w.id = r.workflow_id
         WHERE t.id = $1`,
        [taskId]
      );
      return res.rows[0];
    });

    if (!task) throw Errors.notFound("Task not found");
    if (auth.role !== "admin" && task.assignee_id !== auth.sub) {
      throw Errors.forbidden("You are not assigned to this task");
    }

    return { task };
  });

  // Complete or Reject a task -> atomically enqueues `resume_run` job on the worker queue!
  app.post("/api/v1/tasks/:taskId/complete", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { taskId } = request.params as { taskId: string };
    if (!UUID_REGEX.test(taskId)) throw Errors.badRequest("Invalid taskId");
    const input = TaskActionSchema.parse(request.body);

    const updated = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query<{
        id: string;
        run_id: string;
        node_id: string;
        assignee_id: string;
        status: string;
        fields: TaskField[];
      }>(
        `SELECT t.id, t.run_id, t.node_id, t.assignee_id, t.status, tt.fields
         FROM tasks t
         JOIN task_types tt ON tt.id = t.task_type_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [taskId]
      );
      const task = res.rows[0];
      if (!task) throw Errors.notFound("Task not found");
      if (task.status !== "pending") {
        throw Errors.conflict(`Task is already '${task.status}'`);
      }
      if (auth.role !== "admin" && task.assignee_id !== auth.sub) {
        throw Errors.forbidden("Only the assigned user or a tenant admin can act on this task");
      }

      if (input.outcome === "completed") {
        const missing = validateRequiredTaskFields(task.fields ?? [], input.formData);
        if (missing.length > 0) {
          throw Errors.validation(`Missing required task fields: ${missing.join(", ")}`, {
            missingFields: missing,
          });
        }
      }

      const updRes = await client.query(
        `UPDATE tasks
         SET status = $1, form_data = $2::jsonb, completed_by = $3, completed_at = NOW()
         WHERE id = $4
         RETURNING id, run_id, node_id, status, form_data, completed_at`,
        [input.outcome, JSON.stringify(input.formData), auth.sub, taskId]
      );

      // Atomically enqueue resume_run job for the dedicated PostgreSQL execution worker
      await client.query(
        `INSERT INTO execution_jobs (tenant_id, run_id, job_type, node_id, payload)
         VALUES ($1, $2, 'resume_run', $3, $4::jsonb)`,
        [
          auth.tenantId,
          task.run_id,
          task.node_id,
          JSON.stringify({
            taskId: task.id,
            outcome: input.outcome,
            formData: input.formData,
            completedBy: auth.sub,
          }),
        ]
      );

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: `task.${input.outcome}`,
        resourceType: "task",
        resourceId: taskId,
        metadata: { runId: task.run_id, nodeId: task.node_id },
      });

      return updRes.rows[0];
    });

    return { task: updated, message: "Task recorded and workflow queued to resume" };
  });

  // Admin: Reassign a pending task (e.g. if assignee was deactivated)
  app.post("/api/v1/tasks/:taskId/reassign", { preHandler: [requireTenantAdmin] }, async (request) => {
    const auth = request.auth!;
    const { taskId } = request.params as { taskId: string };
    if (!UUID_REGEX.test(taskId)) throw Errors.badRequest("Invalid taskId");
    const { newAssigneeId } = ReassignTaskSchema.parse(request.body);

    const updated = await withTenantContext(auth.tenantId, async (client) => {
      const taskRes = await client.query<{ id: string; title: string; status: string; assignee_id: string }>(
        "SELECT id, title, status, assignee_id FROM tasks WHERE id = $1 FOR UPDATE",
        [taskId]
      );
      const task = taskRes.rows[0];
      if (!task) throw Errors.notFound("Task not found");
      if (task.status !== "pending") {
        throw Errors.conflict("Only pending tasks can be reassigned");
      }

      const userRes = await client.query<{ id: string; name: string; is_active: boolean }>(
        "SELECT id, name, is_active FROM users WHERE id = $1",
        [newAssigneeId]
      );
      const newAssignee = userRes.rows[0];
      if (!newAssignee) throw Errors.notFound("Target assignee not found in this tenant");
      if (!newAssignee.is_active) throw Errors.badRequest("Cannot reassign task to a deactivated user");

      const updRes = await client.query(
        `UPDATE tasks SET assignee_id = $1 WHERE id = $2
         RETURNING id, run_id, title, status, assignee_id, updated_at`,
        [newAssigneeId, taskId]
      );

      // Notify new assignee
      await client.query(
        `INSERT INTO notifications (tenant_id, user_id, title, body, link)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          auth.tenantId,
          newAssigneeId,
          `Task Reassigned: ${task.title}`,
          "A pending workflow task has been reassigned to you.",
          `/tasks/${taskId}`,
        ]
      );

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "task.reassigned",
        resourceType: "task",
        resourceId: taskId,
        metadata: { previousAssigneeId: task.assignee_id, newAssigneeId },
      });

      return updRes.rows[0];
    });

    return { task: updated };
  });
}
