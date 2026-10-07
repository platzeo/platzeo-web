import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Output and state of the test tooling.
    "tests/.output/**",
    "tests/.cache/**",
  ]),
  {
    // Playwright fixtures take a callback named `use`, which the React
    // hooks rule mistakes for the `use` hook, and an empty `{}` pattern
    // when a fixture needs no other fixture.
    files: ["tests/e2e/**"],
    rules: {
      "react-hooks/rules-of-hooks": "off",
      "no-empty-pattern": "off",
    },
  },
]);

export default eslintConfig;
