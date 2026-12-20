import type { TaskField, WorkflowGraph } from "@mint/shared";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member" | "superadmin";
  isPlatformAdmin?: boolean;
  tenantId?: string;
  tenantSlug?: string;
  tenantName?: string;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  description: string | null;
  status: "active" | "archived";
  webhook_key: string;
  webhookUrl: string;
  current_version_id: string | null;
  published_version_id: string | null;
  current_version_number: number | null;
  published_version_number: number | null;
  created_at: string;
  updated_at: string;
}

export interface WorkflowVersion {
  id: string;
  version_number: number;
  graph: WorkflowGraph;
  is_published: boolean;
  published_at: string | null;
  created_at: string;
}

export interface TenantUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  is_active: boolean;
  created_at: string;
}

export interface TaskTypeRow {
  id: string;
  name: string;
  description: string | null;
  fields: TaskField[];
  created_at: string;
}

export interface TaskRow {
  id: string;
  run_id: string;
  node_id: string;
  title: string;
  description: string | null;
  status: "pending" | "completed" | "rejected";
  form_data: Record<string, unknown> | null;
  due_at: string | null;
  completed_at: string | null;
  created_at: string;
  task_type_id: string;
  task_type_name: string;
  task_type_fields: TaskField[];
  assignee_id: string;
  assignee_name: string;
  assignee_email: string;
  assignee_is_active: boolean;
  workflow_name: string;
}

export interface WorkflowRunRow {
  id: string;
  workflow_id: string;
  workflow_name: string;
  workflow_version_id: string;
  version_number: number;
  status: "pending" | "running" | "paused" | "completed" | "failed";
  trigger_mode: "sync" | "async";
  trigger_payload: Record<string, unknown>;
  current_node_id: string | null;
  final_output: unknown;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface NodeRunRow {
  id: string;
  node_id: string;
  node_type: string;
  status: string;
  input_data: unknown;
  output_data: unknown;
  error_message: string | null;
  attempt_count: number;
  started_at: string | null;
  completed_at: string | null;
}

export interface NotificationRow {
  id: string;
  title: string;
  body: string;
  link: string | null;
  is_read: boolean;
  created_at: string;
}

export interface AuditLogRow {
  id: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  user_name: string | null;
  user_email: string | null;
}
