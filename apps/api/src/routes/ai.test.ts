import { describe, expect, it } from "vitest";
import type { WorkflowGraph } from "@mint/shared";
import { validateTenantOwnershipOfGraph } from "./ai.js";
import type { TenantAiContext } from "../ai/llm-client.js";

const ctx: TenantAiContext = {
  tenantSlug: "acme",
  tenantName: "Acme Corp",
  taskTypes: [
    { id: "11111111-1111-1111-1111-111111111111", name: "Order Approval", description: null, fields: [] },
  ],
  users: [
    { id: "22222222-2222-2222-2222-222222222222", name: "Bob", email: "bob@acme.io", role: "member" },
  ],
};

describe("AI workflow tenant-ownership validation", () => {
  it("allows task nodes referencing the requesting tenant's task type and active user", () => {
    const graph: WorkflowGraph = {
      nodes: [
        { id: "t1", type: "trigger", label: "Trigger", position: { x: 0, y: 0 }, config: {} },
        {
          id: "task1",
          type: "task",
          label: "Review",
          position: { x: 0, y: 120 },
          config: {
            taskTypeId: "11111111-1111-1111-1111-111111111111",
            title: "Approve",
            assigneeMode: "static",
            assigneeId: "22222222-2222-2222-2222-222222222222",
          },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "task1", branch: "default" }],
    };
    expect(validateTenantOwnershipOfGraph(graph, ctx)).toEqual([]);
  });

  it("rejects task nodes referencing another tenant's taskTypeId or assigneeId", () => {
    const graph: WorkflowGraph = {
      nodes: [
        { id: "t1", type: "trigger", label: "Trigger", position: { x: 0, y: 0 }, config: {} },
        {
          id: "task1",
          type: "task",
          label: "Leaked Task",
          position: { x: 0, y: 120 },
          config: {
            taskTypeId: "99999999-9999-9999-9999-999999999999",
            title: "Approve",
            assigneeMode: "static",
            assigneeId: "88888888-8888-8888-8888-888888888888",
          },
        },
      ],
      edges: [{ id: "e1", source: "t1", target: "task1", branch: "default" }],
    };
    const errors = validateTenantOwnershipOfGraph(graph, ctx);
    expect(errors.map((e) => e.code)).toEqual([
      "INVALID_TENANT_TASK_TYPE",
      "INVALID_TENANT_ASSIGNEE",
    ]);
  });
});
