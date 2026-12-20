import { defineConfig } from "vitest/config";

/** Forecast normalization, collection scheduling and rule interpretation: the modules AGENTS.md holds to 90% branches. */
const core = [
  "src/weather/{conditions,explore,model,nws,providers,upstream}.ts",
  "src/archive/watch-plan.ts",
  "src/answer-tools/{forecast-trust,weather-episodes}.ts",
];

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "public/**/*.test.js"],
    globalSetup: ["./vitest.global-setup.ts"],
    coverage: {
      include: core,
      reporter: ["text"],
      thresholds: { perFile: true, branches: 90 },
    },
  },
});
