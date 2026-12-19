import type pg from "pg";

export interface AuditLogEntry {
  tenantId: string;
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Writes an immutable audit log entry inside the active tenant transaction.
 * Because this runs on the same `client` as the mutating query, the audit entry
 * is atomically committed or rolled back with the operation itself.
 */
export async function recordAuditLog(
  client: pg.PoolClient,
  entry: AuditLogEntry
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (tenant_id, user_id, action, resource_type, resource_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      entry.tenantId,
      entry.userId ?? null,
      entry.action,
      entry.resourceType,
      entry.resourceId ?? null,
      JSON.stringify(entry.metadata ?? {}),
    ]
  );
}
