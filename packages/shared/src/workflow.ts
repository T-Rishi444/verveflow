import { z } from "zod";
import { ConditionConfigSchema } from "./condition.js";

export const NodeTypeSchema = z.enum(["trigger", "condition", "webhook", "task"]);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const HttpMethodSchema = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]);
export type HttpMethod = z.infer<typeof HttpMethodSchema>;

export const WebhookFailureStrategySchema = z.enum(["halt", "branch"]);
export type WebhookFailureStrategy = z.infer<typeof WebhookFailureStrategySchema>;

export const TriggerNodeConfigSchema = z.object({
  description: z.string().max(500).optional(),
  samplePayload: z.record(z.unknown()).optional(),
});

export const WebhookNodeConfigSchema = z.object({
  method: HttpMethodSchema,
  url: z.string().min(1, "Webhook URL is required"),
  headers: z.record(z.string()).default({}),
  body: z.unknown().optional(),
  retryAttempts: z.number().int().min(0).max(5).default(2),
  retryBackoffMs: z.number().int().min(100).max(30000).default(1000),
  timeoutMs: z.number().int().min(500).max(60000).default(10000),
  onFailure: WebhookFailureStrategySchema.default("halt"),
});

export const TaskNodeConfigSchema = z.object({
  taskTypeId: z.string().uuid("taskTypeId must be a valid UUID"),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  assigneeMode: z.enum(["static", "template"]).default("static"),
  assigneeId: z.string().uuid().optional(),
  assigneeTemplate: z.string().min(1).optional(),
  dueInHours: z.number().int().min(1).max(8760).optional(),
}).superRefine((val, ctx) => {
  if (val.assigneeMode === "static" && !val.assigneeId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "assigneeId is required when assigneeMode is 'static'",
      path: ["assigneeId"],
    });
  }
  if (val.assigneeMode === "template" && !val.assigneeTemplate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "assigneeTemplate is required when assigneeMode is 'template'",
      path: ["assigneeTemplate"],
    });
  }
});

export const PositionSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export const TriggerNodeSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal("trigger"),
  label: z.string().min(1).max(120),
  position: PositionSchema.default({ x: 0, y: 0 }),
  config: TriggerNodeConfigSchema.default({}),
});

export const ConditionNodeSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal("condition"),
  label: z.string().min(1).max(120),
  position: PositionSchema.default({ x: 0, y: 0 }),
  config: ConditionConfigSchema,
});

export const WebhookNodeSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal("webhook"),
  label: z.string().min(1).max(120),
  position: PositionSchema.default({ x: 0, y: 0 }),
  config: WebhookNodeConfigSchema,
});

export const TaskNodeSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.literal("task"),
  label: z.string().min(1).max(120),
  position: PositionSchema.default({ x: 0, y: 0 }),
  config: TaskNodeConfigSchema,
});

export const WorkflowNodeSchema = z.discriminatedUnion("type", [
  TriggerNodeSchema,
  ConditionNodeSchema,
  WebhookNodeSchema,
  TaskNodeSchema,
]);
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;

export const EdgeBranchSchema = z.enum(["default", "true", "false", "success", "failure"]);
export type EdgeBranch = z.infer<typeof EdgeBranchSchema>;

export const WorkflowEdgeSchema = z.object({
  id: z.string().min(1).max(100),
  source: z.string().min(1).max(100),
  target: z.string().min(1).max(100),
  branch: EdgeBranchSchema.default("default"),
  label: z.string().max(100).optional(),
});
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;

export const WorkflowGraphSchema = z.object({
  nodes: z.array(WorkflowNodeSchema).min(1),
  edges: z.array(WorkflowEdgeSchema).default([]),
});
export type WorkflowGraph = z.infer<typeof WorkflowGraphSchema>;

export const WorkflowStatusSchema = z.enum(["active", "archived"]);
export type WorkflowStatus = z.infer<typeof WorkflowStatusSchema>;

export const RunStatusSchema = z.enum(["pending", "running", "paused", "completed", "failed"]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const NodeRunStatusSchema = z.enum(["pending", "running", "paused", "completed", "failed", "skipped"]);
export type NodeRunStatus = z.infer<typeof NodeRunStatusSchema>;

export interface GraphValidationError {
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface GraphValidationResult {
  valid: boolean;
  errors: GraphValidationError[];
}

const TEMPLATE_REGEX = /\{\{\s*([^}]+?)\s*\}\}/g;

function extractTemplateNodeRefs(value: unknown): string[] {
  const refs: string[] = [];
  if (typeof value === "string") {
    for (const match of value.matchAll(TEMPLATE_REGEX)) {
      const expr = match[1]?.trim();
      if (expr && expr.startsWith("nodes.")) {
        const parts = expr.split(".");
        if (parts[1]) refs.push(parts[1]);
      }
    }
  } else if (Array.isArray(value)) {
    for (const item of value) {
      refs.push(...extractTemplateNodeRefs(item));
    }
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) {
      refs.push(...extractTemplateNodeRefs(v));
    }
  }
  return refs;
}

/**
 * Semantic validator shared by manual workflow publishing AND AI-generated workflows.
 * Enforces structural integrity, DAG acyclicity, branch completeness, reachability,
 * and upstream template variable safety.
 */
export function validateWorkflowGraph(graph: WorkflowGraph): GraphValidationResult {
  const errors: GraphValidationError[] = [];

  const parsed = WorkflowGraphSchema.safeParse(graph);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push({
        code: "SCHEMA_INVALID",
        message: `${issue.path.join(".") || "graph"}: ${issue.message}`,
      });
    }
    return { valid: false, errors };
  }

  const { nodes, edges } = parsed.data;
  const nodeMap = new Map<string, WorkflowNode>();
  const edgeIds = new Set<string>();

  for (const node of nodes) {
    if (nodeMap.has(node.id)) {
      errors.push({
        code: "DUPLICATE_NODE_ID",
        message: `Duplicate node id '${node.id}'`,
        nodeId: node.id,
      });
    }
    nodeMap.set(node.id, node);
  }

  const triggers = nodes.filter((n) => n.type === "trigger");
  if (triggers.length !== 1) {
    errors.push({
      code: "INVALID_TRIGGER_COUNT",
      message: `Workflow must have exactly one trigger node (found ${triggers.length})`,
    });
  }
  const triggerNode = triggers[0];

  const outgoing = new Map<string, WorkflowEdge[]>();
  const incoming = new Map<string, WorkflowEdge[]>();
  for (const node of nodes) {
    outgoing.set(node.id, []);
    incoming.set(node.id, []);
  }

  for (const edge of edges) {
    if (edgeIds.has(edge.id)) {
      errors.push({
        code: "DUPLICATE_EDGE_ID",
        message: `Duplicate edge id '${edge.id}'`,
        edgeId: edge.id,
      });
    }
    edgeIds.add(edge.id);

    if (!nodeMap.has(edge.source)) {
      errors.push({
        code: "EDGE_MISSING_SOURCE",
        message: `Edge '${edge.id}' references missing source node '${edge.source}'`,
        edgeId: edge.id,
      });
      continue;
    }
    if (!nodeMap.has(edge.target)) {
      errors.push({
        code: "EDGE_MISSING_TARGET",
        message: `Edge '${edge.id}' references missing target node '${edge.target}'`,
        edgeId: edge.id,
      });
      continue;
    }
    if (edge.source === edge.target) {
      errors.push({
        code: "SELF_LOOP",
        message: `Node '${edge.source}' cannot connect to itself`,
        nodeId: edge.source,
        edgeId: edge.id,
      });
    }

    outgoing.get(edge.source)?.push(edge);
    incoming.get(edge.target)?.push(edge);

    if (triggerNode && edge.target === triggerNode.id) {
      errors.push({
        code: "TRIGGER_HAS_INCOMING_EDGE",
        message: `Trigger node '${triggerNode.id}' cannot have incoming edges`,
        nodeId: triggerNode.id,
        edgeId: edge.id,
      });
    }
  }

  // Branch rules per node type
  for (const node of nodes) {
    const out = outgoing.get(node.id) ?? [];
    if (node.type === "condition") {
      const hasTrue = out.some((e) => e.branch === "true");
      const hasFalse = out.some((e) => e.branch === "false");
      if (!hasTrue) {
        errors.push({
          code: "CONDITION_MISSING_TRUE_BRANCH",
          message: `Condition node '${node.label}' (${node.id}) must have a 'true' branch connected`,
          nodeId: node.id,
        });
      }
      if (!hasFalse) {
        errors.push({
          code: "CONDITION_MISSING_FALSE_BRANCH",
          message: `Condition node '${node.label}' (${node.id}) must have a 'false' branch connected`,
          nodeId: node.id,
        });
      }
    }
    if (node.type === "webhook" && node.config.onFailure === "branch") {
      const hasFailure = out.some((e) => e.branch === "failure");
      if (!hasFailure) {
        errors.push({
          code: "WEBHOOK_MISSING_FAILURE_BRANCH",
          message: `Webhook node '${node.label}' (${node.id}) uses onFailure='branch' and must connect a 'failure' edge`,
          nodeId: node.id,
        });
      }
    }
    const seenBranches = new Set<string>();
    for (const e of out) {
      if (seenBranches.has(e.branch)) {
        errors.push({
          code: "DUPLICATE_BRANCH_EDGE",
          message: `Node '${node.id}' has multiple outgoing edges for branch '${e.branch}'`,
          nodeId: node.id,
          edgeId: e.id,
        });
      }
      seenBranches.add(e.branch);
    }
  }

  // Reachability from trigger
  if (triggerNode) {
    const reachable = new Set<string>();
    const queue: string[] = [triggerNode.id];
    reachable.add(triggerNode.id);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const edge of outgoing.get(curr) ?? []) {
        if (!reachable.has(edge.target)) {
          reachable.add(edge.target);
          queue.push(edge.target);
        }
      }
    }

    for (const node of nodes) {
      if (!reachable.has(node.id)) {
        errors.push({
          code: "UNREACHABLE_NODE",
          message: `Node '${node.label}' (${node.id}) is not reachable from the trigger`,
          nodeId: node.id,
        });
      }
    }
  }

  // Cycle detection (3-color DFS)
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=visited
  const hasCycleFrom = (nodeId: string): boolean => {
    color.set(nodeId, 1);
    for (const edge of outgoing.get(nodeId) ?? []) {
      const c = color.get(edge.target) ?? 0;
      if (c === 1) return true;
      if (c === 0 && hasCycleFrom(edge.target)) return true;
    }
    color.set(nodeId, 2);
    return false;
  };
  for (const node of nodes) {
    if ((color.get(node.id) ?? 0) === 0 && hasCycleFrom(node.id)) {
      errors.push({
        code: "CYCLE_DETECTED",
        message: `Workflow graph contains a cycle involving node '${node.id}'. Workflows must be acyclic (DAG).`,
        nodeId: node.id,
      });
      break;
    }
  }

  // Template variable upstream reference validation
  const getAncestors = (targetId: string): Set<string> => {
    const ancestors = new Set<string>();
    const stack = (incoming.get(targetId) ?? []).map((e) => e.source);
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (!ancestors.has(curr)) {
        ancestors.add(curr);
        for (const e of incoming.get(curr) ?? []) {
          stack.push(e.source);
        }
      }
    }
    return ancestors;
  };

  for (const node of nodes) {
    const refs = extractTemplateNodeRefs(node.config);
    if (refs.length === 0) continue;
    const ancestors = getAncestors(node.id);
    for (const refNodeId of refs) {
      if (!nodeMap.has(refNodeId)) {
        errors.push({
          code: "INVALID_TEMPLATE_REF",
          message: `Node '${node.id}' references non-existent node '${refNodeId}' in template expression`,
          nodeId: node.id,
        });
      } else if (!ancestors.has(refNodeId)) {
        errors.push({
          code: "NON_UPSTREAM_TEMPLATE_REF",
          message: `Node '${node.id}' references node '${refNodeId}', which is not strictly upstream of it`,
          nodeId: node.id,
        });
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
