import { z } from "zod";

export const ConditionOperatorSchema = z.enum([
  "==",
  "!=",
  ">",
  ">=",
  "<",
  "<=",
  "contains",
  "starts_with",
  "is_empty",
]);
export type ConditionOperator = z.infer<typeof ConditionOperatorSchema>;

export const LogicalOperatorSchema = z.enum(["AND", "OR"]);
export type LogicalOperator = z.infer<typeof LogicalOperatorSchema>;

export const ConditionRuleSchema = z.object({
  left: z.string().min(1, "Left operand is required"),
  operator: ConditionOperatorSchema,
  right: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
});
export type ConditionRule = z.infer<typeof ConditionRuleSchema>;

export const ConditionConfigSchema = z.object({
  combinator: LogicalOperatorSchema.default("AND"),
  rules: z.array(ConditionRuleSchema).min(1, "At least one condition rule is required"),
});
export type ConditionConfig = z.infer<typeof ConditionConfigSchema>;
