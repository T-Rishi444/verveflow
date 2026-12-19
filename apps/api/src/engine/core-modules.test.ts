import { describe, expect, it, vi, beforeEach } from "vitest";
import { checkTenantRateLimit, resetRateLimits } from "../lib/rate-limiter.js";
import { executeWebhookNode } from "./webhook-runner.js";
import type { ExecutionContext } from "./template.js";

const ctx: ExecutionContext = {
  trigger: { payload: { email: "test@acme.io", amount: 500 } },
  nodes: {},
};

describe("Per-tenant Rate Limiter", () => {
  beforeEach(() => {
    resetRateLimits();
  });

  it("allows requests within the ceiling and rejects over ceiling with retryAfterSeconds", () => {
    const t0 = 1_000_000;
    expect(checkTenantRateLimit("tenant-a", 2, t0)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    expect(checkTenantRateLimit("tenant-a", 2, t0 + 100)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 0,
      retryAfterSeconds: 0,
    });

    const blocked = checkTenantRateLimit("tenant-a", 2, t0 + 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // Different tenant is completely unaffected
    expect(checkTenantRateLimit("tenant-b", 2, t0 + 200).allowed).toBe(true);
  });

  it("resets allowance after the 60s rolling window expires", () => {
    const t0 = 2_000_000;
    expect(checkTenantRateLimit("tenant-a", 1, t0).allowed).toBe(true);
    expect(checkTenantRateLimit("tenant-a", 1, t0 + 1000).allowed).toBe(false);
    expect(checkTenantRateLimit("tenant-a", 1, t0 + 60_001).allowed).toBe(true);
  });
});

describe("Webhook Runner (retries, redirects, timeouts, body limit)", () => {
  it("retries 500 errors and succeeds on subsequent attempt", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      );

    const res = await executeWebhookNode(
      {
        id: "w1",
        type: "webhook",
        label: "Retry Test",
        position: { x: 0, y: 0 },
        config: {
          method: "POST",
          url: "https://example.com/hook",
          headers: { "X-User": "{{trigger.payload.email}}" },
          body: { amount: "{{trigger.payload.amount}}" },
          retryAttempts: 2,
          retryBackoffMs: 10,
          timeoutMs: 2000,
          onFailure: "halt",
        },
      },
      ctx,
      { allowPrivateIps: true, fetchImpl: fetchMock as unknown as typeof fetch }
    );

    expect(res.ok).toBe(true);
    expect(res.attempts).toBe(2);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry 4xx client errors (except 429)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("bad input", { status: 400 }));
    const res = await executeWebhookNode(
      {
        id: "w1",
        type: "webhook",
        label: "400 Test",
        position: { x: 0, y: 0 },
        config: {
          method: "POST",
          url: "https://example.com/hook",
          headers: {},
          retryAttempts: 3,
          retryBackoffMs: 10,
          timeoutMs: 2000,
          onFailure: "halt",
        },
      },
      ctx,
      { allowPrivateIps: true, fetchImpl: fetchMock as unknown as typeof fetch }
    );

    expect(res.ok).toBe(false);
    expect(res.statusCode).toBe(400);
    expect(res.attempts).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks 3xx redirects to prevent redirect-based SSRF bypasses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } })
    );
    const res = await executeWebhookNode(
      {
        id: "w1",
        type: "webhook",
        label: "Redirect Test",
        position: { x: 0, y: 0 },
        config: {
          method: "GET",
          url: "https://example.com/redirect",
          headers: {},
          retryAttempts: 2,
          retryBackoffMs: 10,
          timeoutMs: 2000,
          onFailure: "halt",
        },
      },
      ctx,
      { allowPrivateIps: true, fetchImpl: fetchMock as unknown as typeof fetch }
    );

    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/redirect/i);
    expect(res.attempts).toBe(1);
  });

  it("enforces response byte cap", async () => {
    const bigBody = "a".repeat(2048);
    const fetchMock = vi.fn().mockResolvedValue(new Response(bigBody, { status: 200 }));
    const res = await executeWebhookNode(
      {
        id: "w1",
        type: "webhook",
        label: "Size Test",
        position: { x: 0, y: 0 },
        config: {
          method: "GET",
          url: "https://example.com/big",
          headers: {},
          retryAttempts: 0,
          retryBackoffMs: 10,
          timeoutMs: 2000,
          onFailure: "halt",
        },
      },
      ctx,
      { allowPrivateIps: true, maxResponseBytes: 512, fetchImpl: fetchMock as unknown as typeof fetch }
    );

    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/maximum allowed size/i);
  });
});
