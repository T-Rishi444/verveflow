import type { WorkflowNode } from "@mint/shared";
import { resolveTemplateToString, resolveTemplateValue, type ExecutionContext } from "./template.js";
import { assertSafeWebhookUrl } from "./ssrf.js";

type WebhookNode = Extract<WorkflowNode, { type: "webhook" }>;

export interface WebhookExecutionOptions {
  allowPrivateIps?: boolean;
  maxResponseBytes?: number;
  fetchImpl?: typeof fetch;
}

export interface WebhookExecutionResult {
  ok: boolean;
  statusCode: number | null;
  headers: Record<string, string>;
  body: unknown;
  attempts: number;
  error?: string;
  durationMs: number;
}

const STRIPPED_HEADERS = new Set(["host", "content-length", "connection"]);

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<unknown> {
  if (!response.body) {
    return null;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new Error(`Webhook response exceeded maximum allowed size of ${maxBytes} bytes`);
    }
    chunks.push(value);
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder("utf-8").decode(merged);
  if (!text) return null;

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function executeWebhookNode(
  node: WebhookNode,
  context: ExecutionContext,
  options: WebhookExecutionOptions = {}
): Promise<WebhookExecutionResult> {
  const startedAt = Date.now();
  const maxResponseBytes = options.maxResponseBytes ?? 1_048_576;
  const fetchFn = options.fetchImpl ?? fetch;

  const resolvedUrl = resolveTemplateToString(node.config.url, context);
  const safeUrl = await assertSafeWebhookUrl(resolvedUrl, {
    allowPrivateIps: options.allowPrivateIps,
  });

  const resolvedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(node.config.headers ?? {})) {
    if (STRIPPED_HEADERS.has(k.toLowerCase())) continue;
    resolvedHeaders[k] = resolveTemplateToString(v, context);
  }

  let bodyPayload: string | undefined;
  const canSendBody = node.config.method !== "GET";
  if (canSendBody && node.config.body !== undefined && node.config.body !== null) {
    const resolvedBody = resolveTemplateValue(node.config.body, context);
    bodyPayload = typeof resolvedBody === "string" ? resolvedBody : JSON.stringify(resolvedBody);
    if (!Object.keys(resolvedHeaders).some((h) => h.toLowerCase() === "content-type")) {
      resolvedHeaders["Content-Type"] = "application/json";
    }
  }

  const maxAttempts = Math.max(1, 1 + (node.config.retryAttempts ?? 0));
  let lastError = "Webhook request failed";
  let lastStatusCode: number | null = null;
  let lastHeaders: Record<string, string> = {};
  let lastBody: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), node.config.timeoutMs);

    try {
      const response = await fetchFn(safeUrl.toString(), {
        method: node.config.method,
        headers: resolvedHeaders,
        body: bodyPayload,
        redirect: "manual",
        signal: controller.signal,
      });

      clearTimeout(timer);
      lastStatusCode = response.status;
      lastHeaders = {};
      response.headers.forEach((val, key) => {
        lastHeaders[key] = val;
      });

      // Block 3xx redirects to prevent redirect-based SSRF bypasses
      if (response.status >= 300 && response.status < 400) {
        lastError = `Webhook returned disallowed redirect status ${response.status}`;
        return {
          ok: false,
          statusCode: lastStatusCode,
          headers: lastHeaders,
          body: null,
          attempts: attempt,
          error: lastError,
          durationMs: Date.now() - startedAt,
        };
      }

      lastBody = await readBodyWithLimit(response, maxResponseBytes);

      if (response.ok) {
        return {
          ok: true,
          statusCode: lastStatusCode,
          headers: lastHeaders,
          body: lastBody,
          attempts: attempt,
          durationMs: Date.now() - startedAt,
        };
      }

      lastError = `Webhook returned HTTP ${response.status}`;

      // Do not retry 4xx client errors except 429
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        return {
          ok: false,
          statusCode: lastStatusCode,
          headers: lastHeaders,
          body: lastBody,
          attempts: attempt,
          error: lastError,
          durationMs: Date.now() - startedAt,
        };
      }
    } catch (err: unknown) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === "AbortError") {
        lastError = `Webhook timed out after ${node.config.timeoutMs}ms`;
      } else {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (attempt < maxAttempts) {
      const backoff = node.config.retryBackoffMs * Math.pow(2, attempt - 1);
      await sleep(backoff);
    }
  }

  return {
    ok: false,
    statusCode: lastStatusCode,
    headers: lastHeaders,
    body: lastBody,
    attempts: maxAttempts,
    error: lastError,
    durationMs: Date.now() - startedAt,
  };
}
