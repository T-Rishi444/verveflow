import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantContext } from "../db/tenant-context.js";
import { requireTenantAdmin } from "../plugins/auth.js";

const AuditQuerySchema = z.object({
  resourceType: z.string().optional(),
  resourceId: z.string().optional(),
  action: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function auditLogRoutes(app: FastifyInstance) {
  app.get("/api/v1/audit-logs", { preHandler: [requireTenantAdmin] }, async (request) => {
    const auth = request.auth!;
    const query = AuditQuerySchema.parse(request.query);

    const rows = await withTenantContext(auth.tenantId, async (client) => {
      const conditions: string[] = [];
      const values: unknown[] = [];

      if (query.resourceType) {
        values.push(query.resourceType);
        conditions.push(`a.resource_type = $${values.length}`);
      }
      if (query.resourceId) {
        values.push(query.resourceId);
        conditions.push(`a.resource_id = $${values.length}`);
      }
      if (query.action) {
        values.push(query.action);
        conditions.push(`a.action = $${values.length}`);
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      values.push(query.limit, query.offset);

      const res = await client.query(
        `SELECT a.id, a.action, a.resource_type, a.resource_id, a.metadata, a.created_at,
                u.id AS user_id, u.name AS user_name, u.email AS user_email
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         ${where}
         ORDER BY a.created_at DESC
         LIMIT $${values.length - 1} OFFSET $${values.length}`,
        values
      );
      return res.rows;
    });

    return { auditLogs: rows };
  });
}
