import { z } from "zod";
import { getEnv } from "../config/env.js";
import { Errors } from "../lib/errors.js";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface TenantAiContext {
  tenantSlug: string;
  tenantName: string;
  taskTypes: Array<{
    id: string;
    name: string;
    description: string | null;
    fields: Array<{ key: string; label: string; type: string; required?: boolean }>;
  }>;
  users: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
  }>;
}

export const AiCopilotResponseSchema = z.object({
  mode: z.enum(["clarify", "workflow"]),
  message: z.string().min(1),
  questions: z.array(z.string()).default([]),
  workflowName: z.string().optional(),
  workflowDescription: z.string().optional(),
  graph: z.unknown().optional(),
});

export type AiCopilotResponse = z.infer<typeof AiCopilotResponseSchema>;

export function buildSystemPrompt(ctx: TenantAiContext): string {
  return `You are the VerveFlow Workflow Engine AI Architect for organization "${ctx.tenantName}" (tenant slug: "${ctx.tenantSlug}").

Your job is to help the user design valid directed acyclic workflow graphs (DAGs) from plain English.

CRITICAL RULES:
1. NEVER guess missing business details (such as webhook URLs, condition thresholds/fields, which user should be assigned a task, or what happens on the true/false/rejected branch). If anything essential is missing or ambiguous, respond with "mode": "clarify" and ask 1–4 concise clarifying questions.
2. You ONLY have access to this tenant's resources listed below. NEVER invent or reference user IDs or task type IDs that are not in these lists.
3. Only emit "mode": "workflow" once you have enough information to build a complete, valid workflow graph.
4. When a "current draft workflow graph" is provided in the conversation, MODIFY that existing graph according to the user's request — preserve all existing node IDs, positions, and configurations unless the user explicitly asks to change or remove them, and return the full updated graph (so it can be applied straight back onto the canvas).
5. Every response MUST be strictly valid JSON matching this exact shape (no markdown fences, no extra text outside JSON):
{
  "mode": "clarify" | "workflow",
  "message": "string explaining your questions or summarizing the generated workflow",
  "questions": ["optional list of clarifying questions when mode is clarify"],
  "workflowName": "concise name when mode is workflow",
  "workflowDescription": "short description when mode is workflow",
  "graph": {
    "nodes": [ ... ],
    "edges": [ ... ]
  }
}

WORKFLOW GRAPH RULES (enforced by our semantic validator before saving):
- Exactly ONE node with type "trigger" (and NO incoming edges to it).
- Allowed node types: "trigger", "condition", "webhook", "task".
- Every "condition" node MUST have BOTH a "true" branch edge and a "false" branch edge connected.
- Supported condition operators: "==", "!=", ">", ">=", "<", "<=", "contains", "starts_with", "is_empty".
- Condition combinator: "AND" or "OR".
- Every "webhook" node with onFailure="branch" MUST have a "failure" branch edge connected.
- Allowed webhook methods: "GET", "POST", "PUT", "PATCH", "DELETE".
- No cycles (must be a DAG). No unreachable/orphan nodes.
- Template syntax: "{{trigger.payload.fieldName}}" or "{{nodes.<upstreamNodeId>.output.<field>}}". Never reference a node that is not strictly upstream.
- Node schema:
  - trigger:   { id, type: "trigger", label, position: { x, y }, config: { description? } }
  - condition: { id, type: "condition", label, position: { x, y }, config: { combinator: "AND"|"OR", rules: [{ left, operator, right? }] } }
  - webhook:   { id, type: "webhook", label, position: { x, y }, config: { method, url, headers: {}, body?, retryAttempts: 2, retryBackoffMs: 1000, timeoutMs: 10000, onFailure: "halt"|"branch" } }
  - task:      { id, type: "task", label, position: { x, y }, config: { taskTypeId, title, description?, assigneeMode: "static"|"template", assigneeId?, assigneeTemplate?, dueInHours? } }
- Edge schema: { id, source, target, branch: "default"|"true"|"false"|"success"|"failure" }
  - trigger outgoing branch MUST be "default"
  - condition outgoing branches MUST be "true" and "false"
  - webhook outgoing branches are "success" (and "failure" when onFailure="branch")
  - task outgoing branches are "success" and "failure"
- Layout nodes nicely top-to-bottom starting around x: 260, y: 40, spacing y by ~160 and branches horizontally by ~260.

AVAILABLE TENANT TASK TYPES (use exact UUID for taskTypeId):
${JSON.stringify(ctx.taskTypes, null, 2)}

AVAILABLE TENANT USERS (active only; use exact UUID for static assigneeId):
${JSON.stringify(ctx.users, null, 2)}
`;
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  // Strip markdown code fences if a model wraps JSON in ```json ... ```
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

async function callGemini(
  systemPrompt: string,
  messages: ChatMessage[],
  model: string,
  apiKey: string
): Promise<string> {
  const contents = messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));

  // Strictly use the model configured via LLM_MODEL in .env, with retry/backoff on transient 503/429 spikes
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let lastStatus = 0;
  let lastErrorText = "";

  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) {
          throw Errors.badRequest("Gemini returned an empty response");
        }
        return text;
      }

      lastStatus = res.status;
      lastErrorText = await res.text();

      if (res.status !== 503 && res.status !== 429) {
        throw Errors.badRequest(`Gemini API error (${res.status}): ${lastErrorText.slice(0, 300)}`);
      }

      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        throw Errors.badRequest(`Gemini model '${model}' timed out after 30s. Please try again.`);
      }
      if (err && typeof err === "object" && "statusCode" in err) {
        throw err;
      }
      lastErrorText = err instanceof Error ? err.message : String(err);
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw Errors.badRequest(
    lastStatus === 503 || lastStatus === 429
      ? `Gemini model '${model}' is temporarily overloaded (${lastStatus}). Please try again in a few seconds.`
      : `Gemini API error (${lastStatus}): ${lastErrorText.slice(0, 300)}`
  );
}

async function callOpenAi(
  systemPrompt: string,
  messages: ChatMessage[],
  model: string,
  apiKey: string
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [{ role: "system", content: systemPrompt }, ...messages],
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw Errors.badRequest(`OpenAI API error (${res.status}): ${errText.slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content;
    if (!text) throw Errors.badRequest("OpenAI returned an empty response");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropic(
  systemPrompt: string,
  messages: ChatMessage[],
  model: string,
  apiKey: string
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0.2,
        system: systemPrompt,
        messages,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw Errors.badRequest(`Anthropic API error (${res.status}): ${errText.slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ text?: string }>;
    };
    const text = data.content?.[0]?.text;
    if (!text) throw Errors.badRequest("Anthropic returned an empty response");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export async function generateAiCopilotReply(
  ctx: TenantAiContext,
  messages: ChatMessage[]
): Promise<AiCopilotResponse> {
  const env = getEnv();
  const systemPrompt = buildSystemPrompt(ctx);

  let rawText: string;
  if (env.LLM_PROVIDER === "gemini") {
    if (!env.GOOGLE_GENERATIVE_AI_API_KEY) {
      throw Errors.badRequest("GOOGLE_GENERATIVE_AI_API_KEY is not configured in .env");
    }
    rawText = await callGemini(systemPrompt, messages, env.LLM_MODEL, env.GOOGLE_GENERATIVE_AI_API_KEY);
  } else if (env.LLM_PROVIDER === "openai") {
    if (!env.OPENAI_API_KEY) {
      throw Errors.badRequest("OPENAI_API_KEY is not configured in .env");
    }
    rawText = await callOpenAi(systemPrompt, messages, env.LLM_MODEL, env.OPENAI_API_KEY);
  } else {
    if (!env.ANTHROPIC_API_KEY) {
      throw Errors.badRequest("ANTHROPIC_API_KEY is not configured in .env");
    }
    rawText = await callAnthropic(systemPrompt, messages, env.LLM_MODEL, env.ANTHROPIC_API_KEY);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(extractJsonObject(rawText));
  } catch {
    throw Errors.validation("AI returned invalid JSON; please try rephrasing your request");
  }

  return AiCopilotResponseSchema.parse(parsedJson);
}
