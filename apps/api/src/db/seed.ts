import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { TaskField, WorkflowGraph } from "@mint/shared";
import { generateWebhookSecret, hashPassword } from "../lib/auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
loadDotenv();

const adminUrl = process.env.DATABASE_ADMIN_URL;
if (!adminUrl) {
  console.error("ERROR: DATABASE_ADMIN_URL is not set in .env");
  process.exit(1);
}

interface SeedTenantSpec {
  name: string;
  slug: string;
  timezone: string;
  rateLimitCeiling: number;
  adminEmail: string;
  adminName: string;
  memberEmail: string;
  memberName: string;
  password: string;
  taskTypeName: string;
  taskTypeDesc: string;
  taskFields: TaskField[];
}

const TENANTS: SeedTenantSpec[] = [
  {
    name: "Acme Corporation",
    slug: "acme",
    timezone: "Asia/Kolkata",
    rateLimitCeiling: 30,
    adminEmail: "admin@acme.io",
    adminName: "Alice Admin",
    memberEmail: "bob@acme.io",
    memberName: "Bob Reviewer",
    password: "Password123!",
    taskTypeName: "Order Approval",
    taskTypeDesc: "Manual review required for high-value customer orders",
    taskFields: [
      { key: "decision_notes", label: "Decision Notes", type: "text", required: true },
      { key: "approved_amount", label: "Approved Amount", type: "number", required: true },
      {
        key: "risk_level",
        label: "Risk Level",
        type: "single_select",
        required: true,
        options: ["low", "medium", "high"],
        defaultValue: "low",
      },
      {
        key: "checks",
        label: "Checks Completed",
        type: "multi_select",
        required: false,
        options: ["kyc", "fraud_scan", "billing_verified"],
      },
      { key: "review_date", label: "Review Date", type: "date", required: false },
    ],
  },
  {
    name: "Globex Industries",
    slug: "globex",
    timezone: "UTC",
    rateLimitCeiling: 20,
    adminEmail: "admin@globex.io",
    adminName: "Grace Admin",
    memberEmail: "evan@globex.io",
    memberName: "Evan Support",
    password: "Password123!",
    taskTypeName: "Support Escalation",
    taskTypeDesc: "Escalated ticket triage form for support leads",
    taskFields: [
      { key: "summary", label: "Resolution Summary", type: "text", required: true },
      {
        key: "priority",
        label: "Priority",
        type: "single_select",
        required: true,
        options: ["p1", "p2", "p3"],
        defaultValue: "p2",
      },
      { key: "attachment_ref", label: "Log Attachment URL", type: "file_upload", required: false },
    ],
  },
];

async function seedTenant(client: pg.Client, spec: SeedTenantSpec) {
  // Check if tenant already exists (idempotent seed)
  const existing = await client.query<{ id: string }>(
    "SELECT id FROM tenants WHERE slug = $1",
    [spec.slug]
  );
  if (existing.rowCount && existing.rowCount > 0) {
    console.log(`  [skip] Tenant '${spec.slug}' already exists`);
    return;
  }

  await client.query("BEGIN");
  try {
    const tenantRes = await client.query<{ id: string }>(
      `INSERT INTO tenants (name, slug, timezone, webhook_signing_secret, rate_limit_ceiling)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [spec.name, spec.slug, spec.timezone, generateWebhookSecret(), spec.rateLimitCeiling]
    );
    const tenantId = tenantRes.rows[0]!.id;

    // Set transaction-local tenant context so FORCE RLS policies pass
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);

    const passwordHash = await hashPassword(spec.password);

    const adminRes = await client.query<{ id: string }>(
      `INSERT INTO users (tenant_id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'admin')
       RETURNING id`,
      [tenantId, spec.adminEmail, spec.adminName, passwordHash]
    );
    const adminId = adminRes.rows[0]!.id;

    const memberRes = await client.query<{ id: string }>(
      `INSERT INTO users (tenant_id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'member')
       RETURNING id`,
      [tenantId, spec.memberEmail, spec.memberName, passwordHash]
    );
    const memberId = memberRes.rows[0]!.id;

    const ttRes = await client.query<{ id: string }>(
      `INSERT INTO task_types (tenant_id, name, description, fields)
       VALUES ($1, $2, $3, $4::jsonb)
       RETURNING id`,
      [tenantId, spec.taskTypeName, spec.taskTypeDesc, JSON.stringify(spec.taskFields)]
    );
    const taskTypeId = ttRes.rows[0]!.id;

    // Workflow 1: API Trigger -> Condition -> (True: Webhook, False: Task -> Webhook)
    // Demonstrates ALL 3 node types (condition, webhook, task) + pause/resume
    const wf1Graph: WorkflowGraph = {
      nodes: [
        {
          id: "trigger_1",
          type: "trigger",
          label: "Order Webhook Trigger",
          position: { x: 260, y: 40 },
          config: { description: "Receives incoming order JSON payload" },
        },
        {
          id: "cond_1",
          type: "condition",
          label: "High Value (>= 1000)?",
          position: { x: 260, y: 170 },
          config: {
            combinator: "AND",
            rules: [{ left: "{{trigger.payload.amount}}", operator: ">=", right: 1000 }],
          },
        },
        {
          id: "task_1",
          type: "task",
          label: `${spec.taskTypeName}`,
          position: { x: 80, y: 330 },
          config: {
            taskTypeId,
            title: "Review {{trigger.payload.email}} ($ {{trigger.payload.amount}})",
            description: "High-value request paused for manual approval.",
            assigneeMode: "static",
            assigneeId: memberId,
            dueInHours: 24,
          },
        },
        {
          id: "wh_auto",
          type: "webhook",
          label: "Auto-Approve Webhook",
          position: { x: 430, y: 330 },
          config: {
            method: "POST",
            url: "https://httpbin.org/post",
            headers: { "X-Tenant": spec.slug },
            body: {
              tenant: spec.slug,
              status: "auto_approved",
              email: "{{trigger.payload.email}}",
              amount: "{{trigger.payload.amount}}",
            },
            retryAttempts: 2,
            retryBackoffMs: 500,
            timeoutMs: 10000,
            onFailure: "halt",
          },
        },
        {
          id: "wh_approved",
          type: "webhook",
          label: "Send Approval Notice",
          position: { x: -40, y: 490 },
          config: {
            method: "POST",
            url: "https://httpbin.org/post",
            headers: { "X-Tenant": spec.slug },
            body: {
              tenant: spec.slug,
              outcome: "approved",
              email: "{{trigger.payload.email}}",
            },
            retryAttempts: 1,
            retryBackoffMs: 500,
            timeoutMs: 10000,
            onFailure: "halt",
          },
        },
        {
          id: "wh_rejected",
          type: "webhook",
          label: "Send Rejection Notice",
          position: { x: 220, y: 490 },
          config: {
            method: "POST",
            url: "https://httpbin.org/post",
            headers: { "X-Tenant": spec.slug },
            body: {
              tenant: spec.slug,
              outcome: "rejected",
              email: "{{trigger.payload.email}}",
            },
            retryAttempts: 1,
            retryBackoffMs: 500,
            timeoutMs: 10000,
            onFailure: "halt",
          },
        },
      ],
      edges: [
        { id: "e1", source: "trigger_1", target: "cond_1", branch: "default" },
        { id: "e2", source: "cond_1", target: "task_1", branch: "true" },
        { id: "e3", source: "cond_1", target: "wh_auto", branch: "false" },
        { id: "e4", source: "task_1", target: "wh_approved", branch: "success" },
        { id: "e5", source: "task_1", target: "wh_rejected", branch: "failure" },
      ],
    };

    const wf1Res = await client.query<{ id: string }>(
      `INSERT INTO workflows (tenant_id, name, description, status, created_by)
       VALUES ($1, $2, $3, 'active', $4)
       RETURNING id`,
      [
        tenantId,
        `${spec.name.split(" ")[0]} Order Approval Flow`,
        "Condition + Task pause/resume + Outbound webhook flow",
        adminId,
      ]
    );
    const wf1Id = wf1Res.rows[0]!.id;

    const wf1VerRes = await client.query<{ id: string }>(
      `INSERT INTO workflow_versions (tenant_id, workflow_id, version_number, graph, is_published, published_at, created_by)
       VALUES ($1, $2, 1, $3::jsonb, TRUE, NOW(), $4)
       RETURNING id`,
      [tenantId, wf1Id, JSON.stringify(wf1Graph), adminId]
    );
    await client.query(
      "UPDATE workflows SET current_version_id = $1, published_version_id = $1 WHERE id = $2",
      [wf1VerRes.rows[0]!.id, wf1Id]
    );

    // Workflow 2: Fast Sync API Trigger -> Outbound Webhook (with failure branch)
    const wf2Graph: WorkflowGraph = {
      nodes: [
        {
          id: "trigger_1",
          type: "trigger",
          label: "Lead Capture Trigger",
          position: { x: 250, y: 60 },
          config: { description: "Captures inbound marketing lead" },
        },
        {
          id: "wh_crm",
          type: "webhook",
          label: "Push to CRM",
          position: { x: 250, y: 200 },
          config: {
            method: "POST",
            url: "https://httpbin.org/post",
            headers: {},
            body: {
              leadEmail: "{{trigger.payload.email}}",
              source: "{{trigger.payload.source}}",
            },
            retryAttempts: 2,
            retryBackoffMs: 500,
            timeoutMs: 8000,
            onFailure: "branch",
          },
        },
        {
          id: "wh_fallback",
          type: "webhook",
          label: "Fallback Alert",
          position: { x: 420, y: 360 },
          config: {
            method: "POST",
            url: "https://httpbin.org/post",
            headers: {},
            body: { alert: "CRM push failed for {{trigger.payload.email}}" },
            retryAttempts: 0,
            retryBackoffMs: 500,
            timeoutMs: 5000,
            onFailure: "halt",
          },
        },
      ],
      edges: [
        { id: "e1", source: "trigger_1", target: "wh_crm", branch: "default" },
        { id: "e2", source: "wh_crm", target: "wh_fallback", branch: "failure" },
      ],
    };

    const wf2Res = await client.query<{ id: string }>(
      `INSERT INTO workflows (tenant_id, name, description, status, created_by)
       VALUES ($1, $2, $3, 'active', $4)
       RETURNING id`,
      [
        tenantId,
        `${spec.name.split(" ")[0]} Lead CRM Sync`,
        "Fast sync webhook trigger with failure branch routing",
        adminId,
      ]
    );
    const wf2Id = wf2Res.rows[0]!.id;

    const wf2VerRes = await client.query<{ id: string }>(
      `INSERT INTO workflow_versions (tenant_id, workflow_id, version_number, graph, is_published, published_at, created_by)
       VALUES ($1, $2, 1, $3::jsonb, TRUE, NOW(), $4)
       RETURNING id`,
      [tenantId, wf2Id, JSON.stringify(wf2Graph), adminId]
    );
    await client.query(
      "UPDATE workflows SET current_version_id = $1, published_version_id = $1 WHERE id = $2",
      [wf2VerRes.rows[0]!.id, wf2Id]
    );

    // Record audit entry
    await client.query(
      `INSERT INTO audit_logs (tenant_id, user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, $2, 'tenant.seeded', 'tenant', $3, $4::jsonb)`,
      [tenantId, adminId, tenantId, JSON.stringify({ slug: spec.slug })]
    );

    await client.query("COMMIT");
    console.log(`  [seeded] Tenant '${spec.slug}'`);
    console.log(`           Admin:  ${spec.adminEmail} / ${spec.password}`);
    console.log(`           Member: ${spec.memberEmail} / ${spec.password}`);
    console.log(`           Workflow 1 (All 3 nodes): /api/v1/hooks/${spec.slug}/${wf1Id}`);
    console.log(`           Workflow 2 (Webhook+Fail): /api/v1/hooks/${spec.slug}/${wf2Id}`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

async function seedSuperAdmin(client: pg.Client) {
  const email = "superadmin@mint.io";
  const password = "Password123!";
  const existing = await client.query<{ id: string }>(
    "SELECT id FROM platform_admins WHERE email = $1",
    [email]
  );
  if (existing.rowCount && existing.rowCount > 0) {
    console.log(`  [skip] Platform superadmin '${email}' already exists`);
    return;
  }
  const passwordHash = await hashPassword(password);
  await client.query(
    `INSERT INTO platform_admins (email, name, password_hash)
     VALUES ($1, $2, $3)`,
    [email, "VerveFlow Super Admin", passwordHash]
  );
  console.log(`  [seeded] Platform superadmin: ${email} / ${password} (leave Tenant Slug blank)`);
}

async function main() {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    console.log("Seeding VerveFlow Multi-Tenant Workflow Engine...");
    await seedSuperAdmin(client);
    for (const spec of TENANTS) {
      await seedTenant(client, spec);
    }
    console.log("Seed complete!");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
