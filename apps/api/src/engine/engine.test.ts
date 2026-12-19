import { describe, expect, it, vi } from "vitest";
import type { WorkflowGraph } from "@mint/shared";
import { resolveTemplateString, resolveTemplateValue, type ExecutionContext } from "./template.js";
import { evaluateCondition } from "./condition.js";
import { assertSafeWebhookUrl } from "./ssrf.js";
import { findNextEdge, findNodeById, findTriggerNode } from "./runner.js";
import { reserveIdempotencyKey } from "./idempotency.js";

const baseContext: ExecutionContext = {
  trigger: {
    payload: {
      email: "alice@acme.io",
      amount: 1500,
      plan: "enterprise",
      tags: ["vip", "annual"],
      emptyField: "",
      nested: { country: "IN" },
    },
  },
  nodes: {
    w1: {
      status: "completed",
      output: { statusCode: 200, body: { ticketId: "T-42" } },
    },
  },
};

describe("Template Resolution", () => {
  it("preserves original types for full expressions", () => {
    expect(resolveTemplateString("{{trigger.payload.amount}}", baseContext)).toBe(1500);
    expect(resolveTemplateString("{{trigger.payload.tags}}", baseContext)).toEqual(["vip", "annual"]);
  });

  it("interpolates inline expressions into strings", () => {
    expect(
      resolveTemplateString("Ticket {{nodes.w1.output.body.ticketId}} for {{trigger.payload.email}}", baseContext)
    ).toBe("Ticket T-42 for alice@acme.io");
  });

  it("recursively resolves objects and arrays", () => {
    expect(
      resolveTemplateValue(
        {
          user: "{{trigger.payload.email}}",
          meta: ["{{trigger.payload.nested.country}}", "{{nodes.w1.output.statusCode}}"],
        },
        baseContext
      )
    ).toEqual({
      user: "alice@acme.io",
      meta: ["IN", 200],
    });
  });

  it("blocks prototype pollution paths", () => {
    expect(resolveTemplateString("{{trigger.__proto__.polluted}}", baseContext)).toBeUndefined();
    expect(resolveTemplateString("{{trigger.constructor.name}}", baseContext)).toBeUndefined();
  });
});

describe("Condition Expression Evaluation", () => {
  it("supports ==, !=, >, >=, <, <=", () => {
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.plan}}", operator: "==", right: "enterprise" }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.plan}}", operator: "!=", right: "free" }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.amount}}", operator: ">", right: 1000 }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.amount}}", operator: ">=", right: 1500 }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.amount}}", operator: "<", right: 2000 }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.amount}}", operator: "<=", right: 1499 }] }, baseContext).passed
    ).toBe(false);
  });

  it("supports contains, starts_with, and is_empty", () => {
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.email}}", operator: "contains", right: "@acme.io" }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.tags}}", operator: "contains", right: "vip" }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.email}}", operator: "starts_with", right: "alice" }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.emptyField}}", operator: "is_empty" }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.missingField}}", operator: "is_empty" }] }, baseContext).passed
    ).toBe(true);
    expect(
      evaluateCondition({ combinator: "AND", rules: [{ left: "{{trigger.payload.plan}}", operator: "is_empty" }] }, baseContext).passed
    ).toBe(false);
  });

  it("supports compound AND / OR logic", () => {
    expect(
      evaluateCondition(
        {
          combinator: "AND",
          rules: [
            { left: "{{trigger.payload.amount}}", operator: ">=", right: 1000 },
            { left: "{{trigger.payload.plan}}", operator: "==", right: "free" },
          ],
        },
        baseContext
      ).passed
    ).toBe(false);

    expect(
      evaluateCondition(
        {
          combinator: "OR",
          rules: [
            { left: "{{trigger.payload.amount}}", operator: ">=", right: 1000 },
            { left: "{{trigger.payload.plan}}", operator: "==", right: "free" },
          ],
        },
        baseContext
      ).passed
    ).toBe(true);
  });
});

describe("Node Traversal Logic", () => {
  const graph: WorkflowGraph = {
    nodes: [
      { id: "t1", type: "trigger", label: "Trigger", position: { x: 0, y: 0 }, config: {} },
      {
        id: "c1",
        type: "condition",
        label: "Check",
        position: { x: 0, y: 100 },
        config: { combinator: "AND", rules: [{ left: "{{trigger.payload.amount}}", operator: ">", right: 100 }] },
      },
      {
        id: "w_true",
        type: "webhook",
        label: "True Webhook",
        position: { x: -100, y: 200 },
        config: { method: "POST", url: "https://example.com/yes", headers: {}, retryAttempts: 0, retryBackoffMs: 100, timeoutMs: 1000, onFailure: "halt" },
      },
      {
        id: "w_false",
        type: "webhook",
        label: "False Webhook",
        position: { x: 100, y: 200 },
        config: { method: "POST", url: "https://example.com/no", headers: {}, retryAttempts: 0, retryBackoffMs: 100, timeoutMs: 1000, onFailure: "halt" },
      },
    ],
    edges: [
      { id: "e1", source: "t1", target: "c1", branch: "default" },
      { id: "e2", source: "c1", target: "w_true", branch: "true" },
      { id: "e3", source: "c1", target: "w_false", branch: "false" },
    ],
  };

  it("locates trigger node and nodes by id", () => {
    expect(findTriggerNode(graph)?.id).toBe("t1");
    expect(findNodeById(graph, "w_true")?.type).toBe("webhook");
  });

  it("routes condition branches accurately", () => {
    expect(findNextEdge(graph, "t1", "default")?.target).toBe("c1");
    expect(findNextEdge(graph, "c1", "true")?.target).toBe("w_true");
    expect(findNextEdge(graph, "c1", "false")?.target).toBe("w_false");
    expect(findNextEdge(graph, "w_true", "success")).toBeUndefined();
  });
});

describe("SSRF Protection for Outbound Webhooks", () => {
  it("blocks localhost, loopback, RFC1918, metadata IPs, and non-http schemes", async () => {
    await expect(assertSafeWebhookUrl("http://localhost:8080/secret")).rejects.toThrow(/blocked/i);
    await expect(assertSafeWebhookUrl("http://127.0.0.1/admin")).rejects.toThrow(/blocked/i);
    await expect(assertSafeWebhookUrl("http://10.0.0.5/internal")).rejects.toThrow(/blocked/i);
    await expect(assertSafeWebhookUrl("http://192.168.1.1/router")).rejects.toThrow(/blocked/i);
    await expect(assertSafeWebhookUrl("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(/blocked/i);
    await expect(assertSafeWebhookUrl("file:///etc/passwd")).rejects.toThrow(/protocol/i);
  });

  it("blocks hostnames resolving via DNS to private IPs", async () => {
    const fakeDns = vi.fn().mockResolvedValue([{ address: "10.2.3.4", family: 4 }]);
    await expect(
      assertSafeWebhookUrl("https://evil.example.com/hook", { dnsLookup: fakeDns })
    ).rejects.toThrow(/private IP/i);
  });

  it("allows public HTTPS URLs", async () => {
    const fakeDns = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const url = await assertSafeWebhookUrl("https://example.com/webhook", { dnsLookup: fakeDns });
    expect(url.hostname).toBe("example.com");
  });
});

describe("Idempotency Key Deduplication", () => {
  it("reserves a new key on first request and returns duplicate with existing runId on replay", async () => {
    const store = new Map<string, string | null>();
    const fakeClient = {
      query: vi.fn(async (sql: string, params: string[]) => {
        const [tenantId, wfId, key] = params;
        const composite = `${tenantId}:${wfId}:${key}`;
        if (sql.includes("INSERT INTO idempotency_keys")) {
          if (store.has(composite)) {
            return { rowCount: 0, rows: [] };
          }
          store.set(composite, "run-123");
          return { rowCount: 1, rows: [{ id: "idem-1" }] };
        }
        return { rowCount: 1, rows: [{ run_id: store.get(composite) ?? null }] };
      }),
    };

    const first = await reserveIdempotencyKey(fakeClient as never, "t1", "w1", "key-abc");
    expect(first).toEqual({ isDuplicate: false, existingRunId: null });

    const second = await reserveIdempotencyKey(fakeClient as never, "t1", "w1", "key-abc");
    expect(second).toEqual({ isDuplicate: true, existingRunId: "run-123" });

    // Different tenant with same key must NOT collide
    const otherTenant = await reserveIdempotencyKey(fakeClient as never, "t2", "w1", "key-abc");
    expect(otherTenant).toEqual({ isDuplicate: false, existingRunId: null });
  });
});
