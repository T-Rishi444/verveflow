import type pg from "pg";

export interface IdempotencyAcquireResult {
  isDuplicate: boolean;
  existingRunId: string | null;
}

/**
 * Concurrent-safe idempotency key reservation inside an active tenant transaction.
 *
 * Uses PostgreSQL's atomic `INSERT ... ON CONFLICT DO NOTHING` backed by the
 * unique constraint `(tenant_id, workflow_id, idempotency_key)`.
 *
 * If two identical requests race at the exact same millisecond:
 *  - Request A inserts the row and gets `{ isDuplicate: false, existingRunId: null }`.
 *  - Request B blocks briefly on the unique index, sees the conflict after A commits,
 *    and receives `{ isDuplicate: true, existingRunId: <A's run_id> }`.
 */
export async function reserveIdempotencyKey(
  client: pg.PoolClient,
  tenantId: string,
  workflowId: string,
  idempotencyKey: string
): Promise<IdempotencyAcquireResult> {
  const insertRes = await client.query<{ id: string }>(
    `INSERT INTO idempotency_keys (tenant_id, workflow_id, idempotency_key)
     VALUES ($1, $2, $3)
     ON CONFLICT (tenant_id, workflow_id, idempotency_key) DO NOTHING
     RETURNING id`,
    [tenantId, workflowId, idempotencyKey]
  );

  if (insertRes.rowCount && insertRes.rowCount > 0) {
    return { isDuplicate: false, existingRunId: null };
  }

  // Row already exists — fetch the associated run_id
  const existing = await client.query<{ run_id: string | null }>(
    `SELECT run_id
     FROM idempotency_keys
     WHERE tenant_id = $1 AND workflow_id = $2 AND idempotency_key = $3`,
    [tenantId, workflowId, idempotencyKey]
  );

  return {
    isDuplicate: true,
    existingRunId: existing.rows[0]?.run_id ?? null,
  };
}

export async function attachRunToIdempotencyKey(
  client: pg.PoolClient,
  tenantId: string,
  workflowId: string,
  idempotencyKey: string,
  runId: string
): Promise<void> {
  await client.query(
    `UPDATE idempotency_keys
     SET run_id = $1
     WHERE tenant_id = $2 AND workflow_id = $3 AND idempotency_key = $4`,
    [runId, tenantId, workflowId, idempotencyKey]
  );
}
