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
    // Packages of their own, with their own rules (integrations/README.md).
    "integrations/**",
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
  {
    // The embed loader runs as it is on other people's websites and is
    // written in ES5 for old browsers, where `catch` cannot go without its
    // parameter. An unused one is therefore not a finding in this file.
    files: ["public/widget.js"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { caughtErrors: "none" }],
    },
  },
]);

export default eslintConfig;
