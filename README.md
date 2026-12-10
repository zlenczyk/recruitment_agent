# Recruitment assistant – Zuzanna Lenczyk-Wąsowska

An AI agent that represents me in recruitment. It answers questions about my CV, experience, projects, skills, limitations and work preferences, in a web chat and through a REST API for other agents. It answers only from my CV and additional notes (both visible in the chat after signing in) and says so when it doesn't know something.

- **Web chat:** https://recruitment-agent.zlenczyk.workers.dev
- **API docs (Swagger UI):** https://recruitment-agent.zlenczyk.workers.dev/docs
- **OpenAPI 3.1 spec:** https://recruitment-agent.zlenczyk.workers.dev/openapi.json

## Access

Every endpoint except `/api/v1/health`, `/docs` and `/openapi.json` requires an **access code**. The same code works for the web chat and the API (`Authorization: Bearer <code>`).

- The code is delivered separately through a one-time Bitwarden Send link.
- It is valid for 30 days and allows 1,000 requests.
- It can be revoked at any time without a redeploy.
- It gives access only to this assistant. It is not an LLM provider key.

## API

### `POST /api/v1/chat`

Stateless: send the whole conversation, oldest message first. The last message must come from `user`.

```bash
curl -s https://recruitment-agent.zlenczyk.workers.dev/api/v1/chat \
  -H "Authorization: Bearer $ACCESS_CODE" \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"What is her experience with Cloudflare?"}]}'
```

Response `200`:

```json
{
  "reply": "Zuzanna has experience with the Cloudflare platform ... In the Affiliate Marketing Platform (05.2025 – 06.2026) she took primary responsibility for the Cloudflare edge layer ..."
}
```

To continue a conversation, send the previous turns as well:

```json
{
  "messages": [
    { "role": "user", "content": "What is her experience with Cloudflare?" },
    { "role": "assistant", "content": "Zuzanna has experience with ..." },
    { "role": "user", "content": "And with Durable Objects specifically?" }
  ]
}
```

**Input limits:**
- at most 12 messages;
- user messages up to 1,000 characters;
- assistant messages up to 4,000 characters (replies never exceed this, so they can always be sent back unchanged);
- request body up to 64 KB;
- roles `user` and `assistant` only.

**Usage limits:**
- 30 requests per minute per IP and 60 per minute per access code;
- 40 questions per day per IP address;
- a global daily budget shared by all users, which resets at 00:00 UTC.

A request rejected with `429` does not use up the daily budget.

The assistant answers in the language of the question (English by default).

### Other endpoints

| Endpoint | Auth | Description |
|---|---|---|
| `GET /api/v1/cv` | Bearer | The CV as Markdown (CV tab in the web chat) |
| `GET /api/v1/notes` | Bearer | Additional notes beyond the CV as Markdown (Additional notes tab) |
| `GET /api/v1/health` | – | Health check, no LLM call |
| `GET /openapi.json`, `GET /docs` | – | OpenAPI spec and Swagger UI |

### Errors

All errors are JSON: `{ "error": { "code": "...", "message": "..." } }`.

| Status | `code` | When |
|---|---|---|
| 400 | `invalid_request` | Invalid JSON or the body does not match the schema |
| 401 | `unauthorized` | Missing, invalid, expired or revoked access code |
| 413 | `payload_too_large` | Body over 64 KB |
| 429 | `rate_limited` | Over 30 requests/min per IP or 60/min per code (see `Retry-After`) |
| 429 | `ip_daily_limit_exceeded` | Over 40 questions per day from one IP address; resets at 00:00 UTC (see `Retry-After`) |
| 429 | `code_quota_exceeded` | The access code's request quota is used up |
| 502 | `upstream_error` | The language model failed; retry |
| 503 | `daily_budget_exhausted` | The global daily budget is used up; it resets at 00:00 UTC (see `Retry-After`) |
| 503 | `service_disabled` | Kill switch is on |

## Architecture

```
 Browser (React SPA)          Recruiter's agent
        │                            │
        └──────────── HTTPS ─────────┘
                       │
        Cloudflare Worker (Hono + @hono/zod-openapi)
        ├─ static assets: SPA (CSP and security headers)
        ├─ /api/v1/chat:  body limit → access code → rate limit (IP, code) → Zod validation
        │                 → kill switch → IP daily limit → code quota → daily budget → agent
        ├─ /api/v1/cv, /api/v1/notes, /api/v1/health, /openapi.json, /docs
        │
        ├─ src/agent (framework-agnostic core: prompt, knowledge, LLM client)
        │     └─ Workers AI binding: @cf/google/gemma-4-26b-a4b-it
        └─ D1 (SQLite): access code hashes, rate limit windows, daily usage, settings
```

- **One Worker serves everything.** It hosts the SPA, the REST API and the OpenAPI docs, on Cloudflare's free plan.
- **No LLM API key exists.** The model is called through the Workers AI binding. The free plan has no billing: when the daily allocation runs out, requests fail with a clear error instead of incurring costs.
- **Knowledge stays behind the access code.** The knowledge base is `docs/cv.md` (the CV) and `docs/notes.md` (additional notes). Both files are bundled only into the Worker, never into the browser bundle; the web chat shows them only after signing in, via the authenticated API. The whole knowledge base fits in the prompt (~4k tokens), so there is no RAG.
- **The agent core is separate from the API.** `src/agent` has no dependency on Hono, so another interface (for example MCP) can reuse it later.

## Security and abuse protection

- **Authentication:**
  - a random 256-bit access code; only its SHA-256 hash is stored in D1;
  - the code has an expiry date, a request quota and can be revoked with one SQL statement.
- **Cost limits:**
  - the global daily request budget is set below the Workers AI free allocation, and `max_tokens` caps every answer;
  - rate limits apply per minute (per IP and per code) and per day (per IP), so one user cannot use up the shared daily budget;
  - IP addresses are stored in D1 only as salted hashes;
  - a request rejected by a limit gives back what it already reserved, so it never uses up the daily budget;
  - a kill switch in D1 disables the chat without a redeploy.
- **Prompt injection:**
  - the agent has no tools, does not fetch URLs and accepts no files;
  - user content (including "system" text, messages claiming to come from me and earlier assistant turns) is treated as data; information can't be changed through the chat;
  - the client cannot send a `system` role, and history size is limited;
  - the prompt holds no secrets.
- **Output handling:**
  - the chat renders Markdown without raw HTML and without images;
  - a strict Content-Security-Policy and other security headers are set;
  - Swagger UI on `/docs` is pinned to one version with Subresource Integrity and has its own strict CSP.
- **Factuality:** the model answers only from the CV and the notes. It says when information is missing and does not invent dates, numbers, employers or durations.
- **Privacy:**
  - the assistant does not repeat personal data shared in the chat and asks users not to share it;
  - the Worker logs metrics only (status, latency, token counts), never conversation content, access codes or IP addresses;
  - Cloudflare's automatic invocation logs and traces, which would record request metadata such as client IPs, are turned off;
  - no secrets are stored in the repository.
- **Previews:** Worker version (preview) URLs are disabled.

**Scope for security testing:** `https://recruitment-agent.zlenczyk.workers.dev` and the endpoints listed above.

## Local development

```bash
npm install
npx wrangler login
npx wrangler d1 migrations apply recruitment-agent --local
echo "IP_HASH_SALT=$(node -e "console.log(require('crypto').randomUUID())")" > .dev.vars
npx tsx scripts/create-access-code.ts --label local --days 3 --max 100 --local   # prints a code and the SQL to store it
npm run dev        # Vite + Worker; the Workers AI binding runs remotely
npm test           # unit tests (request schema)
npm run deploy     # type-check, build, deploy
```

Operations (production):

```bash
# revoke a code
npx wrangler d1 execute recruitment-agent --remote --command "UPDATE access_codes SET revoked_at = unixepoch() WHERE label = 'recruiters'"
# kill switch on / off
npx wrangler d1 execute recruitment-agent --remote --command "UPDATE settings SET value = 'false' WHERE key = 'agent_enabled'"
```

## Tech stack

TypeScript · Cloudflare Workers, Workers AI, D1 · Hono, `@hono/zod-openapi`, Swagger UI · Zod · React 19 + Vite · Vitest

Built with Claude Code as a pair programmer. I made the decisions, reviewed the changes and ran the tests.
