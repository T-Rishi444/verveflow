import { describe, expect, it } from "vitest";
import { validateWorkflowGraph, type WorkflowGraph } from "./workflow.js";

const validGraph: WorkflowGraph = {
  nodes: [
    { id: "t1", type: "trigger", label: "API Trigger", position: { x: 0, y: 0 }, config: {} },
    {
      id: "c1",
      type: "condition",
      label: "High Value?",
      position: { x: 0, y: 100 },
      config: {
        combinator: "AND",
        rules: [{ left: "{{trigger.payload.amount}}", operator: ">=", right: 1000 }],
      },
    },
    {
      id: "w1",
      type: "webhook",
      label: "Notify Slack",
      position: { x: -120, y: 220 },
      config: {
        method: "POST",
        url: "https://example.com/hook",
        headers: {},
        body: { user: "{{trigger.payload.email}}" },
        retryAttempts: 2,
        retryBackoffMs: 500,
        timeoutMs: 5000,
        onFailure: "halt",
      },
    },
    {
      id: "w2",
      type: "webhook",
      label: "Log Standard",
      position: { x: 120, y: 220 },
      config: {
        method: "POST",
        url: "https://example.com/log",
        headers: {},
        retryAttempts: 1,
        retryBackoffMs: 500,
        timeoutMs: 5000,
        onFailure: "halt",
      },
    },
  ],
  edges: [
    { id: "e1", source: "t1", target: "c1", branch: "default" },
    { id: "e2", source: "c1", target: "w1", branch: "true" },
    { id: "e3", source: "c1", target: "w2", branch: "false" },
  ],
};

describe("validateWorkflowGraph", () => {
  it("accepts a valid DAG with connected condition branches", () => {
    const res = validateWorkflowGraph(validGraph);
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it("rejects graphs with missing condition false branch", () => {
    const res = validateWorkflowGraph({
      nodes: validGraph.nodes.slice(0, 3),
      edges: validGraph.edges.slice(0, 2),
    });
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "CONDITION_MISSING_FALSE_BRANCH")).toBe(true);
  });

  it("rejects graphs with zero or multiple triggers", () => {
    const res = validateWorkflowGraph({
      nodes: validGraph.nodes.slice(1),
      edges: validGraph.edges.slice(1),
    });
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "INVALID_TRIGGER_COUNT")).toBe(true);
  });

  it("rejects cycles", () => {
    const cyclic: WorkflowGraph = {
      nodes: [
        { id: "t1", type: "trigger", label: "Trigger", position: { x: 0, y: 0 }, config: {} },
        {
          id: "w1",
          type: "webhook",
          label: "Step 1",
          position: { x: 0, y: 100 },
          config: { method: "POST", url: "https://example.com/1", headers: {}, retryAttempts: 0, retryBackoffMs: 100, timeoutMs: 1000, onFailure: "halt" },
        },
        {
          id: "w2",
          type: "webhook",
          label: "Step 2",
          position: { x: 0, y: 200 },
          config: { method: "POST", url: "https://example.com/2", headers: {}, retryAttempts: 0, retryBackoffMs: 100, timeoutMs: 1000, onFailure: "halt" },
        },
      ],
      edges: [
        { id: "e1", source: "t1", target: "w1", branch: "default" },
        { id: "e2", source: "w1", target: "w2", branch: "default" },
        { id: "e3", source: "w2", target: "w1", branch: "default" },
      ],
    };
    const res = validateWorkflowGraph(cyclic);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "CYCLE_DETECTED")).toBe(true);
  });

  it("rejects unreachable nodes", () => {
    const res = validateWorkflowGraph({
      nodes: [
        ...validGraph.nodes,
        {
          id: "orphan",
          type: "webhook",
          label: "Orphan",
          position: { x: 400, y: 0 },
          config: { method: "GET", url: "https://example.com/orphan", headers: {}, retryAttempts: 0, retryBackoffMs: 100, timeoutMs: 1000, onFailure: "halt" },
        },
      ],
      edges: validGraph.edges,
    });
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "UNREACHABLE_NODE")).toBe(true);
  });

  it("rejects non-upstream template variable references", () => {
    const badRef: WorkflowGraph = {
      ...validGraph,
      nodes: validGraph.nodes.map((n) =>
        n.id === "w1" && n.type === "webhook"
          ? {
              ...n,
              config: {
                ...n.config,
                body: { leak: "{{nodes.w2.output.status}}" },
              },
            }
          : n
      ),
    };
    const res = validateWorkflowGraph(badRef);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.code === "NON_UPSTREAM_TEMPLATE_REF")).toBe(true);
  });
});
