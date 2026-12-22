/** Type-aware rules for the service; correctness rules for dependency-free browser modules and setup scripts. */
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

const unused = { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" };

/** Files that predate the 400-line limit, held at their current size. Lower or remove a cap when a file shrinks; never raise one. */
const oversized = {
  "public/ask-weather-landing.js": 872,
  "public/location-picker.js": 802,
  "public/ask-views.js": 738,
  "src/answer-tools/agent-mvp.ts": 657,
  "src/answer-tools/home-assets.ts": 576,
  "public/records.js": 439,
  "public/outfit-scene.js": 456,
  "public/sky.js": 451,
  "src/answer-tools/history-plan.ts": 431,
  "public/ask-forecast-views.js": 418,
  "src/personal-weather/log.ts": 410,
  "public/weather-icon.js": 407,
};

export default defineConfig([
  globalIgnores(["dist/", "coverage/", "data/"]),
  js.configs.recommended,
  {
    rules: {
      // Input validation here deliberately matches and rejects control characters.
      "no-control-regex": "off",
      "no-unused-vars": ["error", unused],
      "no-empty": ["error", { allowEmptyCatch: false }],
    },
  },
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { project: "./tsconfig.eslint.json", tsconfigRootDir: import.meta.dirname } },
    rules: { "@typescript-eslint/no-unused-vars": ["error", unused] },
  },
  {
    // Fakes implement async interfaces without awaiting, and assertions read loosely typed matcher results.
    files: ["**/*.test.ts"],
    rules: {
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-base-to-string": "off",
      "@typescript-eslint/restrict-plus-operands": "off",
    },
  },
  { files: ["**/*.{ts,js,mjs}"], ignores: ["**/*.test.*"], rules: { "max-lines": ["error", 400] } },
  ...Object.entries(oversized).map(([file, lines]) => ({ files: [file], rules: { "max-lines": ["error", lines] } })),
  { files: ["public/**/*.js"], ignores: ["public/regardless-sw.js"], languageOptions: { globals: globals.browser } },
  { files: ["public/regardless-sw.js"], languageOptions: { globals: globals.serviceworker } },
  { files: ["scripts/**/*.mjs", "*.js", "public/**/*.test.js"], languageOptions: { globals: globals.node } },
]);
