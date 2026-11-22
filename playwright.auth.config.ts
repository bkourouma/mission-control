import { randomBytes } from "node:crypto";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { DATA_DIR, envE2E } from "./e2e/env.cjs";

/**
 * Tests e2e de l'AUTHENTIFICATION (connexion par mot de passe + double authentification) : config SÉPARÉE de
 * playwright.config.ts, car ici le dashboard est protégé (DASHBOARD_PASSWORD défini, AUTH_2FA actif) alors que toutes
 * les autres specs tournent sans mot de passe. Voir e2e/README.md, section « Authentification ».
 *
 *  - son propre port (E2E_AUTH_PORT, défaut 3150) et sa propre base (e2e/.data/e2e-auth.db, recréée à chaque lancement,
 *    jamais copiée depuis E2E_SOURCE_DB : la double authentification doit partir d'un état vierge) ;
 *  - mot de passe de test aléatoire à chaque lancement, transmis aux specs par process.env.E2E_AUTH_PASSWORD
 *    (les processus de test héritent de l'environnement du lanceur) ; jamais écrit dans un fichier, et les specs le
 *    saisissent sans `fill()` (dont le titre d'étape afficherait la valeur dans le rapport) ; traces désactivées.
 *  - Deux `next dev` ne peuvent pas tourner en même temps dans le même dossier : ne jamais lancer cette config en même
 *    temps que la config principale (`npm run test:e2e:tout` les enchaîne).
 */
export const AUTH_PORT = Number(process.env.E2E_AUTH_PORT || 3150);
const AUTH_DB_NAME = "e2e-auth.db";

const MOT_DE_PASSE = process.env.E2E_AUTH_PASSWORD || randomBytes(18).toString("base64url");
process.env.E2E_AUTH_PASSWORD = MOT_DE_PASSE; // même valeur pour le serveur et les specs (héritée par les workers)

export default defineConfig({
  testDir: "e2e-auth",
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 180_000, // next dev compile chaque page à la première visite
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report-auth" }]],
  outputDir: "test-results-auth",
  use: {
    baseURL: `http://localhost:${AUTH_PORT}`,
    locale: "fr-FR",
    timezoneId: "Africa/Abidjan",
    trace: "off", // une trace enregistrerait les arguments des actions (dont le mot de passe saisi)
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 30_000,
    navigationTimeout: 90_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `node e2e/prepare-db.cjs ${AUTH_DB_NAME} && npx next dev --port ${AUTH_PORT}`,
    url: `http://localhost:${AUTH_PORT}/manifest.webmanifest`,
    reuseExistingServer: false,
    timeout: 240_000,
    env: envE2E({
      port: AUTH_PORT,
      dbFile: path.join(DATA_DIR, AUTH_DB_NAME),
      extra: { DASHBOARD_PASSWORD: MOT_DE_PASSE, AUTH_2FA: "on", E2E_SOURCE_DB: "" },
    }),
    stdout: "pipe",
    stderr: "pipe",
  },
});
