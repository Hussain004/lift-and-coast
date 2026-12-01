import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    environment: "node",
    // The per-track sweeps (terrain trap scans, kerb-run bands, AI laps)
    // grow with the roster - 27 circuits now, and several scan-based
    // terrain tests take 10-20s alone. The vitest default of 5s only
    // holds when those files run in isolation; it flakes under full-suite
    // worker contention.
    testTimeout: 20000,
    // Local scratch benchmarks (git-excluded) are run explicitly, never in the suite.
    exclude: ["**/node_modules/**", ".scratch/**"],
  },
});
