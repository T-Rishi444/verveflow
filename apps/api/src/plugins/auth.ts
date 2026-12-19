import type { FastifyReply, FastifyRequest } from "fastify";
import type { AuthTokenPayload } from "@mint/shared";
import {
  verifyAccessToken,
  verifyPlatformAdminToken,
  timingSafeEqualString,
  type PlatformAdminTokenPayload,
} from "../lib/auth.js";
import { Errors } from "../lib/errors.js";
import { getEnv } from "../config/env.js";
import { withTenantContext } from "../db/tenant-context.js";

declare module "fastify" {
  interface FastifyRequest {
    auth?: AuthTokenPayload;
    platformAdmin?: PlatformAdminTokenPayload;
  }
}

export async function requireAuth(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  const header = request.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    throw Errors.unauthorized("Missing or invalid Authorization header");
  }
  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    throw Errors.unauthorized("Missing bearer token");
  }

  let payload: AuthTokenPayload;
  try {
    payload = await verifyAccessToken(token);
  } catch {
    throw Errors.unauthorized("Invalid or expired token");
  }

  // Verify tenant is active and user is still active in Postgres under RLS
  const statusCheck = await withTenantContext(payload.tenantId, async (client) => {
    const res = await client.query<{ tenant_status: string; is_active: boolean }>(
      `SELECT t.status AS tenant_status, u.is_active
       FROM tenants t
       JOIN users u ON u.tenant_id = t.id
       WHERE u.id = $1`,
      [payload.sub]
    );
    return res.rows[0];
  });

  if (!statusCheck) {
    throw Errors.unauthorized("User or tenant no longer exists");
  }
  if (statusCheck.tenant_status !== "active") {
    throw Errors.forbidden("Tenant is suspended");
  }
  if (!statusCheck.is_active) {
    throw Errors.unauthorized("User account has been deactivated");
  }

  request.auth = payload;
}

export async function requireTenantAdmin(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  await requireAuth(request, reply);
  if (request.auth?.role !== "admin") {
    throw Errors.forbidden("Tenant admin role is required");
  }
}

export async function requirePlatformAdmin(
  request: FastifyRequest,
  _reply: FastifyReply
): Promise<void> {
  // 1. Accept signed superadmin JWT Bearer token (unified login)
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice("Bearer ".length).trim();
    if (token) {
      try {
        const pa = await verifyPlatformAdminToken(token);
        if (pa) {
          request.platformAdmin = pa;
          return;
        }
      } catch {
        // fall through to API key check / 403
      }
    }
  }

  // 2. Also accept x-platform-admin-key header for CLI/automation
  const headerKey = request.headers["x-platform-admin-key"];
  const key = Array.isArray(headerKey) ? headerKey[0] : headerKey;
  if (key && timingSafeEqualString(key, getEnv().PLATFORM_ADMIN_KEY)) {
    return;
  }

  throw Errors.forbidden("Superadmin authentication required");
}
