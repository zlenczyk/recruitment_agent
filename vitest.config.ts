import { defineConfig } from "vitest/config";

// Unit tests run in Node without the Cloudflare plugin (no remote bindings needed).
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
