-- =============================================================================
-- Migration 0002: Narrow SECURITY DEFINER functions for the Execution Worker
-- Keeps runtime role `mint_app` strictly NOBYPASSRLS while enabling safe
-- multi-tenant job claiming with FOR UPDATE SKIP LOCKED and stale recovery.
-- =============================================================================

CREATE OR REPLACE FUNCTION claim_next_execution_job(
  p_worker_id     TEXT,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS TABLE (
  id           UUID,
  tenant_id    UUID,
  run_id       UUID,
  job_type     TEXT,
  node_id      TEXT,
  payload      JSONB,
  attempts     INTEGER,
  max_attempts INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  WITH next_job AS (
    SELECT j.id
    FROM execution_jobs j
    WHERE j.status = 'queued'
      AND j.run_at <= NOW()
    ORDER BY j.run_at ASC, j.created_at ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  UPDATE execution_jobs j
  SET status       = 'processing',
      locked_by    = p_worker_id,
      locked_until = NOW() + make_interval(secs => p_lease_seconds),
      attempts     = j.attempts + 1,
      updated_at   = NOW()
  FROM next_job
  WHERE j.id = next_job.id
  RETURNING j.id, j.tenant_id, j.run_id, j.job_type, j.node_id, j.payload, j.attempts, j.max_attempts;
END;
$$;

CREATE OR REPLACE FUNCTION reclaim_stale_execution_jobs()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  reclaimed_count INTEGER;
BEGIN
  UPDATE execution_jobs
  SET status       = CASE WHEN attempts < max_attempts THEN 'queued' ELSE 'failed' END,
      locked_by    = NULL,
      locked_until = NULL,
      run_at       = NOW(),
      last_error   = COALESCE(last_error, 'Worker lease expired; reclaimed automatically'),
      updated_at   = NOW()
  WHERE status = 'processing'
    AND locked_until IS NOT NULL
    AND locked_until < NOW();

  GET DIAGNOSTICS reclaimed_count = ROW_COUNT;
  RETURN reclaimed_count;
END;
$$;

CREATE OR REPLACE FUNCTION complete_execution_job(p_job_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE execution_jobs
  SET status       = 'completed',
      locked_by    = NULL,
      locked_until = NULL,
      updated_at   = NOW()
  WHERE id = p_job_id;
$$;

CREATE OR REPLACE FUNCTION fail_execution_job(
  p_job_id          UUID,
  p_error           TEXT,
  p_backoff_seconds INTEGER DEFAULT 5
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE execution_jobs
  SET status       = CASE WHEN attempts < max_attempts THEN 'queued' ELSE 'failed' END,
      locked_by    = NULL,
      locked_until = NULL,
      run_at       = CASE
                       WHEN attempts < max_attempts
                         THEN NOW() + make_interval(secs => p_backoff_seconds)
                       ELSE run_at
                     END,
      last_error   = p_error,
      updated_at   = NOW()
  WHERE id = p_job_id;
$$;
