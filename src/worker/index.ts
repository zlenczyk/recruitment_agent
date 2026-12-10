import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { answer } from "../agent/agent";
import { CV_MARKDOWN, NOTES_MARKDOWN } from "../agent/knowledge";
import { LlmError, workersAiClient } from "../agent/llm";
import { ChatRequestSchema, ChatResponseSchema, ErrorBodySchema, LIMITS } from "../agent/schema";
import { requireAccessCode } from "./auth";
import { ConfigError, readConfig } from "./config";
import { DOCS_CSP, DOCS_HTML } from "./docs";
import { ApiError, errorBody, logMetric } from "./errors";
import { enforceEnabled, enforceRateLimits, ipHash, pruneRateLimits, recordTokens, reserveQuestion } from "./limits";
import type { AppEnv } from "./types";

const MAX_BODY_BYTES = 64 * 1024;

const app = new OpenAPIHono<AppEnv>({
  defaultHook: (result, c) => {
    if (!result.success) {
      const issue = result.error.issues[0];
      const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
      return c.json(errorBody("invalid_request", `${issue?.message ?? "Invalid request"}${where}`), 400);
    }
  },
});

app.use("*", secureHeaders());

// --- Errors -----------------------------------------------------------------

app.onError((err, c) => {
  if (err instanceof ApiError) {
    if (err.retryAfterSeconds !== undefined) c.header("Retry-After", String(err.retryAfterSeconds));
    logMetric({ event: "request_rejected", path: c.req.path, status: err.status, code: err.code });
    return c.json(errorBody(err.code, err.message), err.status);
  }
  if (err instanceof HTTPException && err.status === 400) {
    return c.json(errorBody("invalid_request", "The request body must be valid JSON."), 400);
  }
  logMetric({ event: err instanceof ConfigError ? "config_error" : "internal_error", path: c.req.path });
  return c.json(errorBody("internal_error", "Something went wrong."), 500);
});

app.notFound((c) => c.json(errorBody("not_found", "Not found."), 404));

// --- Shared response definitions ------------------------------------------------

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: ErrorBodySchema } },
});

app.openAPIRegistry.registerComponent("securitySchemes", "AccessCode", {
  type: "http",
  scheme: "bearer",
  description: "Access code provided to recruiters, sent as `Authorization: Bearer <code>`.",
});

// --- Routes -----------------------------------------------------------------

const healthRoute = createRoute({
  method: "get",
  path: "/api/v1/health",
  summary: "Health check (no authentication, no LLM call)",
  responses: {
    200: {
      description: "Service is up",
      content: { "application/json": { schema: z.object({ ok: z.boolean() }) } },
    },
  },
});

app.openapi(healthRoute, (c) => c.json({ ok: true }, 200));

const cvRoute = createRoute({
  method: "get",
  path: "/api/v1/cv",
  summary: "Zuzanna's CV as Markdown",
  security: [{ AccessCode: [] }],
  middleware: [requireAccessCode] as const,
  responses: {
    200: { description: "CV in Markdown", content: { "text/markdown": { schema: z.string() } } },
    401: errorResponse("Missing, invalid, expired or revoked access code"),
  },
});

app.openapi(cvRoute, (c) => c.body(CV_MARKDOWN, 200, { "Content-Type": "text/markdown; charset=utf-8" }));

const notesRoute = createRoute({
  method: "get",
  path: "/api/v1/notes",
  summary: "Zuzanna's additional notes (beyond the CV) as Markdown",
  security: [{ AccessCode: [] }],
  middleware: [requireAccessCode] as const,
  responses: {
    200: { description: "Additional notes in Markdown", content: { "text/markdown": { schema: z.string() } } },
    401: errorResponse("Missing, invalid, expired or revoked access code"),
  },
});

app.openapi(notesRoute, (c) => c.body(NOTES_MARKDOWN, 200, { "Content-Type": "text/markdown; charset=utf-8" }));

const chatRoute = createRoute({
  method: "post",
  path: "/api/v1/chat",
  summary: "Ask Zuzanna's recruitment assistant a question",
  description:
    "Stateless: send the whole conversation in `messages` (oldest first, the last message from `user`). " +
    "The assistant answers only from Zuzanna's CV and notes and says when it does not know something. " +
    `Limits: at most ${LIMITS.maxMessages} messages, user messages up to ${LIMITS.maxUserChars} characters, ` +
    `assistant messages up to ${LIMITS.maxAssistantChars} characters (replies never exceed this, so they can be sent back as is), ` +
    `request body up to ${MAX_BODY_BYTES / 1024} KB.`,
  security: [{ AccessCode: [] }],
  middleware: [
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new ApiError(413, "payload_too_large", `The request body can have at most ${MAX_BODY_BYTES} bytes.`);
      },
    }),
    requireAccessCode,
    // Per-minute rate limits run before validation, so even malformed requests are counted.
    async (c, next) => {
      const config = readConfig(c.env as unknown as Record<string, unknown>);
      const hash = await ipHash(c.req.header("CF-Connecting-IP") ?? "unknown", config.ipHashSalt);
      c.set("config", config);
      c.set("ipHash", hash);
      await enforceRateLimits(c.env.DB, [
        { key: `ip:${hash}`, limit: config.rateLimitPerIp },
        { key: `code:${c.get("accessCodeId")}`, limit: config.rateLimitPerCode },
      ]);
      if (Math.random() < 0.05) c.executionCtx.waitUntil(pruneRateLimits(c.env.DB));
      await next();
    },
  ] as const,
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: ChatRequestSchema,
          example: { messages: [{ role: "user", content: "What is Zuzanna's experience with Cloudflare?" }] },
        },
      },
    },
  },
  responses: {
    200: { description: "The assistant's answer", content: { "application/json": { schema: ChatResponseSchema } } },
    400: errorResponse("Invalid request body"),
    401: errorResponse("Missing, invalid, expired or revoked access code"),
    413: errorResponse("Request body too large"),
    429: errorResponse("Per-minute rate limit, per-IP daily limit or access code quota exceeded (see Retry-After)"),
    502: errorResponse("The language model failed"),
    503: errorResponse("Daily budget exhausted or service disabled (see Retry-After)"),
  },
});

app.openapi(chatRoute, async (c) => {
  const { messages } = c.req.valid("json");
  const db = c.env.DB;
  const config = c.get("config");

  await enforceEnabled(db);
  const day = await reserveQuestion(db, {
    ipHash: c.get("ipHash"),
    ipDailyLimit: config.rateLimitPerIpDaily,
    accessCodeId: c.get("accessCodeId"),
    dailyBudget: config.dailyRequestLimit,
  });

  const llm = workersAiClient(c.env.AI, config.model, config.reasoningEffort);
  const started = Date.now();
  try {
    const result = await answer(messages, {
      llm,
      today: new Date(),
      maxTokens: config.maxOutputTokens,
    });
    if (result.usage) c.executionCtx.waitUntil(recordTokens(db, day, result.usage));
    logMetric({
      event: "chat",
      status: 200,
      model: llm.model,
      latencyMs: Date.now() - started,
      turns: messages.length,
      inputTokens: result.usage?.inputTokens,
      outputTokens: result.usage?.outputTokens,
    });
    return c.json({ reply: result.reply }, 200);
  } catch (error) {
    if (error instanceof LlmError && error.kind === "quota") {
      throw new ApiError(503, "daily_budget_exhausted", "The daily model quota is exhausted. It resets at 00:00 UTC.");
    }
    if (error instanceof LlmError) {
      throw new ApiError(502, "upstream_error", "The language model did not return an answer. Please try again.");
    }
    throw error;
  }
});

// --- Documentation ----------------------------------------------------------------

app.doc31("/openapi.json", {
  openapi: "3.1.0",
  info: {
    title: "Zuzanna Lenczyk-Wąsowska – recruitment assistant API",
    version: "1.0.0",
    description:
      "Ask questions about Zuzanna's CV, experience, projects, skills, limitations and work preferences. " +
      "All /api/v1 endpoints except /api/v1/health require an access code. " +
      "/api/v1/health, /openapi.json and /docs are public.",
  },
});

app.get("/docs", (c) => c.html(DOCS_HTML, 200, { "Content-Security-Policy": DOCS_CSP }));

export default app;
