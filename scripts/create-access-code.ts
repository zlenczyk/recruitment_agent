// Generates a random access code and prints the SQL command that stores its SHA-256 hash in D1.
// Usage: npx tsx scripts/create-access-code.ts --label recruiters --days 30 --max 1000 [--local]
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    label: { type: "string", default: "recruiters" },
    days: { type: "string", default: "30" },
    max: { type: "string", default: "1000" },
    local: { type: "boolean", default: false },
  },
});

const label = values.label!;
const days = Number(values.days);
const max = Number(values.max);
if (!/^[a-z0-9-]{1,40}$/.test(label) || !Number.isInteger(days) || days < 1 || !Number.isInteger(max) || max < 1) {
  console.error("Invalid arguments: --label [a-z0-9-], --days and --max must be positive integers.");
  process.exit(1);
}

const code = randomBytes(32).toString("base64url");
const hash = createHash("sha256").update(code).digest("hex");
const expiresAt = Math.floor(Date.now() / 1000) + days * 86400;
const sql =
  "INSERT INTO access_codes (id, code_hash, label, expires_at, max_requests) " +
  `VALUES ('${randomUUID()}', '${hash}', '${label}', ${expiresAt}, ${max})`;

console.log(`\nAccess code (shown only once, store it safely):\n\n  ${code}\n`);
console.log(`Expires: ${new Date(expiresAt * 1000).toISOString()} · max requests: ${max}\n`);
console.log("Store its hash in D1 with:\n");
console.log(`  npx wrangler d1 execute recruitment-agent ${values.local ? "--local" : "--remote"} --command "${sql}"\n`);
