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
/**
 * Port du faux GitHub local (e2e/support/fake-github.cjs) pour un serveur de test donné : port de test + 1000, un port
 * par serveur, sans collision entre lots lancés sur des ports différents.
 * @param {number} port
 */
const portGithub = (port) => port + 1000;
/** Port du faux GitHub de la config principale (port E2E_PORT). */
const GITHUB_PORT = portGithub(PORT);
/** Jeton GitHub factice : sans valeur chez GitHub, donné seulement avec `fauxGithub: true`. */
const JETON_GITHUB_FACTICE = "ghp_e2e_faux_jeton_local_uniquement";

/** Variables forcées à vide : le service concerné est « non configuré ». */
const VIDES = [
  "WHATSAPP_PROVIDER", "WHATSAPP_URL", "WHATSAPP_TOKEN", "WHATSAPP_TO", "WHATSAPP_INSTANCE",
  "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM",
  "SERPER_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "YOUTUBE_API_KEY",
  "GITHUB_TOKEN", "GH_TOKEN", "GITHUB_MERGE_TOKEN", "GITHUB_API_URL", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY",
  "DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD", "GSC_CREDENTIALS",
  "UMAMI_URL", "UMAMI_USERNAME", "UMAMI_PASSWORD", "INGEST_TOKEN", "AGENT_TOKEN",
  "DASHBOARD_PASSWORD", "VIP_SENDERS",
];

/**
 * Blocage TECHNIQUE des sorties vers Internet du serveur de test (en plus des variables vides ci-dessus) : Node 24
 * (NODE_USE_ENV_PROXY=1) fait passer fetch / http / https par HTTP(S)_PROXY, ici un port mort de la boucle locale
 * (127.0.0.1:9, refus immédiat). Seule la boucle locale reste directe (NO_PROXY) : le serveur lui-même et le faux
 * GitHub (127.0.0.1). Les polices Google de next/font passent elles aussi par ce mandataire : en `next dev`, elles
 * retombent sur la police de secours (message « Failed to download … Using fallback font » dans le journal du
 * serveur, sans effet sur les tests). Variantes en minuscules incluses (certaines bibliothèques ne lisent qu'elles).
 */
const MANDATAIRE_MORT = "http://127.0.0.1:9";
const BOUCLE_LOCALE = "127.0.0.1,localhost,::1,[::1]";
const SORTIES_BLOQUEES = {
  NODE_USE_ENV_PROXY: "1",
  HTTP_PROXY: MANDATAIRE_MORT,
  HTTPS_PROXY: MANDATAIRE_MORT,
  NO_PROXY: BOUCLE_LOCALE,
  http_proxy: MANDATAIRE_MORT,
  https_proxy: MANDATAIRE_MORT,
  no_proxy: BOUCLE_LOCALE,
};

/** Clé factice (32 octets en base64, format attendu par src/lib/crypto.ts), stable pour un lancement donné. */
const CLE_FACTICE = process.env.E2E_FAKE_ENCRYPTION_KEY || randomBytes(32).toString("base64");
process.env.E2E_FAKE_ENCRYPTION_KEY = CLE_FACTICE; // même clé pour prepare-db et le serveur

/**
/**
 * Environnement du serveur de test. Sans paramètre : port E2E_PORT, base e2e.db, GitHub NEUTRALISÉ.
 * Paramètres :
 *  - `port` : port du serveur (APP_URL) ; défaut E2E_PORT ;
 *  - `dbFile` : chemin absolu de la base SQLite dédiée ; défaut e2e/.data/e2e.db ;
 *  - `fauxGithub` : true seulement si le faux GitHub local (e2e/support/fake-github.cjs) est démarré à côté, sur
 *    `portGithub(port)` (config principale playwright.config.ts). Sinon GITHUB_API_URL et GITHUB_TOKEN restent vides :
 *    GitHub est « non configuré » et aucun jeton, même factice, n'est envoyé nulle part (config d'authentification,
 *    prepare-db.cjs) ;
 *  - `chromiumPath` : exécutable Chromium (celui de Playwright) pour les PDF de rapport (AUDIT_CHROMIUM_PATH) ;
 *  - `extra` : variables appliquées en dernier (ex. DASHBOARD_PASSWORD de test, AUTH_2FA actif).
 * @param {{ port?: number; dbFile?: string; fauxGithub?: boolean; chromiumPath?: string; extra?: Record<string, string> }} [opts]
 * @returns {Record<string, string>}
 */
function envE2E(opts = {}) {
  const port = opts.port ?? PORT;
  const dbFile = opts.dbFile ?? DB_FILE;
  /** @type {Record<string, string>} */
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const k of VIDES) env[k] = "";
  Object.assign(env, {
    DATABASE_URL: `file:${dbFile.split(path.sep).join("/")}`,
    ENCRYPTION_KEY: CLE_FACTICE,
    AUTH_2FA: "off",
    APP_URL: `http://localhost:${port}`,
    MC_SEO_SUPERVISOR_ENABLED: "false",
    // Chromium de Playwright (passé par playwright.config.ts) : permet de produire un vrai PDF de rapport.
    AUDIT_CHROMIUM_PATH: opts.chromiumPath || "",
    NEXT_TELEMETRY_DISABLED: "1",
    NODE_ENV: "development",
    ...SORTIES_BLOQUEES,
  });
  if (opts.fauxGithub) {
    // Faux GitHub local : le jeton ci-dessous est factice et ne peut partir que vers cette adresse de bouclage
    // (src/lib/seo/github-api-base.ts n'accepte hors production que 127.0.0.1 et [::1], sinon https://api.github.com).
    env.GITHUB_API_URL = `http://127.0.0.1:${portGithub(port)}`;
    env.GITHUB_TOKEN = JETON_GITHUB_FACTICE;
  }
  Object.assign(env, opts.extra ?? {});
  return env;
}

module.exports = { ROOT, DATA_DIR, DB_FILE, PORT, GITHUB_PORT, portGithub, envE2E, SORTIES_BLOQUEES };
