import type { FastifyInstance } from "fastify";
import { getAppPool } from "../db/pool.js";

export async function healthRoutes(app: FastifyInstance) {
  app.get("/health", async () => {
    const res = await getAppPool().query<{ now: string; current_user: string; rolsuper: boolean; rolbypassrls: boolean }>(
      `SELECT NOW()::text AS now, current_user, r.rolsuper, r.rolbypassrls
       FROM pg_roles r WHERE r.rolname = current_user`
    );
    const row = res.rows[0];
    return {
      status: "ok",
      timestamp: row?.now,
      database: {
        role: row?.current_user,
        rlsEnforced: Boolean(row && !row.rolsuper && !row.rolbypassrls),
      },
    };
  });
}
