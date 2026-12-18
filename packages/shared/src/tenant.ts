import { z } from "zod";

export const UserRoleSchema = z.enum(["admin", "member"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const TenantStatusSchema = z.enum(["active", "suspended"]);
export type TenantStatus = z.infer<typeof TenantStatusSchema>;

export const TenantSettingsSchema = z.object({
  timezone: z.string().min(1).max(64).default("UTC"),
  webhookSigningSecret: z.string().min(16).max(256),
  rateLimitCeiling: z.number().int().min(1).max(10000).default(60),
});
export type TenantSettings = z.infer<typeof TenantSettingsSchema>;

export const CreateTenantInputSchema = z.object({
  name: z.string().min(2).max(120),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, "Slug must contain only lowercase letters, numbers, and hyphens"),
  timezone: z.string().min(1).max(64).default("UTC"),
  rateLimitCeiling: z.number().int().min(1).max(10000).default(60),
  adminEmail: z.string().email(),
  adminName: z.string().min(2).max(120),
  adminPassword: z.string().min(8).max(128),
});
export type CreateTenantInput = z.infer<typeof CreateTenantInputSchema>;

export const UpdateTenantSettingsInputSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  timezone: z.string().min(1).max(64).optional(),
  rateLimitCeiling: z.number().int().min(1).max(10000).optional(),
  rotateWebhookSecret: z.boolean().optional(),
});
export type UpdateTenantSettingsInput = z.infer<typeof UpdateTenantSettingsInputSchema>;

export const LoginInputSchema = z.object({
  tenantSlug: z.string().max(64).optional().default(""),
  email: z.string().email(),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof LoginInputSchema>;

export const CreateUserInputSchema = z.object({
  email: z.string().email(),
  name: z.string().min(2).max(120),
  password: z.string().min(8).max(128),
  role: UserRoleSchema.default("member"),
});
export type CreateUserInput = z.infer<typeof CreateUserInputSchema>;

export const AuthTokenPayloadSchema = z.object({
  sub: z.string().uuid(),
  tenantId: z.string().uuid(),
  tenantSlug: z.string(),
  email: z.string().email(),
  name: z.string(),
  role: UserRoleSchema,
});
export type AuthTokenPayload = z.infer<typeof AuthTokenPayloadSchema>;
