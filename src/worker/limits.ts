import { sha256Hex } from "./crypto";
import { ApiError } from "./errors";

const WINDOW_SECONDS = 60;

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function secondsUntilUtcMidnight(date = new Date()): number {
  const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - date.getTime()) / 1000));
}

/** Salted hash so raw IP addresses are never stored. */
export async function ipKey(ip: string, salt: string): Promise<string> {
  return `ip:${(await sha256Hex(`${salt}:${ip}`)).slice(0, 32)}`;
}

/**
 * Fixed one-minute window counters for several keys at once.
 * Throws 429 if any key is over its limit.
 */
export async function enforceRateLimits(
  db: D1Database,
  checks: Array<{ key: string; limit: number }>,
): Promise<void> {
  const now = nowSeconds();
  const windowStart = now - (now % WINDOW_SECONDS);
  const statements = checks.map(({ key }) =>
    db
      .prepare(
        `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1
         RETURNING count`,
      )
      .bind(key, windowStart),
  );
  const results = await db.batch<{ count: number }>(statements);
  const exceeded = results.some((result, i) => (result.results[0]?.count ?? 0) > checks[i].limit);
  if (exceeded) {
    throw new ApiError(
      429,
      "rate_limited",
      "Too many requests. Please retry after the time given in the Retry-After header.",
      windowStart + WINDOW_SECONDS - now,
    );
  }
}

/** Kill switch: settings.agent_enabled = 'false' disables the chat without a redeploy. */
export async function enforceEnabled(db: D1Database): Promise<void> {
  const row = await db
    .prepare("SELECT value FROM settings WHERE key = 'agent_enabled'")
    .first<{ value: string }>();
  if (row?.value === "false") {
    throw new ApiError(503, "service_disabled", "The assistant is temporarily disabled.");
  }
}

/** Reserves one request from the global daily budget (resets at 00:00 UTC). */
export async function reserveDailyBudget(db: D1Database, limit: number): Promise<string> {
  const day = utcDay();
  const row = await db
    .prepare(
      `INSERT INTO daily_usage (day, requests) VALUES (?, 1)
       ON CONFLICT (day) DO UPDATE SET requests = requests + 1 WHERE requests < ?
       RETURNING requests`,
    )
    .bind(day, limit)
    .first<{ requests: number }>();
  if (!row || row.requests > limit) {
    throw new ApiError(
      503,
      "daily_budget_exhausted",
      "The daily usage budget is exhausted. It resets at 00:00 UTC.",
      secondsUntilUtcMidnight(),
    );
  }
  return day;
}

/** Counts one request against the access code's total quota. */
export async function reserveCodeQuota(db: D1Database, accessCodeId: string): Promise<void> {
  const row = await db
    .prepare(
      `UPDATE access_codes SET used_requests = used_requests + 1
       WHERE id = ? AND used_requests < max_requests
       RETURNING used_requests`,
    )
    .bind(accessCodeId)
    .first<{ used_requests: number }>();
  if (!row) {
    throw new ApiError(429, "code_quota_exceeded", "The request quota of this access code is used up.");
  }
}

export async function recordTokens(
  db: D1Database,
  day: string,
  usage: { inputTokens: number; outputTokens: number },
): Promise<void> {
  await db
    .prepare(
      "UPDATE daily_usage SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ? WHERE day = ?",
    )
    .bind(usage.inputTokens, usage.outputTokens, day)
    .run();
}

/** Opportunistic cleanup of old rate limit windows. */
export async function pruneRateLimits(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(nowSeconds() - 3600).run();
}
