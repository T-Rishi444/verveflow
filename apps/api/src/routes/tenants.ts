import type { FastifyInstance } from "fastify";
import { CreateTenantInputSchema, UpdateTenantSettingsInputSchema } from "@mint/shared";
import { getAdminPool } from "../db/pool.js";
import { withTenantContext } from "../db/tenant-context.js";
import { generateWebhookSecret, hashPassword } from "../lib/auth.js";
import { recordAuditLog } from "../lib/audit.js";
import { Errors } from "../lib/errors.js";
import { requireAuth, requirePlatformAdmin, requireTenantAdmin } from "../plugins/auth.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function tenantRoutes(app: FastifyInstance) {
  // ── Platform Admin: Cross-tenant overview dashboard ──────────────────────
  app.get("/api/v1/admin/overview", { preHandler: [requirePlatformAdmin] }, async () => {
    const client = await getAdminPool().connect();
    try {
      const tenantsRes = await client.query<{
        id: string;
        name: string;
        slug: string;
        status: "active" | "suspended";
        timezone: string;
        rate_limit_ceiling: number;
        created_at: string;
      }>(
        `SELECT id, name, slug, status, timezone, rate_limit_ceiling, created_at
         FROM tenants
         ORDER BY created_at DESC`
      );

      const tenantStats: Array<{
        id: string;
        name: string;
        slug: string;
        status: "active" | "suspended";
        timezone: string;
        rate_limit_ceiling: number;
        created_at: string;
        usersCount: number;
        activeUsersCount: number;
        workflowsCount: number;
        publishedWorkflowsCount: number;
        runsTotal: number;
        runsCompleted: number;
        runsPaused: number;
        runsFailed: number;
        runsRunning: number;
        pendingTasksCount: number;
      }> = [];

      const recentRuns: Array<{
        id: string;
        tenantSlug: string;
        tenantName: string;
        workflowName: string;
        status: string;
        triggerMode: string;
        createdAt: string;
      }> = [];

      const recentAudits: Array<{
        id: string;
        tenantSlug: string;
        action: string;
        resourceType: string;
        userName: string | null;
        createdAt: string;
      }> = [];

      const totals = {
        tenantsTotal: tenantsRes.rows.length,
        tenantsActive: 0,
        tenantsSuspended: 0,
        usersTotal: 0,
        workflowsTotal: 0,
        publishedWorkflowsTotal: 0,
        runsTotal: 0,
        runsCompleted: 0,
        runsPaused: 0,
        runsFailed: 0,
        pendingTasksTotal: 0,
      };

      // Query each tenant under explicit transaction-local tenant context (respecting FORCE RLS)
      for (const t of tenantsRes.rows) {
        if (t.status === "active") totals.tenantsActive += 1;
        else totals.tenantsSuspended += 1;

        await client.query("BEGIN");
        await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [t.id]);

        const [uRes, wRes, rRes, taskRes, rrRes, raRes] = await Promise.all([
          client.query<{ total: number; active: number }>(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active
             FROM users`
          ),
          client.query<{ total: number; published: number }>(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE published_version_id IS NOT NULL)::int AS published
             FROM workflows`
          ),
          client.query<{ total: number; completed: number; paused: number; failed: number; running: number }>(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
                    COUNT(*) FILTER (WHERE status = 'paused')::int AS paused,
                    COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
                    COUNT(*) FILTER (WHERE status IN ('pending', 'running'))::int AS running
             FROM workflow_runs`
          ),
          client.query<{ pending: number }>(
            `SELECT COUNT(*)::int AS pending FROM tasks WHERE status = 'pending'`
          ),
          client.query<{
            id: string;
            workflow_name: string;
            status: string;
            trigger_mode: string;
            created_at: string;
          }>(
            `SELECT r.id, w.name AS workflow_name, r.status, r.trigger_mode, r.created_at
             FROM workflow_runs r
             JOIN workflows w ON w.id = r.workflow_id
             ORDER BY r.created_at DESC
             LIMIT 5`
          ),
          client.query<{
            id: string;
            action: string;
            resource_type: string;
            user_name: string | null;
            created_at: string;
          }>(
            `SELECT a.id, a.action, a.resource_type, u.name AS user_name, a.created_at
             FROM audit_logs a
             LEFT JOIN users u ON u.id = a.user_id
             ORDER BY a.created_at DESC
             LIMIT 5`
          ),
        ]);

        await client.query("COMMIT");

        const usersCount = uRes.rows[0]?.total ?? 0;
        const activeUsersCount = uRes.rows[0]?.active ?? 0;
        const workflowsCount = wRes.rows[0]?.total ?? 0;
        const publishedWorkflowsCount = wRes.rows[0]?.published ?? 0;
        const runsTotal = rRes.rows[0]?.total ?? 0;
        const runsCompleted = rRes.rows[0]?.completed ?? 0;
        const runsPaused = rRes.rows[0]?.paused ?? 0;
        const runsFailed = rRes.rows[0]?.failed ?? 0;
        const runsRunning = rRes.rows[0]?.running ?? 0;
        const pendingTasksCount = taskRes.rows[0]?.pending ?? 0;

        totals.usersTotal += usersCount;
        totals.workflowsTotal += workflowsCount;
        totals.publishedWorkflowsTotal += publishedWorkflowsCount;
        totals.runsTotal += runsTotal;
        totals.runsCompleted += runsCompleted;
        totals.runsPaused += runsPaused;
        totals.runsFailed += runsFailed;
        totals.pendingTasksTotal += pendingTasksCount;

        tenantStats.push({
          ...t,
          usersCount,
          activeUsersCount,
          workflowsCount,
          publishedWorkflowsCount,
          runsTotal,
          runsCompleted,
          runsPaused,
          runsFailed,
          runsRunning,
          pendingTasksCount,
        });

        for (const r of rrRes.rows) {
          recentRuns.push({
            id: r.id,
            tenantSlug: t.slug,
            tenantName: t.name,
            workflowName: r.workflow_name,
            status: r.status,
            triggerMode: r.trigger_mode,
            createdAt: r.created_at,
          });
        }

        for (const a of raRes.rows) {
          recentAudits.push({
            id: a.id,
            tenantSlug: t.slug,
            action: a.action,
            resourceType: a.resource_type,
            userName: a.user_name,
            createdAt: a.created_at,
          });
        }
      }

      recentRuns.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      recentAudits.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      return {
        totals,
        tenants: tenantStats,
        recentRuns: recentRuns.slice(0, 15),
        recentAudits: recentAudits.slice(0, 15),
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  });

  // ── Platform Admin: List tenants ───────────────────────────────────────────
  app.get("/api/v1/admin/tenants", { preHandler: [requirePlatformAdmin] }, async () => {
    const res = await getAdminPool().query(
      `SELECT id, name, slug, status, timezone, rate_limit_ceiling, created_at, updated_at
       FROM tenants
       ORDER BY created_at DESC`
    );
    return { tenants: res.rows };
  });

  // ── Platform Admin: Provision new tenant + initial admin user ─────────────
  app.post("/api/v1/admin/tenants", { preHandler: [requirePlatformAdmin] }, async (request, reply) => {
    const input = CreateTenantInputSchema.parse(request.body);
    const webhookSecret = generateWebhookSecret();
    const passwordHash = await hashPassword(input.adminPassword);

    const client = await getAdminPool().connect();
    try {
      await client.query("BEGIN");
      const tenantRes = await client.query<{
        id: string;
        name: string;
        slug: string;
        status: string;
        timezone: string;
        rate_limit_ceiling: number;
      }>(
        `INSERT INTO tenants (name, slug, timezone, webhook_signing_secret, rate_limit_ceiling)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, slug, status, timezone, rate_limit_ceiling`,
        [input.name, input.slug.toLowerCase(), input.timezone, webhookSecret, input.rateLimitCeiling]
      );
      const tenant = tenantRes.rows[0]!;

      // Set transaction-local tenant context even on admin connection so FORCE RLS passes
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenant.id]);

      const userRes = await client.query<{ id: string; email: string; name: string; role: string }>(
        `INSERT INTO users (tenant_id, email, name, password_hash, role)
         VALUES ($1, $2, $3, $4, 'admin')
         RETURNING id, email, name, role`,
        [tenant.id, input.adminEmail.toLowerCase(), input.adminName, passwordHash]
      );
      const adminUser = userRes.rows[0]!;

      await recordAuditLog(client, {
        tenantId: tenant.id,
        userId: adminUser.id,
        action: "tenant.created",
        resourceType: "tenant",
        resourceId: tenant.id,
        metadata: { name: tenant.name, slug: tenant.slug },
      });

      await client.query("COMMIT");
      return reply.status(201).send({ tenant, adminUser });
    } catch (err: unknown) {
      await client.query("ROLLBACK");
      if ((err as { code?: string }).code === "23505") {
        throw Errors.conflict(`Tenant with slug '${input.slug}' already exists`);
      }
      throw err;
    } finally {
      client.release();
    }
  });

  // ── Platform Admin: Suspend / Activate / Delete tenant ────────────────────
  app.post("/api/v1/admin/tenants/:tenantId/suspend", { preHandler: [requirePlatformAdmin] }, async (request) => {
    const { tenantId } = request.params as { tenantId: string };
    if (!UUID_REGEX.test(tenantId)) throw Errors.badRequest("Invalid tenantId");

    const client = await getAdminPool().connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
      const res = await client.query(
        `UPDATE tenants SET status = 'suspended' WHERE id = $1
         RETURNING id, name, slug, status, updated_at`,
        [tenantId]
      );
      if (res.rowCount === 0) throw Errors.notFound("Tenant not found");
      await recordAuditLog(client, {
        tenantId,
        action: "tenant.suspended",
        resourceType: "tenant",
        resourceId: tenantId,
      });
      await client.query("COMMIT");
      return { tenant: res.rows[0] };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.post("/api/v1/admin/tenants/:tenantId/activate", { preHandler: [requirePlatformAdmin] }, async (request) => {
    const { tenantId } = request.params as { tenantId: string };
    if (!UUID_REGEX.test(tenantId)) throw Errors.badRequest("Invalid tenantId");

    const client = await getAdminPool().connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
      const res = await client.query(
        `UPDATE tenants SET status = 'active' WHERE id = $1
         RETURNING id, name, slug, status, updated_at`,
        [tenantId]
      );
      if (res.rowCount === 0) throw Errors.notFound("Tenant not found");
      await recordAuditLog(client, {
        tenantId,
        action: "tenant.activated",
        resourceType: "tenant",
        resourceId: tenantId,
      });
      await client.query("COMMIT");
      return { tenant: res.rows[0] };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  app.delete("/api/v1/admin/tenants/:tenantId", { preHandler: [requirePlatformAdmin] }, async (request, reply) => {
    const { tenantId } = request.params as { tenantId: string };
    if (!UUID_REGEX.test(tenantId)) throw Errors.badRequest("Invalid tenantId");

    const client = await getAdminPool().connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
      // Allow cascading deletion of immutable published workflow versions ONLY during full tenant teardown
      await client.query("SELECT set_config('app.allow_tenant_delete', 'true', true)");
      const res = await client.query("DELETE FROM tenants WHERE id = $1 RETURNING id", [tenantId]);
      if (res.rowCount === 0) throw Errors.notFound("Tenant not found");
      await client.query("COMMIT");
      return reply.status(204).send();
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  });

  // ── Tenant Self: Get current tenant & settings ────────────────────────────
  app.get("/api/v1/tenant", { preHandler: [requireAuth] }, async (request) => {
    const auth = request.auth!;
    const tenant = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query(
        `SELECT id, name, slug, status, timezone,
                CASE WHEN $1 = 'admin' THEN webhook_signing_secret ELSE NULL END AS webhook_signing_secret,
                rate_limit_ceiling, created_at, updated_at
         FROM tenants WHERE id = $2`,
        [auth.role, auth.tenantId]
      );
      return res.rows[0];
    });
    return { tenant };
  });

  // ── Tenant Admin: Update settings ─────────────────────────────────────────
  app.patch("/api/v1/tenant/settings", { preHandler: [requireTenantAdmin] }, async (request) => {
    const auth = request.auth!;
    const input = UpdateTenantSettingsInputSchema.parse(request.body);

    const tenant = await withTenantContext(auth.tenantId, async (client) => {
      const updates: string[] = [];
      const values: unknown[] = [];

      if (input.name !== undefined) {
        values.push(input.name);
        updates.push(`name = $${values.length}`);
      }
      if (input.timezone !== undefined) {
        values.push(input.timezone);
        updates.push(`timezone = $${values.length}`);
      }
      if (input.rateLimitCeiling !== undefined) {
        values.push(input.rateLimitCeiling);
        updates.push(`rate_limit_ceiling = $${values.length}`);
      }
      if (input.rotateWebhookSecret) {
        values.push(generateWebhookSecret());
        updates.push(`webhook_signing_secret = $${values.length}`);
      }

      if (updates.length === 0) {
        throw Errors.badRequest("No settings fields provided to update");
      }

      values.push(auth.tenantId);
      const res = await client.query(
        `UPDATE tenants SET ${updates.join(", ")} WHERE id = $${values.length}
         RETURNING id, name, slug, status, timezone, webhook_signing_secret, rate_limit_ceiling, updated_at`,
        values
      );

      await recordAuditLog(client, {
        tenantId: auth.tenantId,
        userId: auth.sub,
        action: "tenant.settings_updated",
        resourceType: "tenant",
        resourceId: auth.tenantId,
        metadata: {
          name: input.name,
          timezone: input.timezone,
          rateLimitCeiling: input.rateLimitCeiling,
          rotatedWebhookSecret: Boolean(input.rotateWebhookSecret),
        },
      });

      return res.rows[0];
    });

    return { tenant };
  });
}
