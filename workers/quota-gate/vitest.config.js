import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [cloudflareTest({
    remoteBindings: false,
    miniflare: { bindings: { QUOTA_GATE_TOKEN: "test-only-quota-gate-token-32chars" } },
    wrangler: { configPath: "./wrangler.test.toml" },
  })],
  test: { include: ["test/**/*.test.js"] },
});
