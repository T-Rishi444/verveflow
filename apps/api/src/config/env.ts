import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env if present (two/three levels up from apps/api/src/config)
loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });
loadDotenv();

const EnvSchema = z.object({
  DATABASE_ADMIN_URL: z.string().url().optional(),
  DATABASE_URL: z.string().url(),
  APP_DB_USER: z.string().min(1).default("mint_app"),
  APP_DB_PASSWORD: z.string().min(1).default("mint_app_local_dev"),

  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),

  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("8h"),
  PLATFORM_ADMIN_KEY: z.string().min(16, "PLATFORM_ADMIN_KEY must be at least 16 characters"),

  WORKER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(500),
  WORKER_LEASE_SECONDS: z.coerce.number().int().min(10).default(60),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  WEBHOOK_MAX_RESPONSE_BYTES: z.coerce.number().int().min(1024).default(1048576),
  WEBHOOK_ALLOW_PRIVATE_IPS: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  LLM_PROVIDER: z.enum(["openai", "gemini", "anthropic"]).default("gemini"),
  LLM_MODEL: z.string().default("gemini-2.5-flash"),
  OPENAI_API_KEY: z.string().optional(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}
