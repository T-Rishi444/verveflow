export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const Errors = {
  badRequest: (message: string, details?: unknown) =>
    new AppError(400, "BAD_REQUEST", message, details),
  unauthorized: (message = "Authentication required") =>
    new AppError(401, "UNAUTHORIZED", message),
  forbidden: (message = "Forbidden") =>
    new AppError(403, "FORBIDDEN", message),
  notFound: (message = "Resource not found") =>
    new AppError(404, "NOT_FOUND", message),
  conflict: (message: string, details?: unknown) =>
    new AppError(409, "CONFLICT", message, details),
  tooManyRequests: (message = "Rate limit exceeded", retryAfterSeconds?: number) =>
    new AppError(429, "RATE_LIMIT_EXCEEDED", message, { retryAfterSeconds }),
  validation: (message: string, details?: unknown) =>
    new AppError(422, "VALIDATION_ERROR", message, details),
};
