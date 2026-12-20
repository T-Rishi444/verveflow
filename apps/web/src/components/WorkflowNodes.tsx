import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Zap, GitFork, Globe, ClipboardCheck } from "lucide-react";
import type { WorkflowNode } from "@mint/shared";

interface CustomNodeData {
  workflowNode: WorkflowNode;
}

const METHOD_COLORS: Record<string, string> = {
  GET: "bg-emerald-50 text-emerald-700 border-emerald-200",
  POST: "bg-sky-50 text-sky-700 border-sky-200",
  PUT: "bg-amber-50 text-amber-700 border-amber-200",
  PATCH: "bg-violet-50 text-violet-700 border-violet-200",
  DELETE: "bg-rose-50 text-rose-700 border-rose-200",
};

export function TriggerFlowNode({ data, selected }: NodeProps) {
  const { workflowNode } = data as unknown as CustomNodeData;
  return (
    <div
      className={`min-w-[232px] rounded-xl bg-white border overflow-hidden transition-colors ${
        selected
          ? "border-slate-900 ring-2 ring-slate-900/10"
          : "border-slate-200 shadow-card hover:border-slate-300"
      }`}
    >
      <div className="px-3.5 py-3 flex items-center gap-3">
        <span className="h-8 w-8 rounded-lg bg-emerald-50 border border-emerald-200/70 text-emerald-700 flex items-center justify-center shrink-0">
          <Zap className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-emerald-600">
            API Trigger
          </p>
          <p className="text-[13px] font-semibold text-slate-900 truncate">{workflowNode.label}</p>
        </div>
      </div>
      <div className="px-4 py-1.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
        <span>Entry point</span>
        <span className="font-mono text-[9px] font-semibold text-emerald-700">JSON</span>
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        id="default"
        className="!bg-emerald-500 !w-3 !h-3 !border-2 !border-white !shadow-sm"
      />
    </div>
  );
}

export function ConditionFlowNode({ data, selected }: NodeProps) {
  const { workflowNode } = data as unknown as CustomNodeData;
  const rules = workflowNode.type === "condition" ? workflowNode.config.rules : [];
  const combinator = workflowNode.type === "condition" ? workflowNode.config.combinator : "AND";
  const firstRule = rules[0];

  return (
    <div
      className={`min-w-[248px] max-w-[280px] rounded-xl bg-white border overflow-hidden transition-colors ${
        selected
          ? "border-slate-900 ring-2 ring-slate-900/10"
          : "border-slate-200 shadow-card hover:border-slate-300"
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!bg-slate-400 !w-2.5 !h-2.5 !border-2 !border-white"
      />
      <div className="px-3.5 py-3 space-y-2.5">
        <div className="flex items-center gap-3">
          <span className="h-8 w-8 rounded-lg bg-amber-50 border border-amber-200/70 text-amber-700 flex items-center justify-center shrink-0">
            <GitFork className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-amber-600">
                Condition
              </p>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                {combinator}
              </span>
            </div>
            <p className="text-[13px] font-semibold text-slate-900 truncate">{workflowNode.label}</p>
          </div>
        </div>
        {firstRule && (
          <div className="text-[10px] font-mono bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-1.5 text-slate-600 truncate">
            {firstRule.left} <span className="font-bold text-amber-700">{firstRule.operator}</span>{" "}
            {firstRule.operator !== "is_empty" ? String(firstRule.right ?? "") : ""}
            {rules.length > 1 && <span className="text-slate-400"> +{rules.length - 1} more</span>}
          </div>
        )}
      </div>
      <div className="px-4 py-1.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between text-[10px] font-semibold">
        <span className="inline-flex items-center gap-1 text-emerald-700">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          true
        </span>
        <span className="inline-flex items-center gap-1 text-rose-700">
          false
          <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        id="true"
        style={{ left: "25%" }}
        className="!bg-emerald-500 !w-3 !h-3 !border-2 !border-white !shadow-sm"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="false"
        style={{ left: "75%" }}
        className="!bg-rose-500 !w-3 !h-3 !border-2 !border-white !shadow-sm"
      />
    </div>
  );
}

export function WebhookFlowNode({ data, selected }: NodeProps) {
  const { workflowNode } = data as unknown as CustomNodeData;
  const method = workflowNode.type === "webhook" ? workflowNode.config.method : "POST";
  const url = workflowNode.type === "webhook" ? workflowNode.config.url : "";
  const onFailure = workflowNode.type === "webhook" ? workflowNode.config.onFailure : "halt";

  return (
    <div
      className={`min-w-[248px] max-w-[280px] rounded-xl bg-white border overflow-hidden transition-colors ${
        selected
          ? "border-slate-900 ring-2 ring-slate-900/10"
          : "border-slate-200 shadow-card hover:border-slate-300"
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!bg-slate-400 !w-2.5 !h-2.5 !border-2 !border-white"
      />
      <div className="px-3.5 py-3 space-y-2.5">
        <div className="flex items-center gap-3">
          <span className="h-8 w-8 rounded-lg bg-sky-50 border border-sky-200/70 text-sky-700 flex items-center justify-center shrink-0">
            <Globe className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-sky-600">
                Webhook
              </p>
              <span
                className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                  METHOD_COLORS[method] ?? "bg-slate-100 text-slate-600 border-slate-200"
                }`}
              >
                {method}
              </span>
            </div>
            <p className="text-[13px] font-semibold text-slate-900 truncate">{workflowNode.label}</p>
          </div>
        </div>
        <div className="text-[10px] font-mono bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-1.5 text-slate-500 truncate">
          {url || "No URL configured"}
        </div>
      </div>
      <div className="px-4 py-1.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between text-[10px] font-semibold">
        <span className="inline-flex items-center gap-1 text-emerald-700">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          success
        </span>
        <span className={onFailure === "branch" ? "inline-flex items-center gap-1 text-rose-700" : "text-slate-400 font-medium"}>
          {onFailure === "branch" ? (
            <>
              failure
              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
            </>
          ) : (
            "halt on error"
          )}
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        id="success"
        style={{ left: onFailure === "branch" ? "25%" : "50%" }}
        className="!bg-emerald-500 !w-3 !h-3 !border-2 !border-white !shadow-sm"
      />
      {onFailure === "branch" && (
        <Handle
          type="source"
          position={Position.Bottom}
          id="failure"
          style={{ left: "75%" }}
          className="!bg-rose-500 !w-3 !h-3 !border-2 !border-white !shadow-sm"
        />
      )}
    </div>
  );
}

export function TaskFlowNode({ data, selected }: NodeProps) {
  const { workflowNode } = data as unknown as CustomNodeData;
  const title = workflowNode.type === "task" ? workflowNode.config.title : "";

  return (
    <div
      className={`min-w-[248px] max-w-[280px] rounded-xl bg-white border overflow-hidden transition-colors ${
        selected
          ? "border-slate-900 ring-2 ring-slate-900/10"
          : "border-slate-200 shadow-card hover:border-slate-300"
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!bg-slate-400 !w-2.5 !h-2.5 !border-2 !border-white"
      />
      <div className="px-3.5 py-3 space-y-2.5">
        <div className="flex items-center gap-3">
          <span className="h-8 w-8 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
            <ClipboardCheck className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <p className="text-[10px] font-bold uppercase tracking-[0.1em] text-violet-600">
                Task
              </p>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-700">
                PAUSES RUN
              </span>
            </div>
            <p className="text-[13px] font-semibold text-slate-900 truncate">{workflowNode.label}</p>
          </div>
        </div>
        {title && (
          <div className="text-[10px] bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-1.5 text-slate-600 truncate">
            {title}
          </div>
        )}
      </div>
      <div className="px-4 py-1.5 bg-slate-50/80 border-t border-slate-100 flex items-center justify-between text-[10px] font-semibold">
        <span className="inline-flex items-center gap-1 text-emerald-700">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          complete
        </span>
        <span className="inline-flex items-center gap-1 text-rose-700">
          rejected
          <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        id="success"
        style={{ left: "25%" }}
        className="!bg-emerald-500 !w-3 !h-3 !border-2 !border-white !shadow-sm"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="failure"
        style={{ left: "75%" }}
        className="!bg-rose-500 !w-3 !h-3 !border-2 !border-white !shadow-sm"
      />
    </div>
  );
}

export const workflowNodeTypes = {
  trigger: TriggerFlowNode,
  condition: ConditionFlowNode,
  webhook: WebhookFlowNode,
  task: TaskFlowNode,
};
