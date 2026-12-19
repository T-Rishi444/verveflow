import Fastify from "fastify";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import { getEnv } from "./config/env.js";
import { closePools } from "./db/pool.js";
import { AppError } from "./lib/errors.js";
import { healthRoutes } from "./routes/health.js";
import { authRoutes } from "./routes/auth.js";
import { tenantRoutes } from "./routes/tenants.js";
import { userRoutes } from "./routes/users.js";
import { auditLogRoutes } from "./routes/audit-logs.js";
import { workflowRoutes } from "./routes/workflows.js";
import { triggerRoutes } from "./routes/triggers.js";
import { runRoutes } from "./routes/runs.js";
import { taskTypeRoutes } from "./routes/task-types.js";
import { taskRoutes } from "./routes/tasks.js";
import { notificationRoutes } from "./routes/notifications.js";
import { aiRoutes } from "./routes/ai.js";

export async function buildApp() {
  const env = getEnv();
  const app = Fastify({
    logger: { level: env.LOG_LEVEL },
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN === "*" ? true : env.CORS_ORIGIN.split(",").map((s) => s.trim()),
    credentials: true,
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      if (err.statusCode === 429 && err.details && typeof err.details === "object") {
        const retry = (err.details as { retryAfterSeconds?: number }).retryAfterSeconds;
        if (retry) reply.header("Retry-After", String(retry));
      }
      return reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
        },
      });
    }

    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid request payload",
          details: err.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    request.log.error(err);
    return reply.status(500).send({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred",
      },
    });
  });

  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(tenantRoutes);
  await app.register(userRoutes);
  await app.register(auditLogRoutes);
  await app.register(workflowRoutes);
  await app.register(triggerRoutes);
  await app.register(runRoutes);
  await app.register(taskTypeRoutes);
  await app.register(taskRoutes);
  await app.register(notificationRoutes);
  await app.register(aiRoutes);

  return app;
}

async function start() {
  const env = getEnv();
  const app = await buildApp();

  const shutdown = async () => {
    app.log.info("Shutting down API server...");
    await app.close();
    await closePools();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await app.listen({ port: env.PORT, host: env.HOST });
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
