import type { ConditionConfig, ConditionRule } from "@mint/shared";
import { resolveTemplateString, type ExecutionContext } from "./template.js";

export interface RuleEvaluationDetail {
  leftExpr: string;
  leftValue: unknown;
  operator: ConditionRule["operator"];
  rightValue: unknown;
  result: boolean;
}

export interface ConditionEvaluationResult {
  passed: boolean;
  combinator: ConditionConfig["combinator"];
  rules: RuleEvaluationDetail[];
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
}

function evaluateSingleRule(rule: ConditionRule, context: ExecutionContext): RuleEvaluationDetail {
  const leftValue = resolveTemplateString(rule.left, context);
  const rightValue =
    typeof rule.right === "string" ? resolveTemplateString(rule.right, context) : rule.right;

  let result = false;

  switch (rule.operator) {
    case "==": {
      if (leftValue === rightValue) {
        result = true;
      } else {
        const ln = toNumber(leftValue);
        const rn = toNumber(rightValue);
        if (ln !== null && rn !== null) {
          result = ln === rn;
        } else {
          result = String(leftValue ?? "") === String(rightValue ?? "");
        }
      }
      break;
    }
    case "!=": {
      if (leftValue === rightValue) {
        result = false;
      } else {
        const ln = toNumber(leftValue);
        const rn = toNumber(rightValue);
        if (ln !== null && rn !== null) {
          result = ln !== rn;
        } else {
          result = String(leftValue ?? "") !== String(rightValue ?? "");
        }
      }
      break;
    }
    case ">": {
      const ln = toNumber(leftValue);
      const rn = toNumber(rightValue);
      result = ln !== null && rn !== null && ln > rn;
      break;
    }
    case ">=": {
      const ln = toNumber(leftValue);
      const rn = toNumber(rightValue);
      result = ln !== null && rn !== null && ln >= rn;
      break;
    }
    case "<": {
      const ln = toNumber(leftValue);
      const rn = toNumber(rightValue);
      result = ln !== null && rn !== null && ln < rn;
      break;
    }
    case "<=": {
      const ln = toNumber(leftValue);
      const rn = toNumber(rightValue);
      result = ln !== null && rn !== null && ln <= rn;
      break;
    }
    case "contains": {
      if (typeof leftValue === "string") {
        result = leftValue.toLowerCase().includes(String(rightValue ?? "").toLowerCase());
      } else if (Array.isArray(leftValue)) {
        result = leftValue.some((item) => item === rightValue || String(item) === String(rightValue ?? ""));
      } else {
        result = false;
      }
      break;
    }
    case "starts_with": {
      if (typeof leftValue === "string") {
        result = leftValue.toLowerCase().startsWith(String(rightValue ?? "").toLowerCase());
      } else {
        result = false;
      }
      break;
    }
    case "is_empty": {
      result = isEmpty(leftValue);
      break;
    }
    default: {
      result = false;
    }
  }

  return {
    leftExpr: rule.left,
    leftValue,
    operator: rule.operator,
    rightValue,
    result,
  };
}

export function evaluateCondition(
  config: ConditionConfig,
  context: ExecutionContext
): ConditionEvaluationResult {
  const details = config.rules.map((rule) => evaluateSingleRule(rule, context));
  const passed =
    config.combinator === "OR"
      ? details.some((d) => d.result)
      : details.every((d) => d.result);

  return {
    passed,
    combinator: config.combinator,
    rules: details,
  };
}
