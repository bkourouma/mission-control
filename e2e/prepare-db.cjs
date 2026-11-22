// Prépare la base SQLite dédiée AVANT le démarrage du serveur (appelé par la commande du webServer).
//  - base vide + `prisma migrate deploy` par défaut ;
//  - si E2E_SOURCE_DB est défini : copie cohérente (API .backup() de better-sqlite3, WAL inclus) puis migrate deploy
//    sur la COPIE. La source n'est ouverte qu'en lecture seule, le temps de la copie ; elle n'est jamais migrée.
//  - `node e2e/prepare-db.cjs --exiger-source` : vérifie seulement que E2E_SOURCE_DB est défini et lisible (script
//    `npm run test:e2e:reel`), sans rien copier ni effacer.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { DATA_DIR, DB_FILE, ROOT, envE2E } = require("./env.cjs");

/** Chemin réel et normalisé (casse comprise sous Windows) pour comparer source et destination. */
function canonique(p) {
  let r = path.resolve(p);
  try {
    r = fs.realpathSync.native(r);
  } catch {
    /* fichier absent : chemin résolu tel quel */
  }
  return process.platform === "win32" ? r.toLowerCase() : r;
}

/** Vérifie la source désignée par E2E_SOURCE_DB ; renvoie son chemin absolu, ou null si la variable est vide. */
function sourceVerifiee() {
  const source = process.env.E2E_SOURCE_DB;
  if (!source) return null;
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`E2E_SOURCE_DB introuvable (ou pas un fichier) : ${source}`);
  // La base e2e est effacée juste après : la désigner comme source la détruirait avant la copie.
  if (canonique(source) === canonique(DB_FILE)) throw new Error("E2E_SOURCE_DB désigne la base e2e elle-même : indiquez la base à copier.");
  return path.resolve(source);
}

(async () => {
  if (process.argv.includes("--exiger-source")) {
    if (!sourceVerifiee()) {
      console.error("[e2e] E2E_SOURCE_DB n'est pas défini : indiquez la base SQLite à copier (voir e2e/README.md, « Lancer sur une copie de la vraie base »).");
      process.exit(1);
    }
    return;
  }

  const source = sourceVerifiee();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const suffixe of ["", "-wal", "-shm", "-journal"]) fs.rmSync(DB_FILE + suffixe, { force: true });

  if (source) {
    const Database = require("better-sqlite3");
    const src = new Database(source, { readonly: true, fileMustExist: true });
    try {
      await src.backup(DB_FILE);
    } finally {
      src.close();
    }
    let appliquees = "?";
    const copie = new Database(DB_FILE, { readonly: true });
    try {
      appliquees = copie.prepare("select count(*) n from _prisma_migrations where finished_at is not null and rolled_back_at is null").get().n;
    } catch {
      /* base sans table de migrations : migrate deploy dira quoi faire */
    } finally {
      copie.close();
    }
    console.log(`[e2e] base copiée depuis ${source} (${appliquees} migration(s) déjà appliquée(s) ; les suivantes s'appliquent sur la copie)`);
  }

  const env = envE2E();
  const r = spawnSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy"], { cwd: ROOT, env, stdio: "inherit" });
  if (r.status !== 0) {
    if (source) console.error("[e2e] `prisma migrate deploy` a échoué sur la COPIE de la base (la source n'a pas été touchée).");
    process.exit(r.status ?? 1);
  }
  console.log(`[e2e] base prête : ${DB_FILE}`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
