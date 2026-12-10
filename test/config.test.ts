import { describe, expect, it } from "vitest";
import { ConfigError, readConfig } from "../src/worker/config";

const valid = {
  MODEL: "@cf/google/gemma-4-26b-a4b-it",
  MAX_OUTPUT_TOKENS: "800",
  REASONING_EFFORT: "none",
  DAILY_REQUEST_LIMIT: "170",
  RATE_LIMIT_PER_IP: "30",
  RATE_LIMIT_PER_IP_DAILY: "40",
  RATE_LIMIT_PER_CODE: "60",
  IP_HASH_SALT: "0123456789abcdef0123456789abcdef",
};

const read = (overrides: Record<string, unknown>) => readConfig({ ...valid, ...overrides });

describe("readConfig", () => {
  it("parses a valid configuration", () => {
    expect(read({})).toMatchObject({ dailyRequestLimit: 170, rateLimitPerIpDaily: 40, reasoningEffort: "none" });
  });

  it("fails closed on missing or invalid limits", () => {
    for (const bad of [undefined, "", "abc", "0", "-5", "1.5", "10 "]) {
      expect(() => read({ RATE_LIMIT_PER_IP: bad })).toThrow(ConfigError);
    }
    expect(() => read({ DAILY_REQUEST_LIMIT: undefined })).toThrow(ConfigError);
  });

  it("fails closed on an invalid model, reasoning effort or salt", () => {
    expect(() => read({ MODEL: "gpt-4" })).toThrow(ConfigError);
    expect(() => read({ REASONING_EFFORT: "max" })).toThrow(ConfigError);
    expect(() => read({ IP_HASH_SALT: undefined })).toThrow(ConfigError);
    expect(() => read({ IP_HASH_SALT: "short" })).toThrow(ConfigError);
  });
});
