import { z } from "zod";

export const TaskFieldTypeSchema = z.enum([
  "text",
  "number",
  "date",
  "single_select",
  "multi_select",
  "file_upload",
  "user_picker",
]);
export type TaskFieldType = z.infer<typeof TaskFieldTypeSchema>;

export const TaskFieldSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "Field key must be a valid identifier"),
  label: z.string().min(1).max(120),
  type: TaskFieldTypeSchema,
  required: z.boolean().default(false),
  defaultValue: z.unknown().optional(),
  options: z.array(z.string().min(1)).optional(),
});
export type TaskField = z.infer<typeof TaskFieldSchema>;

export const TaskTypeDefinitionSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  fields: z.array(TaskFieldSchema).min(1),
});
export type TaskTypeDefinition = z.infer<typeof TaskTypeDefinitionSchema>;

export const TaskStatusSchema = z.enum(["pending", "completed", "rejected"]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;
