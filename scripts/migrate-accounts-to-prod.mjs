#!/usr/bin/env node
// Copie les comptes email de ta base LOCALE vers la base de PRODUCTION (VPS), en rechiffrant leurs secrets.
//
// Pourquoi : les mots de passe IMAP et les jetons Gmail sont chiffrés avec ENCRYPTION_KEY, et la clé du VPS n'est pas celle de ton PC.
// Une copie brute de la base donnerait « Déchiffrement impossible ». Ce script déchiffre avec la clé locale, rechiffre avec celle du
// VPS (en mémoire uniquement : aucun secret n'est affiché ni écrit sur disque), puis insère les comptes.
//
//   node scripts/migrate-accounts-to-prod.mjs            essai à blanc (ne modifie RIEN) : liste ce qui serait copié
//   node scripts/migrate-accounts-to-prod.mjs --apply    sauvegarde la base de prod, puis insère les comptes
//
// Options : --host CGCI (alias SSH) · --dir /home/deployer/mission-control · --container mission-control · --db data/mission-control.db
//           --only a@x.com,b@y.com (limiter à certains comptes)
//
// Ce qui est copié : les comptes (réglages, signature, couleur, secrets rechiffrés). Les emails NE sont PAS copiés : le worker de la
// prod les relit tout seul depuis Gmail / IMAP (compteurs et curseurs remis à zéro). Un compte déjà présent en prod (même
// fournisseur + même adresse) est laissé tel quel. Comptes de démonstration ignorés.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

// ── Arguments ───────────────────────────────────────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const APPLY = flag("apply");
const HOST = opt("host", process.env.MC_HOST || "CGCI");
const DIR = opt("dir", process.env.MC_DIR || "/home/deployer/mission-control");
const CONTAINER = opt("container", "mission-control");
const LOCAL_DB = path.resolve(root, opt("db", "data/mission-control.db"));
const ONLY = opt("only", "")
  .split(",")
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
// Réservé aux tests : cible = une autre base locale + sa clé, au lieu du VPS.
const TARGET_DB = opt("to-local-db", "");
const TARGET_KEY_ENV = opt("to-local-key-env", "");

const die = (msg) => {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
};

// ── Chiffrement : même format que src/lib/crypto.ts (v1.<iv>.<tag>.<données>, AES-256-GCM, base64url) ───────────────────
const toKey = (raw, name) => {
  const key = Buffer.from(String(raw || "").trim(), "base64");
  if (key.length !== 32) die(`${name} invalide : 32 octets attendus en base64 (${key.length} reçus).`);
  return key;
};
const decrypt = (payload, key) => {
  const [v, iv, tag, data] = String(payload).split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("format inconnu");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
};
const encrypt = (plain, key) => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
};

// ── SQL ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const lit = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  if (Buffer.isBuffer(v)) return `X'${v.toString("hex")}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
};
const ident = (s) => `"${s.replace(/"/g, '""')}"`;

// ── Ligne de commande SSH (une seule connexion par étape : le serveur coupe les rafales) ────────────────────────────────
const ssh = (remoteCmd, input) => {
  const r = spawnSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20", HOST, remoteCmd], { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) die(`ssh introuvable ou impossible à lancer : ${r.error.message}`);
  return r;
};

function localEnvKey() {
  const f = path.join(root, ".env");
  if (!existsSync(f)) die("Pas de fichier .env local : impossible de retrouver ta ENCRYPTION_KEY locale.");
  const m = readFileSync(f, "utf8").match(/^ENCRYPTION_KEY=(.*)$/m);
  if (!m) die("ENCRYPTION_KEY absente du .env local.");
  return toKey(m[1].replace(/^["']|["']$/g, ""), "ENCRYPTION_KEY (locale)");
}

// ── 1. Lire les comptes locaux ──────────────────────────────────────────────────────────────────────────────────────────
let Database;
try {
  Database = require("better-sqlite3");
} catch {
  die("better-sqlite3 introuvable : lance d'abord `npm install` à la racine du projet.");
}
if (!existsSync(LOCAL_DB)) die(`Base locale introuvable : ${LOCAL_DB}`);
const local = new Database(LOCAL_DB, { readonly: true });
const columns = local.prepare("pragma table_info(Account)").all().map((c) => c.name);
let rows = local.prepare("select * from Account order by createdAt").all();
local.close();

const isDemo = (r) => /^demo/i.test(r.label) || /@(demo|example)\./i.test(r.email) || /\.demo$/i.test(r.email);
const demo = rows.filter(isDemo);
rows = rows.filter((r) => !isDemo(r));
if (ONLY.length) rows = rows.filter((r) => ONLY.includes(r.email.toLowerCase()));
if (!rows.length) die("Aucun compte à migrer (base vide, comptes de démo uniquement, ou filtre --only trop strict).");

console.log(`Base locale : ${rows.length} compte(s) à examiner${demo.length ? ` (${demo.length} compte(s) de démo ignoré(s))` : ""}.`);

// ── 2. Clés + comptes déjà présents côté cible ──────────────────────────────────────────────────────────────────────────
const localKey = localEnvKey();
let prodKey;
let existing; // Set "PROVIDER|email"

if (TARGET_DB) {
  const raw = process.env[TARGET_KEY_ENV];
  if (!raw) die(`--to-local-key-env : la variable ${TARGET_KEY_ENV || "(non précisée)"} est vide.`);
  prodKey = toKey(raw, "clé cible");
  const t = new Database(path.resolve(TARGET_DB), { readonly: true });
  existing = new Set(t.prepare("select provider, email from Account").all().map((a) => `${a.provider}|${a.email.toLowerCase()}`));
  t.close();
} else {
  console.log(`Connexion à ${HOST} (lecture de la clé de prod et des comptes existants)…`);
  const r = ssh(
    `cd '${DIR}' && grep '^ENCRYPTION_KEY=' .env && echo '---ACCOUNTS---' && docker exec ${CONTAINER} sqlite3 -separator '|' /app/data/mission-control.db 'select provider, lower(email) from Account;'`,
  );
  if (r.status !== 0) die(`Lecture sur ${HOST} impossible (code ${r.status}). ${String(r.stderr || "").trim()}\n  Le serveur coupe parfois les connexions trop rapprochées : attends 30 secondes et relance.`);
  const [keyPart, accPart = ""] = r.stdout.split("---ACCOUNTS---");
  const km = keyPart.match(/^ENCRYPTION_KEY=(.*)$/m);
  if (!km) die("ENCRYPTION_KEY introuvable dans le .env du VPS.");
  prodKey = toKey(km[1].replace(/^["']|["']$/g, ""), "ENCRYPTION_KEY (prod)");
  existing = new Set(accPart.split("\n").map((l) => l.trim()).filter(Boolean));
}
if (localKey.equals(prodKey)) console.log("ℹ Les deux clés sont identiques : les secrets sont recopiés tels quels.");

// ── 3. Rechiffrer ───────────────────────────────────────────────────────────────────────────────────────────────────────
const SYNC_RESET = { syncCursor: null, lastSyncAt: null, lastAttemptAt: null, lastError: null, failCount: 0, syncLeaseUntil: null, unreadCount: 0, status: "ACTIVE" };
const toInsert = [];
const report = [];
for (const r of rows) {
  const tag = `${r.provider.padEnd(5)} ${r.email}`;
  if (existing.has(`${r.provider}|${r.email.toLowerCase()}`)) {
    report.push(`  ↷ ${tag} — déjà présent en prod, laissé tel quel`);
    continue;
  }
  let plain;
  try {
    plain = decrypt(r.credentialsEnc, localKey);
  } catch (e) {
    report.push(`  ✗ ${tag} — secret illisible avec ta clé locale (${e.message}) : ignoré`);
    continue;
  }
  toInsert.push({ ...r, ...SYNC_RESET, credentialsEnc: encrypt(plain, prodKey) });
  report.push(`  ✓ ${tag} — prêt (« ${r.label} »)`);
}
console.log(report.join("\n"));
const failed = report.filter((l) => l.includes("✗")).length;

if (!toInsert.length) {
  console.log("\nRien à insérer.");
  process.exit(failed ? 1 : 0);
}
if (!APPLY) {
  console.log(`\nEssai à blanc : ${toInsert.length} compte(s) seraient insérés. Aucune modification faite.\nPour appliquer : node scripts/migrate-accounts-to-prod.mjs --apply`);
  process.exit(failed ? 1 : 0);
}

// ── 4. Insérer ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const sql = [
  ".bail on",
  ".timeout 15000", // le worker de la prod écrit aussi dans la base : on attend son tour au lieu d'échouer
  "BEGIN IMMEDIATE;",
  ...toInsert.map((a) => `INSERT OR IGNORE INTO "Account" (${columns.map(ident).join(", ")}) VALUES (${columns.map((c) => lit(a[c])).join(", ")});`),
  "COMMIT;",
  "select 'comptes en base : ' || count(*) from Account;",
  "",
].join("\n");

if (TARGET_DB) {
  const t = new Database(path.resolve(TARGET_DB));
  const body = sql.split("\n").filter((l) => l.startsWith("INSERT"));
  t.transaction(() => body.forEach((s) => t.exec(s)))();
  t.close();
  console.log(`\n✓ ${toInsert.length} compte(s) insérés dans ${TARGET_DB}.`);
} else {
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const backup = `/app/data/avant-migration-comptes-${stamp}.db`;
  console.log(`\nSauvegarde de la base de prod (${backup} dans le conteneur), puis insertion…`);
  const r = ssh(`docker exec ${CONTAINER} sqlite3 /app/data/mission-control.db ".backup '${backup}'" && docker exec -i ${CONTAINER} sqlite3 /app/data/mission-control.db`, `${sql}`);
  // L'entrée standard n'est lue que par la 2e commande ; la sauvegarde ne consomme rien.
  if (r.status !== 0) die(`Échec côté serveur (code ${r.status}) — la transaction est annulée, rien n'a été inséré.\n${String(r.stderr || r.stdout || "").trim()}`);
  console.log(String(r.stdout).trim());
  console.log(`\n✓ ${toInsert.length} compte(s) insérés en prod. Retour arrière possible avec la sauvegarde ${backup}.`);
}
console.log("→ Le worker de la prod va maintenant synchroniser ces comptes (les emails arrivent en quelques minutes).");
console.log("→ Comptes Gmail : si « Reconnexion requise » apparaît, vérifie GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / APP_URL dans le .env du VPS (docs/GMAIL_SETUP.md).");
process.exit(failed ? 1 : 0);
