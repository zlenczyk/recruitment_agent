import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { swaggerUI } from "@hono/swagger-ui";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { answer } from "../agent/agent";
import { CV_MARKDOWN, NOTES_MARKDOWN } from "../agent/knowledge";
import { LlmError, workersAiClient } from "../agent/llm";
import { ChatRequestSchema, ChatResponseSchema, ErrorBodySchema } from "../agent/schema";
import { requireAccessCode } from "./auth";
import { ApiError, errorBody, logMetric } from "./errors";
import {
  enforceEnabled,
  enforceRateLimits,
  ipKey,
  pruneRateLimits,
  recordTokens,
  reserveCodeQuota,
  reserveDailyBudget,
} from "./limits";
import type { AppEnv } from "./types";

const MAX_BODY_BYTES = 16 * 1024;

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
  logMetric({ event: "internal_error", path: c.req.path });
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
    "The assistant answers only from Zuzanna's CV and notes and says when it does not know something.",
  security: [{ AccessCode: [] }],
  middleware: [
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new ApiError(413, "payload_too_large", `The request body can have at most ${MAX_BODY_BYTES} bytes.`);
      },
    }),
    requireAccessCode,
    // Rate limits run before validation, so even malformed requests are counted.
    async (c, next) => {
      const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
      await enforceRateLimits(c.env.DB, [
        { key: await ipKey(ip, c.env.IP_HASH_SALT ?? ""), limit: Number(c.env.RATE_LIMIT_PER_IP) },
        { key: `code:${c.get("accessCodeId")}`, limit: Number(c.env.RATE_LIMIT_PER_CODE) },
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
    429: errorResponse("Rate limit or access code quota exceeded (see Retry-After)"),
    502: errorResponse("The language model failed"),
    503: errorResponse("Daily budget exhausted or service disabled (see Retry-After)"),
  },
});

app.openapi(chatRoute, async (c) => {
  const { messages } = c.req.valid("json");
  const db = c.env.DB;

  await enforceEnabled(db);
  const day = await reserveDailyBudget(db, Number(c.env.DAILY_REQUEST_LIMIT));
  await reserveCodeQuota(db, c.get("accessCodeId"));

  const effort = (["none", "low", "medium", "high"] as const).find((e) => e === (c.env.REASONING_EFFORT as string)) ?? "low";
  const llm = workersAiClient(c.env.AI, c.env.MODEL, effort);
  const started = Date.now();
  try {
    const result = await answer(messages, {
      llm,
      today: new Date(),
      maxTokens: Number(c.env.MAX_OUTPUT_TOKENS),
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
      "All endpoints except /api/v1/health require an access code.",
  },
});

app.get("/docs", swaggerUI({ url: "/openapi.json" }));

export default app;
