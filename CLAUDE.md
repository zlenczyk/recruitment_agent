# Recruitment agent – project rules

## Language
- Code, comments, commit messages, README and API docs: English.
- Working notes in docs/ may be in Polish. Talk to the user in Polish.

## Hard rules
- Private local working files (listed in .git/info/exclude) must never be committed or referenced in code, README or commits.
- Zero cost: only free plans (Workers Free, Workers AI free allocation, D1 free). Never enable paid plans or add paid services.
- No secrets in the repo or in output. Keys live only in .env / .dev.vars (gitignored) or `wrangler secret`. Never print secret values.
- docs/cv.md and docs/notes.md are read ONLY by the Worker (src/agent/knowledge.ts). Never import them from src/web.
  The UI shows them only after authentication, fetched from the API (/api/v1/cv, /api/v1/notes).
- Do not change the content of docs/cv.md or docs/notes.md unless explicitly asked.

## Architecture
- src/agent: framework-agnostic core (no Hono imports) so an MCP layer can be added later.
- src/worker: Hono REST layer (OpenAPI via @hono/zod-openapi), auth, limits, metrics.
- src/web: React SPA (Vite).

## Security invariants
- Access code check before any LLM call; Zod validation of every request; rate limits, daily budget and kill switch enforced in D1.
- The agent has no tools and never fetches URLs.
- Render model output without raw HTML. Error responses never include stack traces or prompt content.
- Logs contain metrics only, never conversation content or access codes.

## Workflow
- Implement only what was agreed with the user; anything else is "optional" and needs approval.
- Commit only when asked.

## Commands
- npm run dev | test | build | deploy
- npx tsx scripts/create-access-code.ts --label <name> --days 30 --max 1000
