import { chromium, defineConfig, devices } from "@playwright/test";
import { GITHUB_PORT, PORT, envE2E } from "./e2e/env.cjs";

/**
 * Chromium qui produit les PDF de rapport : celui de Playwright par défaut. `E2E_CHROMIUM_PATH` le remplace quand cette
 * installation locale est inutilisable (fichier manquant, voir e2e/README.md « Variables »), sans toucher à l'application.
 */
const CHROMIUM_PDF = process.env.E2E_CHROMIUM_PATH?.trim() || chromium.executablePath();

/**
 * Tests de bout en bout : vrai navigateur, vrai `next dev`, base SQLite dédiée (e2e/.data/e2e.db).
 * Une seule base partagée : un seul worker, aucun parallélisme.
 * La base est recréée par e2e/prepare-db.cjs, lancé dans la même commande que le serveur (le webServer démarre
 * avant globalSetup, d'où cette composition). Voir e2e/README.md.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 120_000, // next dev compile chaque page à la première visite
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  outputDir: "test-results",
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "fr-FR",
    timezoneId: "Africa/Abidjan",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: 30_000,
    navigationTimeout: 90_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      // Faux GitHub local (aucun appel vers le vrai GitHub). Voir e2e/support/fake-github.cjs.
      command: `node e2e/support/fake-github.cjs ${GITHUB_PORT}`,
      url: `http://127.0.0.1:${GITHUB_PORT}/__pret`,
      reuseExistingServer: false,
      timeout: 30_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command: `node e2e/prepare-db.cjs && npx next dev --port ${PORT}`,
      url: `http://localhost:${PORT}/manifest.webmanifest`,
      reuseExistingServer: false,
      timeout: 240_000,
      // Faux GitHub ci-dessus (GITHUB_API_URL + jeton factice) et Chromium de Playwright pour un vrai PDF de rapport.
      env: envE2E({ fauxGithub: true, chromiumPath: CHROMIUM_PDF }),
      stdout: "pipe",
      stderr: "pipe",
    },
  ],
});
