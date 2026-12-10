import { createMiddleware } from "hono/factory";
import { sha256Hex } from "./crypto";
import { ApiError } from "./errors";
import type { AppEnv } from "./types";

interface AccessCodeRow {
  id: string;
  expires_at: number;
  revoked_at: number | null;
}

const BEARER = /^Bearer ([A-Za-z0-9_-]{16,200})$/;

/** Requires a valid, non-expired, non-revoked access code in the Authorization header. */
export const requireAccessCode = createMiddleware<AppEnv>(async (c, next) => {
  const match = BEARER.exec(c.req.header("Authorization") ?? "");
  if (!match) {
    throw new ApiError(401, "unauthorized", "A valid access code is required (Authorization: Bearer <code>).");
  }
  const codeHash = await sha256Hex(match[1]);
  const row = await c.env.DB.prepare(
    "SELECT id, expires_at, revoked_at FROM access_codes WHERE code_hash = ?",
  )
    .bind(codeHash)
    .first<AccessCodeRow>();

  const now = Math.floor(Date.now() / 1000);
  if (!row || row.revoked_at !== null || row.expires_at <= now) {
    throw new ApiError(401, "unauthorized", "The access code is invalid, expired or revoked.");
  }
  c.set("accessCodeId", row.id);
  await next();
});
