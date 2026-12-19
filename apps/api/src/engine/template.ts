/**
 * Template resolver for workflow execution contexts.
 * Supports:
 *   - {{trigger.payload.email}}
 *   - {{nodes.node_id.output.status}}
 *   - {{nodes.node_id.output.body.data.id}}
 */

const FULL_EXPR_REGEX = /^\{\{\s*([^}]+?)\s*\}\}$/;
const INLINE_EXPR_REGEX = /\{\{\s*([^}]+?)\s*\}\}/g;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface ExecutionContext {
  trigger: {
    payload: Record<string, unknown>;
    receivedAt?: string;
  };
  nodes: Record<
    string,
    {
      status: string;
      output?: unknown;
    }
  >;
}

/**
 * Safely resolves a dotted path (e.g. "trigger.payload.user.email") against context.
 * Blocks prototype pollution keys.
 */
export function resolvePath(context: unknown, rawPath: string): unknown {
  const path = rawPath.trim();
  if (!path) return undefined;

  const segments = path.split(".").map((s) => s.trim()).filter(Boolean);
  let current: unknown = context;

  for (const segment of segments) {
    if (FORBIDDEN_KEYS.has(segment)) return undefined;
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
    } else if (typeof current === "object") {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }

  return current;
}

/**
 * Resolves a single string expression:
 *  - If the entire string is `{{path}}`, preserves the original typed value (number, boolean, object, null, etc.).
 *  - If it contains inline templates like `Hello {{trigger.payload.name}}`, interpolates to a string.
 */
export function resolveTemplateString(input: string, context: ExecutionContext): unknown {
  const fullMatch = input.match(FULL_EXPR_REGEX);
  if (fullMatch && fullMatch[1]) {
    return resolvePath(context, fullMatch[1]);
  }

  if (!input.includes("{{")) {
    return input;
  }

  return input.replace(INLINE_EXPR_REGEX, (_match, expr: string) => {
    const val = resolvePath(context, expr);
    if (val === undefined || val === null) return "";
    if (typeof val === "object") return JSON.stringify(val);
    return String(val);
  });
}

/**
 * Recursively resolves template expressions inside strings, arrays, and plain objects.
 */
export function resolveTemplateValue<T = unknown>(value: T, context: ExecutionContext): unknown {
  if (typeof value === "string") {
    return resolveTemplateString(value, context);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplateValue(item, context));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = resolveTemplateValue(v, context);
    }
    return out;
  }
  return value;
}

/**
 * Resolves a template value specifically to a string (e.g. URL, header value, task title).
 */
export function resolveTemplateToString(input: string, context: ExecutionContext): string {
  const val = resolveTemplateString(input, context);
  if (val === undefined || val === null) return "";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}
