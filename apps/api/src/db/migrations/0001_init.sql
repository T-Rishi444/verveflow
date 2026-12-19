-- =============================================================================
-- MINT Multi-Tenant Workflow Engine — Initial Schema & RLS Enforcement
-- PostgreSQL 16+
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper: safely returns current tenant UUID from transaction-local setting.
-- Returns NULL when unset or empty, ensuring all RLS policies FAIL CLOSED.
CREATE OR REPLACE FUNCTION app_current_tenant_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_tenant_id', true), '')::uuid;
$$;

-- Helper: updates updated_at timestamp automatically
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- =============================================================================
-- 1. TENANTS (root isolation entity)
-- =============================================================================
CREATE TABLE IF NOT EXISTS tenants (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                   TEXT NOT NULL,
  slug                   TEXT NOT NULL UNIQUE,
  status                 TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  timezone               TEXT NOT NULL DEFAULT 'UTC',
  webhook_signing_secret TEXT NOT NULL,
  rate_limit_ceiling     INTEGER NOT NULL DEFAULT 60 CHECK (rate_limit_ceiling >= 1),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_tenants_updated_at
  BEFORE UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- 2. USERS
-- =============================================================================
CREATE TABLE IF NOT EXISTS users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, email),
  UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_users_tenant_active ON users (tenant_id, is_active);

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- 3. TASK TYPES (per-tenant configurable task form schemas)
-- =============================================================================
CREATE TABLE IF NOT EXISTS task_types (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  fields      JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name),
  UNIQUE (tenant_id, id)
);

CREATE TRIGGER trg_task_types_updated_at
  BEFORE UPDATE ON task_types
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- 4. WORKFLOWS
-- =============================================================================
CREATE TABLE IF NOT EXISTS workflows (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  description          TEXT,
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  current_version_id   UUID,
  published_version_id UUID,
  webhook_key          TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(24), 'hex'),
  created_by           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_workflows_tenant_status ON workflows (tenant_id, status, updated_at DESC);

CREATE TRIGGER trg_workflows_updated_at
  BEFORE UPDATE ON workflows
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- 5. WORKFLOW VERSIONS (published snapshots are IMMUTABLE)
-- =============================================================================
CREATE TABLE IF NOT EXISTS workflow_versions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id    UUID NOT NULL,
  version_number INTEGER NOT NULL,
  graph          JSONB NOT NULL,
  is_published   BOOLEAN NOT NULL DEFAULT FALSE,
  published_at   TIMESTAMPTZ,
  created_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, workflow_id) REFERENCES workflows(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, workflow_id, version_number),
  UNIQUE (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_wf_versions_workflow ON workflow_versions (tenant_id, workflow_id, version_number DESC);

-- Prevent mutation of published workflow snapshots (Immutability guarantee #3)
CREATE OR REPLACE FUNCTION prevent_published_version_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.is_published = TRUE THEN
    IF current_setting('app.allow_tenant_delete', true) = 'true' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Published workflow version % is immutable and cannot be modified or deleted', OLD.id;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_workflow_versions_immutable
  BEFORE UPDATE OR DELETE ON workflow_versions
  FOR EACH ROW EXECUTE FUNCTION prevent_published_version_mutation();

-- Wire circular FKs on workflows after workflow_versions exists
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_workflows_current_version') THEN
    ALTER TABLE workflows
      ADD CONSTRAINT fk_workflows_current_version
      FOREIGN KEY (current_version_id) REFERENCES workflow_versions(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_workflows_published_version') THEN
    ALTER TABLE workflows
      ADD CONSTRAINT fk_workflows_published_version
      FOREIGN KEY (published_version_id) REFERENCES workflow_versions(id) ON DELETE SET NULL;
  END IF;
END;
$$;

-- =============================================================================
-- 6. WORKFLOW RUNS (pinned to immutable workflow_version_id)
-- =============================================================================
CREATE TABLE IF NOT EXISTS workflow_runs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id         UUID NOT NULL,
  workflow_version_id UUID NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'running', 'paused', 'completed', 'failed')),
  trigger_mode        TEXT NOT NULL DEFAULT 'async' CHECK (trigger_mode IN ('sync', 'async')),
  trigger_payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
  execution_context   JSONB NOT NULL DEFAULT '{}'::jsonb,
  current_node_id     TEXT,
  final_output        JSONB,
  error_message       TEXT,
  started_at          TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, workflow_id) REFERENCES workflows(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, workflow_version_id) REFERENCES workflow_versions(tenant_id, id),
  UNIQUE (tenant_id, id)
);

-- High-growth indexing strategy for workflow_runs
CREATE INDEX IF NOT EXISTS idx_wf_runs_tenant_created ON workflow_runs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wf_runs_tenant_wf_created ON workflow_runs (tenant_id, workflow_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wf_runs_active_status ON workflow_runs (tenant_id, status, updated_at DESC)
  WHERE status IN ('pending', 'running', 'paused');

CREATE TRIGGER trg_workflow_runs_updated_at
  BEFORE UPDATE ON workflow_runs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- 7. NODE RUNS (step-level execution checkpoints)
-- =============================================================================
CREATE TABLE IF NOT EXISTS node_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id        UUID NOT NULL,
  node_id       TEXT NOT NULL,
  node_type     TEXT NOT NULL CHECK (node_type IN ('trigger', 'condition', 'webhook', 'task')),
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'running', 'paused', 'completed', 'failed', 'skipped')),
  input_data    JSONB,
  output_data   JSONB,
  error_message TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, run_id) REFERENCES workflow_runs(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, run_id, node_id)
);

-- High-growth indexing strategy for node_runs
CREATE INDEX IF NOT EXISTS idx_node_runs_tenant_run_time ON node_runs (tenant_id, run_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_node_runs_tenant_status ON node_runs (tenant_id, status)
  WHERE status IN ('running', 'paused', 'failed');

-- =============================================================================
-- 8. IDEMPOTENCY KEYS (concurrent-safe deduplication)
-- =============================================================================
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_id     UUID NOT NULL,
  idempotency_key TEXT NOT NULL,
  run_id          UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, workflow_id) REFERENCES workflows(tenant_id, id) ON DELETE CASCADE,
  UNIQUE (tenant_id, workflow_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys (created_at);

-- =============================================================================
-- 9. EXECUTION JOBS (dedicated durable PostgreSQL worker queue)
-- =============================================================================
CREATE TABLE IF NOT EXISTS execution_jobs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id        UUID NOT NULL,
  job_type      TEXT NOT NULL CHECK (job_type IN ('start_run', 'resume_run')),
  node_id       TEXT,
  payload       JSONB NOT NULL DEFAULT '{}'::jsonb,
  status        TEXT NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 5,
  run_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_by     TEXT,
  locked_until  TIMESTAMPTZ,
  last_error    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, run_id) REFERENCES workflow_runs(tenant_id, id) ON DELETE CASCADE
);

-- Fast queue polling index (SKIP LOCKED) + stale lease recovery index
CREATE INDEX IF NOT EXISTS idx_exec_jobs_poll ON execution_jobs (status, run_at ASC)
  WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS idx_exec_jobs_stale ON execution_jobs (status, locked_until ASC)
  WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS idx_exec_jobs_tenant_run ON execution_jobs (tenant_id, run_id);

CREATE TRIGGER trg_execution_jobs_updated_at
  BEFORE UPDATE ON execution_jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- 10. TASKS (human-in-the-loop pause/resume nodes)
-- =============================================================================
CREATE TABLE IF NOT EXISTS tasks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  run_id        UUID NOT NULL,
  node_id       TEXT NOT NULL,
  task_type_id  UUID NOT NULL,
  assignee_id   UUID NOT NULL,
  title         TEXT NOT NULL,
  description   TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'rejected')),
  form_data     JSONB,
  due_at        TIMESTAMPTZ,
  completed_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, run_id) REFERENCES workflow_runs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, task_type_id) REFERENCES task_types(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES users(tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_tasks_tenant_assignee ON tasks (tenant_id, assignee_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_run ON tasks (tenant_id, run_id);

CREATE TRIGGER trg_tasks_updated_at
  BEFORE UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================================
-- 11. NOTIFICATIONS (in-app links to task forms)
-- =============================================================================
CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  link       TEXT,
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications (tenant_id, user_id, is_read, created_at DESC);

-- =============================================================================
-- 12. AUDIT LOGS (per-tenant immutable write audit trail)
-- =============================================================================
CREATE TABLE IF NOT EXISTS audit_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  action        TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id   TEXT,
  metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_time ON audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_resource ON audit_logs (tenant_id, resource_type, resource_id);

-- =============================================================================
-- 13. ROW-LEVEL SECURITY (RLS) POLICIES — FAIL-CLOSED
-- =============================================================================

-- Tenants table: tenant can only see/update its own row
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_tenants ON tenants;
CREATE POLICY tenant_isolation_tenants ON tenants
  USING (id = app_current_tenant_id())
  WITH CHECK (id = app_current_tenant_id());

-- All tenant-owned tables: strict tenant_id = app_current_tenant_id()
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users',
    'task_types',
    'workflows',
    'workflow_versions',
    'workflow_runs',
    'node_runs',
    'idempotency_keys',
    'execution_jobs',
    'tasks',
    'notifications',
    'audit_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (tenant_id = app_current_tenant_id()) WITH CHECK (tenant_id = app_current_tenant_id());',
      tbl, tbl
    );
  END LOOP;
END;
$$;

-- =============================================================================
-- 14. NARROW SECURITY DEFINER HELPERS (avoid giving runtime role BYPASSRLS)
-- =============================================================================

-- Resolve tenant id & status by slug for login flow
CREATE OR REPLACE FUNCTION resolve_tenant_by_slug(p_slug TEXT)
RETURNS TABLE (id UUID, name TEXT, slug TEXT, status TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT t.id, t.name, t.slug, t.status
  FROM tenants t
  WHERE t.slug = p_slug
  LIMIT 1;
$$;

-- Resolve inbound webhook target by tenant slug & workflow id
CREATE OR REPLACE FUNCTION resolve_webhook_target(p_tenant_slug TEXT, p_workflow_id UUID)
RETURNS TABLE (
  tenant_id UUID,
  tenant_status TEXT,
  rate_limit_ceiling INTEGER,
  webhook_signing_secret TEXT,
  workflow_id UUID,
  workflow_status TEXT,
  published_version_id UUID
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    t.id,
    t.status,
    t.rate_limit_ceiling,
    t.webhook_signing_secret,
    w.id,
    w.status,
    w.published_version_id
  FROM tenants t
  JOIN workflows w ON w.tenant_id = t.id
  WHERE t.slug = p_tenant_slug
    AND w.id = p_workflow_id
  LIMIT 1;
$$;
