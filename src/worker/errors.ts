export type ErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "not_found"
  | "payload_too_large"
  | "rate_limited"
  | "ip_daily_limit_exceeded"
  | "code_quota_exceeded"
  | "upstream_error"
  | "daily_budget_exhausted"
  | "service_disabled"
  | "internal_error";

export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 413 | 429 | 500 | 502 | 503,
    readonly code: ErrorCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export function errorBody(code: ErrorCode, message: string) {
  return { error: { code, message } };
}

/** Structured metrics log line. Never include conversation content or access codes. */
export function logMetric(fields: Record<string, string | number | boolean | undefined>) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), ...fields }));
}
