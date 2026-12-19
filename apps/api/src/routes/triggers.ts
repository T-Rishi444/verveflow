import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import { withNoTenantContext, withTenantContext } from "../db/tenant-context.js";
import { attachRunToIdempotencyKey, reserveIdempotencyKey } from "../engine/idempotency.js";
import { checkTenantRateLimit } from "../lib/rate-limiter.js";
import { timingSafeEqualString } from "../lib/auth.js";
import { Errors } from "../lib/errors.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYNC_WAIT_TIMEOUT_MS = 25_000;
const SYNC_POLL_INTERVAL_MS = 200;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function triggerRoutes(app: FastifyInstance) {
  /**
   * Inbound API Trigger endpoint (unique, tenant-scoped URL per workflow).
   * Query param `?mode=sync|async` (defaults to `async`).
   * Optional header `Idempotency-Key` for concurrent-safe deduplication.
   * Optional header `x-mint-signature` (HMAC-SHA256 hex digest using tenant webhookSigningSecret).
   */
  app.post("/api/v1/hooks/:tenantSlug/:workflowId", async (request, reply) => {
    const { tenantSlug, workflowId } = request.params as {
      tenantSlug: string;
      workflowId: string;
    };
    const { mode: modeQuery } = request.query as { mode?: string };
    const mode: "sync" | "async" = modeQuery === "sync" ? "sync" : "async";

    if (!UUID_REGEX.test(workflowId)) {
      throw Errors.badRequest("Invalid workflowId format");
    }

    // Narrow SECURITY DEFINER target lookup (no BYPASSRLS on runtime role)
    const target = await withNoTenantContext(async (client) => {
      const res = await client.query<{
        tenant_id: string;
        tenant_status: string;
        rate_limit_ceiling: number;
        webhook_signing_secret: string;
        workflow_id: string;
        workflow_status: string;
        published_version_id: string | null;
      }>("SELECT * FROM resolve_webhook_target($1, $2)", [
        tenantSlug.toLowerCase(),
        workflowId,
      ]);
      return res.rows[0];
    });

    if (!target) {
      throw Errors.notFound("Workflow trigger not found");
    }
    if (target.tenant_status !== "active") {
      throw Errors.forbidden("Tenant is suspended");
    }
    if (target.workflow_status !== "active") {
      throw Errors.conflict("Workflow is archived and cannot be triggered");
    }
    if (!target.published_version_id) {
      throw Errors.conflict("Workflow has no published version yet");
    }

    // Per-tenant rate limiting (HTTP 429)
    const rate = checkTenantRateLimit(target.tenant_id, target.rate_limit_ceiling);
    reply.header("X-RateLimit-Limit", String(rate.limit));
    reply.header("X-RateLimit-Remaining", String(rate.remaining));
    if (!rate.allowed) {
      throw Errors.tooManyRequests(
        `Tenant rate limit exceeded (${rate.limit} requests/min)`,
        rate.retryAfterSeconds
      );
    }

    // Optional HMAC-SHA256 webhook signature verification when header is supplied
    const sigHeader = request.headers["x-mint-signature"];
    const providedSig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
    const rawBody = request.body && typeof request.body === "object" ? request.body : {};
    if (providedSig) {
      const expected = crypto
        .createHmac("sha256", target.webhook_signing_secret)
        .update(JSON.stringify(rawBody))
        .digest("hex");
      if (!timingSafeEqualString(providedSig, expected)) {
        throw Errors.unauthorized("Invalid x-mint-signature HMAC digest");
      }
    }

    const idemHeader = request.headers["idempotency-key"];
    const idempotencyKey = (Array.isArray(idemHeader) ? idemHeader[0] : idemHeader)?.trim() || null;

    // Atomically reserve idempotency key + create run pinned to immutable version + enqueue worker job
    const txResult = await withTenantContext(target.tenant_id, async (client) => {
      if (idempotencyKey) {
        const idem = await reserveIdempotencyKey(
          client,
          target.tenant_id,
          target.workflow_id,
          idempotencyKey
        );
        if (idem.isDuplicate && idem.existingRunId) {
          const existingRun = await client.query<{
            id: string;
            status: string;
            final_output: unknown;
            error_message: string | null;
          }>(
            "SELECT id, status, final_output, error_message FROM workflow_runs WHERE id = $1",
            [idem.existingRunId]
          );
          return { duplicate: true, run: existingRun.rows[0] ?? { id: idem.existingRunId, status: "pending" } };
        }
      }

      const initialContext = {
        trigger: {
          payload: rawBody,
          receivedAt: new Date().toISOString(),
        },
        nodes: {},
      };

      const runRes = await client.query<{ id: string; status: string }>(
        `INSERT INTO workflow_runs (
           tenant_id, workflow_id, workflow_version_id, status,
           trigger_mode, trigger_payload, execution_context
         )
         VALUES ($1, $2, $3, 'pending', $4, $5::jsonb, $6::jsonb)
         RETURNING id, status`,
        [
          target.tenant_id,
          target.workflow_id,
          target.published_version_id,
          mode,
          JSON.stringify(rawBody),
          JSON.stringify(initialContext),
        ]
      );
      const run = runRes.rows[0]!;

      if (idempotencyKey) {
        await attachRunToIdempotencyKey(
          client,
          target.tenant_id,
          target.workflow_id,
          idempotencyKey,
          run.id
        );
      }

      // Enqueue durable job for dedicated PostgreSQL execution worker (Non-Negotiable #1)
      await client.query(
        `INSERT INTO execution_jobs (tenant_id, run_id, job_type, payload)
         VALUES ($1, $2, 'start_run', '{}'::jsonb)`,
        [target.tenant_id, run.id]
      );

      return { duplicate: false, run };
    });

    if (txResult.duplicate) {
      return reply.status(200).send({
        runId: txResult.run.id,
        status: txResult.run.status,
        duplicate: true,
        statusUrl: `/api/v1/runs/${txResult.run.id}/status`,
      });
    }

    const runId = txResult.run.id;

    // ASYNC mode — return immediately with runId for polling
    if (mode === "async") {
      return reply.status(202).send({
        runId,
        status: "pending",
        mode: "async",
        statusUrl: `/api/v1/runs/${runId}/status`,
      });
    }

    // SYNC mode — wait for dedicated worker to reach completed / failed / paused (or timeout)
    const deadline = Date.now() + SYNC_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      const state = await withTenantContext(target.tenant_id, async (client) => {
        const res = await client.query<{
          id: string;
          status: string;
          final_output: unknown;
          error_message: string | null;
          current_node_id: string | null;
          completed_at: string | null;
        }>(
          `SELECT id, status, final_output, error_message, current_node_id, completed_at
           FROM workflow_runs
           WHERE id = $1`,
          [runId]
        );
        return res.rows[0];
      });

      if (state && (state.status === "completed" || state.status === "failed" || state.status === "paused")) {
        return reply.status(state.status === "failed" ? 500 : 200).send({
          runId: state.id,
          status: state.status,
          mode: "sync",
          output: state.final_output,
          error: state.error_message,
          pausedAtNodeId: state.status === "paused" ? state.current_node_id : undefined,
          completedAt: state.completed_at,
        });
      }

      await sleep(SYNC_POLL_INTERVAL_MS);
    }

    // Still running past sync timeout — return 202 so caller can poll
    return reply.status(202).send({
      runId,
      status: "running",
      mode: "sync",
      message: "Workflow is still executing; poll statusUrl for completion",
      statusUrl: `/api/v1/runs/${runId}/status`,
      webhookStatusUrl: `/api/v1/hooks/${tenantSlug.toLowerCase()}/runs/${runId}`,
    });
  });

  /**
   * External async status polling endpoint authenticated with the tenant's
   * webhook signing secret (`x-webhook-secret` header) so external webhook
   * callers without a user JWT can poll run completion securely.
   */
  app.get("/api/v1/hooks/:tenantSlug/runs/:runId", async (request) => {
    const { tenantSlug, runId } = request.params as {
      tenantSlug: string;
      runId: string;
    };
    if (!UUID_REGEX.test(runId)) {
      throw Errors.badRequest("Invalid runId format");
    }

    const secretHeader = request.headers["x-webhook-secret"];
    const providedSecret = Array.isArray(secretHeader) ? secretHeader[0] : secretHeader;
    if (!providedSecret) {
      throw Errors.unauthorized("Missing x-webhook-secret header");
    }

    const tenant = await withNoTenantContext(async (client) => {
      const res = await client.query<{ id: string; status: string }>(
        "SELECT id, status FROM resolve_tenant_by_slug($1)",
        [tenantSlug.toLowerCase()]
      );
      return res.rows[0];
    });
    if (!tenant) throw Errors.notFound("Tenant not found");
    if (tenant.status !== "active") throw Errors.forbidden("Tenant is suspended");

    const result = await withTenantContext(tenant.id, async (client) => {
      const secretRes = await client.query<{ webhook_signing_secret: string }>(
        "SELECT webhook_signing_secret FROM tenants WHERE id = $1",
        [tenant.id]
      );
      const expected = secretRes.rows[0]?.webhook_signing_secret;
      if (!expected || !timingSafeEqualString(providedSecret, expected)) {
        throw Errors.unauthorized("Invalid x-webhook-secret");
      }

      const runRes = await client.query(
        `SELECT id, workflow_id, status, current_node_id, final_output,
                error_message, started_at, completed_at, updated_at
         FROM workflow_runs
         WHERE id = $1`,
        [runId]
      );
      return runRes.rows[0];
    });

    if (!result) throw Errors.notFound("Workflow run not found");
    return result;
  });
}
