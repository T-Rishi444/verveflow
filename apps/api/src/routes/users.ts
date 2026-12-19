import type { FastifyInstance } from "fastify";
import { CreateUserInputSchema } from "@mint/shared";
import { withTenantContext } from "../db/tenant-context.js";
import { hashPassword } from "../lib/auth.js";
import { recordAuditLog } from "../lib/audit.js";
import { Errors } from "../lib/errors.js";
import { requireAuth, requireTenantAdmin } from "../plugins/auth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function userRoutes(app: FastifyInstance) {
  app.get("/api/v1/users", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const users = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `SELECT id, email, name, role, is_active, created_at, updated_at
         FROM users
         ORDER BY created_at ASC`
      );
      return res.rows;
    });
    return { users };
  });

  app.post("/api/v1/users", { preHandler: [requireTenantAdmin] }, async (request, reply) => {
    const auth = request.auth!;
    const input = CreateUserInputSchema.parse(request.body);
    const passwordHash = await hashPassword(input.password);

    const user = await withTenantContext(auth.tenantId, async (client) => {
      try {
        const res = await client.query<{
          id: string;
          email: string;
          name: string;
          role: string;
          is_active: boolean;
          created_at: string;
        }>(
          `INSERT INTO users (tenant_id, email, name, password_hash, role)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, email, name, role, is_active, created_at`,
          [auth.tenantId, input.email.toLowerCase(), input.name, passwordHash, input.role]
        );
        const created = res.rows[0]!;

        await recordAuditLog(client, {
          tenantId: auth.tenantId,
          userId: auth.sub,
          action: "user.created",
          resourceType: "user",
          resourceId: created.id,
          metadata: { email: created.email, role: created.role },
        });

        return created;
      } catch (err: unknown) {
        if ((err as { code?: string }).code === "23505") {
          throw Errors.conflict(`User with email '${input.email}' already exists in this tenant`);
        }
        throw err;
      }
    });

    return reply.status(201).send({ user });
  });

  app.post("/api/v1/users/:userId/deactivate", { preHandler: [requireTenantAdmin] }, async (request) => {
    const auth = request.auth!;
    const { userId } = request.params as { userId: string };
    if (!UUID_REGEX.test(userId)) throw Errors.badRequest("Invalid userId");
    if (userId === auth.sub) throw Errors.badRequest("You cannot deactivate your own account");

    const user = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `UPDATE users SET is_active = FALSE WHERE id = $1
         RETURNING id, email, name, role, is_active, updated_at`,
        [userId]
      );
      if (res.rowCount === 0) throw Errors.notFound("User not found");

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "user.deactivated",
        resourceType: "user",
        resourceId: userId,
      });

      return res.rows[0];
    });

    return { user };
  });

  app.post("/api/v1/users/:userId/activate", { preHandler: [requireTenantAdmin] }, async (request) => {
    const auth = request.auth!;
    const { userId } = request.params as { userId: string };
    if (!UUID_REGEX.test(userId)) throw Errors.badRequest("Invalid userId");

    const user = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `UPDATE users SET is_active = TRUE WHERE id = $1
         RETURNING id, email, name, role, is_active, updated_at`,
        [userId]
      );
      if (res.rowCount === 0) throw Errors.notFound("User not found");

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "user.activated",
        resourceType: "user",
        resourceId: userId,
      });

      return res.rows[0];
    });

    return { user };
  });
}
