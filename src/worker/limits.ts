import { sha256Hex } from "./crypto";
import { ApiError } from "./errors";

const MINUTE = 60;
const DAY = 86400;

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
export async function ipHash(ip: string, salt: string): Promise<string> {
  return (await sha256Hex(`${salt}:${ip}`)).slice(0, 32);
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
  const windowStart = now - (now % MINUTE);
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
      windowStart + MINUTE - now,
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

interface WindowSlot {
  key: string;
  windowStart: number;
}

/** Reserves one question from the per-IP daily limit (UTC day). */
async function reserveIpDaily(db: D1Database, hash: string, limit: number): Promise<WindowSlot> {
  const now = nowSeconds();
  const slot = { key: `ipday:${hash}`, windowStart: now - (now % DAY) };
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT (key, window_start) DO UPDATE SET count = count + 1 WHERE count < ?
       RETURNING count`,
    )
    .bind(slot.key, slot.windowStart, limit)
    .first<{ count: number }>();
  if (!row || row.count > limit) {
    throw new ApiError(
      429,
      "ip_daily_limit_exceeded",
      `This IP address has reached its daily limit of ${limit} questions. It resets at 00:00 UTC.`,
      secondsUntilUtcMidnight(),
    );
  }
  return slot;
}

async function releaseIpDaily(db: D1Database, slot: WindowSlot): Promise<void> {
  await db
    .prepare("UPDATE rate_limits SET count = count - 1 WHERE key = ? AND window_start = ? AND count > 0")
    .bind(slot.key, slot.windowStart)
    .run();
}

/** Counts one request against the access code's total quota. */
async function reserveCodeQuota(db: D1Database, accessCodeId: string): Promise<void> {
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

async function releaseCodeQuota(db: D1Database, accessCodeId: string): Promise<void> {
  await db
    .prepare("UPDATE access_codes SET used_requests = used_requests - 1 WHERE id = ? AND used_requests > 0")
    .bind(accessCodeId)
    .run();
}

/** Reserves one request from the global daily budget (resets at 00:00 UTC). */
async function reserveDailyBudget(db: D1Database, limit: number): Promise<string> {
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

/**
 * Reserves one question against the per-IP daily limit, the access code quota and the
 * global daily budget, in that order. A request rejected by one of them gives back what
 * it already reserved, so 429s never use up the shared daily budget.
 * Returns the UTC day the budget was charged to.
 */
export async function reserveQuestion(
  db: D1Database,
  opts: { ipHash: string; ipDailyLimit: number; accessCodeId: string; dailyBudget: number },
): Promise<string> {
  const ipSlot = await reserveIpDaily(db, opts.ipHash, opts.ipDailyLimit);
  try {
    await reserveCodeQuota(db, opts.accessCodeId);
  } catch (error) {
    await releaseIpDaily(db, ipSlot);
    throw error;
  }
  try {
    return await reserveDailyBudget(db, opts.dailyBudget);
  } catch (error) {
    await Promise.all([releaseIpDaily(db, ipSlot), releaseCodeQuota(db, opts.accessCodeId)]);
    throw error;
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

/** Opportunistic cleanup of old rate limit windows (minute windows after 1 hour, daily ones after 2 days). */
export async function pruneRateLimits(db: D1Database): Promise<void> {
  const now = nowSeconds();
  await db.batch([
    db.prepare("DELETE FROM rate_limits WHERE key NOT LIKE 'ipday:%' AND window_start < ?").bind(now - 3600),
    db.prepare("DELETE FROM rate_limits WHERE key LIKE 'ipday:%' AND window_start < ?").bind(now - 2 * DAY),
  ]);
}
