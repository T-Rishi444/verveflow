import type { FastifyInstance } from "fastify";
import { withTenantContext } from "../db/tenant-context.js";
import { Errors } from "../lib/errors.js";
import { requireAuth } from "../plugins/auth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function notificationRoutes(app: FastifyInstance) {
  app.get("/api/v1/notifications", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const notifications = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `SELECT id, title, body, link, is_read, created_at
         FROM notifications
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 50`,
        [auth.sub]
      );
      return res.rows;
    });
    return { notifications };
  });

  app.post("/api/v1/notifications/:notificationId/read", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const { notificationId } = request.params as { notificationId: string };
    if (!UUID_REGEX.test(notificationId)) throw Errors.badRequest("Invalid notificationId");

    const updated = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `UPDATE notifications SET is_read = TRUE
         WHERE id = $1 AND user_id = $2
         RETURNING id, is_read`,
        [notificationId, auth.sub]
      );
      if (res.rowCount === 0) throw Errors.notFound("Notification not found");
      return res.rows[0];
    });
    return { notification: updated };
  });
}
