import pg from "pg";
import { getEnv } from "../config/env.js";

const { Pool } = pg;

let appPoolInstance: pg.Pool | null = null;
let adminPoolInstance: pg.Pool | null = null;

/**
 * Runtime pool connected as the NON-SUPERUSER `mint_app` role.
 * All queries executed here are strictly subject to PostgreSQL Row-Level Security (RLS).
 */
export function getAppPool(): pg.Pool {
  if (!appPoolInstance) {
    const env = getEnv();
    appPoolInstance = new Pool({
      connectionString: env.DATABASE_URL,
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return appPoolInstance;
}

/**
 * Privileged admin pool used ONLY for:
 *  - running migrations
 *  - platform-level tenant provisioning / suspension / deletion
 * Never used for normal tenant-scoped API requests.
 */
export function getAdminPool(): pg.Pool {
  if (!adminPoolInstance) {
    const env = getEnv();
    if (!env.DATABASE_ADMIN_URL) {
      throw new Error("DATABASE_ADMIN_URL is required for admin/provisioning operations");
    }
    adminPoolInstance = new Pool({
      connectionString: env.DATABASE_ADMIN_URL,
      max: 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return adminPoolInstance;
}

export async function closePools(): Promise<void> {
  await Promise.all([
    appPoolInstance?.end(),
    adminPoolInstance?.end(),
  ]);
  appPoolInstance = null;
  adminPoolInstance = null;
}
