import type pg from "pg";
import { getAppPool } from "./pool.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Executes a callback inside a PostgreSQL transaction scoped to a single tenant.
 *
 * Security guarantees:
 * 1. Uses `SET LOCAL app.current_tenant_id = ...` so the context is transaction-local
 *    and automatically cleared on COMMIT/ROLLBACK (never leaks across pooled connections).
 * 2. Validates tenantId is a strict UUID before binding.
 * 3. Runs on the non-superuser `appPool`, so RLS policies are ALWAYS enforced by Postgres.
 */
export async function withTenantContext<T>(
  tenantId: string,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  if (!UUID_REGEX.test(tenantId)) {
    throw new Error(`Invalid tenantId UUID format: '${tenantId}'`);
  }

  const client = await getAppPool().connect();
  try {
    await client.query("BEGIN");
    // Parameterized transaction-local config setting (prevents SQL injection)
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Executes a query on the runtime app pool WITHOUT setting a tenant context.
 * Because RLS is enabled with FORCE ROW LEVEL SECURITY and fails closed,
 * any query against a tenant-scoped table here returns 0 rows or throws on write.
 * Used only for narrow SECURITY DEFINER helpers (slug lookup, webhook target lookup).
 */
export async function withNoTenantContext<T>(
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await getAppPool().connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
