// Environnement neutralisé du serveur de test e2e (partagé par playwright.config.ts et prepare-db.mjs).
// Objectif : aucune publication réelle, aucun appel payant, aucun e-mail / WhatsApp, même si le dépôt a un .env rempli.
//
// Précédence constatée (@next/env 16 et dotenv 18) : une variable DÉJÀ présente dans process.env au lancement
// n'est jamais écrasée par .env (Next : `typeof initialEnv[k] === "undefined"` ; dotenv : override=false).
// Une valeur vide "" compte comme « présente » côté Next (le .env ne la remplit pas) ; Next la retire ensuite de
// process.env, ce que src/lib/env.ts traite comme « absente ». Le résultat est donc bien « non configuré ».
const { randomBytes } = require("node:crypto");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "e2e", ".data");
const DB_FILE = path.join(DATA_DIR, "e2e.db");
const PORT = Number(process.env.E2E_PORT || 3100);

/** Variables forcées à vide : le service concerné est « non configuré ». */
const VIDES = [
  "WHATSAPP_PROVIDER", "WHATSAPP_URL", "WHATSAPP_TOKEN", "WHATSAPP_TO", "WHATSAPP_INSTANCE",
  "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM",
  "SERPER_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "YOUTUBE_API_KEY",
  "GITHUB_TOKEN", "GH_TOKEN", "GITHUB_MERGE_TOKEN", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY",
  "DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD", "GSC_CREDENTIALS",
  "UMAMI_URL", "UMAMI_USERNAME", "UMAMI_PASSWORD", "INGEST_TOKEN", "AGENT_TOKEN",
  "DASHBOARD_PASSWORD", "VIP_SENDERS",
];

/** Clé factice (32 octets en base64, format attendu par src/lib/crypto.ts), stable pour un lancement donné. */
const CLE_FACTICE = process.env.E2E_FAKE_ENCRYPTION_KEY || randomBytes(32).toString("base64");
process.env.E2E_FAKE_ENCRYPTION_KEY = CLE_FACTICE; // même clé pour prepare-db et le serveur

/** @returns {Record<string, string>} */
function envE2E() {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const k of VIDES) env[k] = "";
  Object.assign(env, {
    DATABASE_URL: `file:${DB_FILE.split(path.sep).join("/")}`,
    ENCRYPTION_KEY: CLE_FACTICE,
    AUTH_2FA: "off",
    APP_URL: `http://localhost:${PORT}`,
    MC_SEO_SUPERVISOR_ENABLED: "false",
    NEXT_TELEMETRY_DISABLED: "1",
    NODE_ENV: "development",
  });
  return env;
}

module.exports = { ROOT, DATA_DIR, DB_FILE, PORT, envE2E };
