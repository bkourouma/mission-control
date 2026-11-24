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
    // Client Prisma généré.
    "src/generated/**",
    // Sorties générées par Playwright (rapport HTML et son visualiseur de traces, captures) : déjà dans .gitignore.
    "playwright-report/**",
    "test-results/**",
  ]),
  // Scripts CommonJS des tests e2e (chargés par playwright.config.ts et par node avant le serveur).
  { files: ["e2e/**/*.cjs"], rules: { "@typescript-eslint/no-require-imports": "off" } },
]);

export default eslintConfig;
