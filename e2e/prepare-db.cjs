// Prépare la base SQLite dédiée AVANT le démarrage du serveur (appelé par la commande du webServer).
//  - base vide + `prisma migrate deploy` par défaut ;
//  - si E2E_SOURCE_DB est défini : copie cohérente (API .backup() de better-sqlite3, WAL inclus) puis migrate deploy.
// Argument facultatif : nom du fichier de base dans e2e/.data (défaut e2e.db), ex. `node e2e/prepare-db.cjs e2e-auth.db`.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { DATA_DIR, ROOT, envE2E, DB_FILE: DB_DEFAUT } = require("./env.cjs");

const nomBase = process.argv[2];
if (nomBase && (path.basename(nomBase) !== nomBase || !nomBase.endsWith(".db"))) throw new Error(`Nom de base invalide : ${nomBase}`);
const DB_FILE = nomBase ? path.join(DATA_DIR, nomBase) : DB_DEFAUT;

(async () => {
fs.mkdirSync(DATA_DIR, { recursive: true });
for (const suffixe of ["", "-wal", "-shm", "-journal"]) fs.rmSync(DB_FILE + suffixe, { force: true });

const source = process.env.E2E_SOURCE_DB;
if (source) {
  if (!fs.existsSync(source)) throw new Error(`E2E_SOURCE_DB introuvable : ${source}`);
  const Database = require("better-sqlite3");
  const src = new Database(source, { readonly: true, fileMustExist: true });
  await src.backup(DB_FILE);
  src.close();
  console.log(`[e2e] base copiée depuis ${source}`);
}

const env = envE2E({ dbFile: DB_FILE });
const r = spawnSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy"], { cwd: ROOT, env, stdio: "inherit" });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`[e2e] base prête : ${DB_FILE}`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
