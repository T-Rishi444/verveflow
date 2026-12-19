import os from "node:os";
import { randomUUID } from "node:crypto";
import { getEnv } from "./config/env.js";
import { closePools, getAppPool } from "./db/pool.js";
import { executeWorkflowJob } from "./engine/runner.js";

interface ClaimedJobRow {
  id: string;
  tenant_id: string;
  run_id: string;
  job_type: "start_run" | "resume_run";
  node_id: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

const workerId = `${os.hostname()}-${process.pid}-${randomUUID().slice(0, 8)}`;
let shuttingDown = false;
let activeCount = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function claimNextJob(leaseSeconds: number): Promise<ClaimedJobRow | null> {
  const res = await getAppPool().query<ClaimedJobRow>(
    "SELECT * FROM claim_next_execution_job($1, $2)",
    [workerId, leaseSeconds]
  );
  return res.rows[0] ?? null;
}

async function reclaimStaleJobs(): Promise<void> {
  const res = await getAppPool().query<{ reclaimed: number }>(
    "SELECT reclaim_stale_execution_jobs() AS reclaimed"
  );
  const count = res.rows[0]?.reclaimed ?? 0;
  if (count > 0) {
    console.warn(`[worker] Reclaimed ${count} stale execution job(s) from expired leases`);
  }
}

async function processJob(job: ClaimedJobRow): Promise<void> {
  activeCount += 1;
  try {
    console.log(
      `[worker] Processing job=${job.id} type=${job.job_type} run=${job.run_id} tenant=${job.tenant_id} attempt=${job.attempts}/${job.max_attempts}`
    );
    await executeWorkflowJob({
      jobId: job.id,
      tenantId: job.tenant_id,
      runId: job.run_id,
      jobType: job.job_type,
      nodeId: job.node_id,
      payload: job.payload ?? {},
    });
    await getAppPool().query("SELECT complete_execution_job($1)", [job.id]);
    console.log(`[worker] Completed job=${job.id} run=${job.run_id}`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const backoffSeconds = Math.min(60, Math.pow(2, job.attempts) * 2);
    console.error(`[worker] Job ${job.id} failed (attempt ${job.attempts}): ${message}`);
    await getAppPool().query("SELECT fail_execution_job($1, $2, $3)", [
      job.id,
      message,
      backoffSeconds,
    ]);
  } finally {
    activeCount -= 1;
  }
}

async function main() {
  const env = getEnv();
  console.log(
    `[worker] Started MINT Execution Worker id=${workerId} concurrency=${env.WORKER_CONCURRENCY} poll=${env.WORKER_POLL_INTERVAL_MS}ms lease=${env.WORKER_LEASE_SECONDS}s`
  );

  // Recover any jobs left stranded by a previous crash before polling
  await reclaimStaleJobs();

  const reclaimInterval = setInterval(() => {
    if (!shuttingDown) {
      reclaimStaleJobs().catch((err) =>
        console.error("[worker] Stale job recovery error:", err)
      );
    }
  }, Math.max(10_000, Math.floor((env.WORKER_LEASE_SECONDS * 1000) / 2)));

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(reclaimInterval);
    console.log(`[worker] Graceful shutdown requested (waiting for ${activeCount} active job(s))...`);
    const deadline = Date.now() + 15_000;
    while (activeCount > 0 && Date.now() < deadline) {
      await sleep(200);
    }
    await closePools();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  while (!shuttingDown) {
    if (activeCount >= env.WORKER_CONCURRENCY) {
      await sleep(50);
      continue;
    }

    try {
      const job = await claimNextJob(env.WORKER_LEASE_SECONDS);
      if (!job) {
        await sleep(env.WORKER_POLL_INTERVAL_MS);
        continue;
      }
      void processJob(job);
    } catch (err) {
      console.error("[worker] Poll error:", err);
      await sleep(Math.max(1000, env.WORKER_POLL_INTERVAL_MS));
    }
  }
}

main().catch((err) => {
  console.error("[worker] Fatal error:", err);
  process.exit(1);
});
