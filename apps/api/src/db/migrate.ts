import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { config as loadDotenv } from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
loadDotenv();

const adminUrl = process.env.DATABASE_ADMIN_URL;
const appUser = process.env.APP_DB_USER || "mint_app";
const appPassword = process.env.APP_DB_PASSWORD || "mint_app_local_dev";

if (!adminUrl) {
  console.error("ERROR: DATABASE_ADMIN_URL is not set in .env");
  process.exit(1);
}

if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(appUser)) {
  console.error(`ERROR: Invalid APP_DB_USER identifier: ${appUser}`);
  process.exit(1);
}

async function main() {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();

  try {
    console.log("Running database migrations...");

    // Ensure migrations tracking table exists
    await client.query(`
      CREATE TABLE IF NOT EXISTS _schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const migrationsDir = path.resolve(__dirname, "migrations");
    const files = (await fs.readdir(migrationsDir))
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const existing = await client.query(
        "SELECT 1 FROM _schema_migrations WHERE filename = $1",
        [file]
      );
      if (existing.rowCount && existing.rowCount > 0) {
        console.log(`  [skip] ${file} (already applied)`);
        continue;
      }

      const sql = await fs.readFile(path.join(migrationsDir, file), "utf-8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO _schema_migrations (filename) VALUES ($1)",
          [file]
        );
        await client.query("COMMIT");
        console.log(`  [applied] ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    // Create / update non-superuser runtime role (CRITICAL for RLS enforcement!)
    const escapedPassword = appPassword.replace(/'/g, "''");
    const roleCheck = await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [appUser]);
    if (roleCheck.rowCount === 0) {
      await client.query(
        `CREATE ROLE "${appUser}" WITH LOGIN PASSWORD '${escapedPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;`
      );
      console.log(`  [role] Created non-superuser role '${appUser}' (NOBYPASSRLS)`);
    } else {
      await client.query(
        `ALTER ROLE "${appUser}" WITH LOGIN PASSWORD '${escapedPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;`
      );
      console.log(`  [role] Verified non-superuser role '${appUser}' (NOBYPASSRLS)`);
    }

    // Grant minimal runtime permissions
    await client.query(`GRANT USAGE ON SCHEMA public TO "${appUser}";`);
    await client.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${appUser}";`
    );
    await client.query(
      `REVOKE ALL ON TABLE _schema_migrations FROM "${appUser}";`
    );
    await client.query(
      `REVOKE ALL ON TABLE platform_admins FROM "${appUser}";`
    );
    await client.query(
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${appUser}";`
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${appUser}";`
    );
    await client.query(
      `GRANT EXECUTE ON FUNCTION app_current_tenant_id() TO "${appUser}";`
    );
    await client.query(
      `GRANT EXECUTE ON FUNCTION resolve_tenant_by_slug(TEXT) TO "${appUser}";`
    );
    await client.query(
      `GRANT EXECUTE ON FUNCTION resolve_webhook_target(TEXT, UUID) TO "${appUser}";`
    );
    await client.query(
      `GRANT EXECUTE ON FUNCTION claim_next_execution_job(TEXT, INTEGER) TO "${appUser}";`
    );
    await client.query(
      `GRANT EXECUTE ON FUNCTION reclaim_stale_execution_jobs() TO "${appUser}";`
    );
    await client.query(
      `GRANT EXECUTE ON FUNCTION complete_execution_job(UUID) TO "${appUser}";`
    );
    await client.query(
      `GRANT EXECUTE ON FUNCTION fail_execution_job(UUID, TEXT, INTEGER) TO "${appUser}";`
    );

    console.log("Migrations complete!");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
