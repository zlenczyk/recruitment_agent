// Kept free of Workers runtime types so it can be unit-tested in Node.
const EFFORTS = ["none", "low", "medium", "high"] as const;
type ReasoningEffort = (typeof EFFORTS)[number];

export interface Config {
  model: string;
  maxOutputTokens: number;
  reasoningEffort: ReasoningEffort;
  dailyRequestLimit: number;
  rateLimitPerIp: number;
  rateLimitPerIpDaily: number;
  rateLimitPerCode: number;
  ipHashSalt: string;
}

export class ConfigError extends Error {}

function positiveInt(name: string, value: unknown): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < 1) throw new ConfigError(`${name} must be a positive integer.`);
  return n;
}

/**
 * Reads and validates the Worker configuration. Fails closed: a missing or invalid
 * value throws, so limits can never be silently disabled by a bad variable.
 */
export function readConfig(vars: Record<string, unknown>): Config {
  const model = vars.MODEL;
  if (typeof model !== "string" || !model.startsWith("@cf/")) throw new ConfigError("MODEL is invalid.");
  const effort = EFFORTS.find((e) => e === vars.REASONING_EFFORT);
  if (!effort) throw new ConfigError("REASONING_EFFORT is invalid.");
  const salt = vars.IP_HASH_SALT;
  if (typeof salt !== "string" || salt.length < 16) throw new ConfigError("IP_HASH_SALT is missing or too short.");
  return {
    model,
    maxOutputTokens: positiveInt("MAX_OUTPUT_TOKENS", vars.MAX_OUTPUT_TOKENS),
    reasoningEffort: effort,
    dailyRequestLimit: positiveInt("DAILY_REQUEST_LIMIT", vars.DAILY_REQUEST_LIMIT),
    rateLimitPerIp: positiveInt("RATE_LIMIT_PER_IP", vars.RATE_LIMIT_PER_IP),
    rateLimitPerIpDaily: positiveInt("RATE_LIMIT_PER_IP_DAILY", vars.RATE_LIMIT_PER_IP_DAILY),
    rateLimitPerCode: positiveInt("RATE_LIMIT_PER_CODE", vars.RATE_LIMIT_PER_CODE),
    ipHashSalt: salt,
  };
}
