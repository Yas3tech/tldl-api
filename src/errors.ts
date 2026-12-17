import type { ContentfulStatusCode } from "hono/utils/http-status";

export type ErrorDetail = { field: string; message: string };

export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly details?: ErrorDetail[];
  readonly headers?: Record<string, string>;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    options: { details?: ErrorDetail[]; headers?: Record<string, string> } = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.headers = options.headers;
  }
}

function secondsUntilUtcMidnight(): number {
  const now = new Date();
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(60, Math.ceil((midnight - now.getTime()) / 1000));
}

export function fromAiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/4006|daily free allocation|neurons/i.test(message)) {
    return new ApiError(503, "daily_quota_reached", "The free daily AI quota is used up. Try again after 00:00 UTC.", {
      headers: { "Retry-After": String(secondsUntilUtcMidnight()) },
    });
  }
  console.error(JSON.stringify({ level: "error", source: "workers-ai", message: message.slice(0, 300) }));
  return new ApiError(502, "ai_unavailable", "The AI model did not answer correctly. Please try again in a moment.");
}
