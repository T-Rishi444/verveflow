import type { FastifyInstance } from "fastify";
import { LoginInputSchema } from "@mint/shared";
import { getAdminPool } from "../db/pool.js";
import { withNoTenantContext, withTenantContext } from "../db/tenant-context.js";
import {
  signAccessToken,
  signPlatformAdminToken,
  verifyPassword,
  verifyPlatformAdminToken,
} from "../lib/auth.js";
import { Errors } from "../lib/errors.js";
import { requireAuth } from "../plugins/auth.js";

export async function authRoutes(app: FastifyInstance) {
  app.post("/api/v1/auth/login", async (request) => {
    const input = LoginInputSchema.parse(request.body);
    const slug = (input.tenantSlug ?? "").trim().toLowerCase();

    // ── Platform Superadmin unified login (empty slug or "platform") ─────────
    if (!slug || slug === "platform") {
      const adminRes = await getAdminPool().query<{
        id: string;
        email: string;
        name: string;
        password_hash: string;
        is_active: boolean;
      }>(
        `SELECT id, email, name, password_hash, is_active
         FROM platform_admins
         WHERE email = $1
         LIMIT 1`,
        [input.email.toLowerCase()]
      );
      const admin = adminRes.rows[0];
      if (!admin || !admin.is_active) {
        throw Errors.unauthorized("Invalid credentials");
      }
      const valid = await verifyPassword(input.password, admin.password_hash);
      if (!valid) {
        throw Errors.unauthorized("Invalid credentials");
      }

      const token = await signPlatformAdminToken({
        sub: admin.id,
        email: admin.email,
        name: admin.name,
      });

      return {
        token,
        user: {
          id: admin.id,
          email: admin.email,
          name: admin.name,
          role: "superadmin" as const,
          isPlatformAdmin: true,
        },
      };
    }

    // ── Standard Tenant User login (strict RLS isolation) ────────────────────
    const tenant = await withNoTenantContext(async (client) => {
      const res = await client.query<{ id: string; name: string; slug: string; status: string }>(
        "SELECT id, name, slug, status FROM resolve_tenant_by_slug($1)",
        [slug]
      );
      return res.rows[0];
    });

    if (!tenant) {
      throw Errors.unauthorized("Invalid tenant or credentials");
    }
    if (tenant.status !== "active") {
      throw Errors.forbidden("Tenant is suspended");
    }

    const user = await withTenantContext(tenant.id, async (client) => {
      const res = await client.query<{
        id: string;
        email: string;
        name: string;
        password_hash: string;
        role: "admin" | "member";
        is_active: boolean;
      }>(
        `SELECT id, email, name, password_hash, role, is_active
         FROM users
         WHERE email = $1
         LIMIT 1`,
        [input.email.toLowerCase()]
      );
      return res.rows[0];
    });

    if (!user || !user.is_active) {
      throw Errors.unauthorized("Invalid tenant or credentials");
    }

    const valid = await verifyPassword(input.password, user.password_hash);
    if (!valid) {
      throw Errors.unauthorized("Invalid tenant or credentials");
    }

    const token = await signAccessToken({
      sub: user.id,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      email: user.email,
      name: user.name,
      role: user.role,
    });

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        isPlatformAdmin: false,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        tenantName: tenant.name,
      },
    };
  });

  app.get("/api/v1/auth/me", async (request, reply) => {
    const header = request.headers.authorization;
    if (header && header.startsWith("Bearer ")) {
      const token = header.slice("Bearer ".length).trim();
      try {
        const pa = await verifyPlatformAdminToken(token);
        if (pa) {
          return {
            user: {
              id: pa.sub,
              email: pa.email,
              name: pa.name,
              role: "superadmin" as const,
              isPlatformAdmin: true,
            },
            tenant: null,
          };
        }
      } catch {
        // fall through to normal tenant requireAuth
      }
    }

    await requireAuth(request, reply);
    const auth = request.auth!;
    const tenant = await withTenantContext(auth.tenantId, async (client) => {
      const res = await client.query<{ id: string; name: string; slug: string; timezone: string; rate_limit_ceiling: number }>(
        "SELECT id, name, slug, timezone, rate_limit_ceiling FROM tenants WHERE id = $1",
        [auth.tenantId]
      );
      return res.rows[0];
    });
    return {
      user: {
        id: auth.sub,
        email: auth.email,
        name: auth.name,
        role: auth.role,
        isPlatformAdmin: false,
        tenantId: auth.tenantId,
        tenantSlug: auth.tenantSlug,
      },
      tenant,
    };
  });
}
