// Prépare la base SQLite dédiée AVANT le démarrage du serveur (appelé par la commande du webServer).
//  - base vide + `prisma migrate deploy` par défaut ;
//  - si E2E_SOURCE_DB est défini : copie cohérente (API .backup() de better-sqlite3, WAL inclus) puis migrate deploy
//    sur la COPIE. La source n'est ouverte qu'en lecture seule, le temps de la copie ; elle n'est jamais migrée.
//
// Arguments (facultatifs, dans n'importe quel ordre) :
//  - `<nom>.db` : nom du fichier de base dans e2e/.data (défaut e2e.db), ex. `node e2e/prepare-db.cjs e2e-auth.db`
//    (config d'authentification playwright.auth.config.ts, qui vide E2E_SOURCE_DB : jamais de copie pour elle) ;
//  - `--exiger-source` : vérifie seulement que E2E_SOURCE_DB est défini, lisible et distinct de la base cible
//    (script `npm run test:e2e:reel`), sans rien copier ni effacer.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { DATA_DIR, ROOT, envE2E, DB_FILE: DB_DEFAUT } = require("./env.cjs");

const DRAPEAUX = new Set(["--exiger-source"]);

/** Analyse les arguments : drapeaux connus et au plus un nom de base, dans n'importe quel ordre. */
function lireArguments(argv) {
  const drapeaux = new Set();
  let nomBase = null;
  for (const arg of argv) {
    if (arg.startsWith("-")) {
      if (!DRAPEAUX.has(arg)) throw new Error(`Option inconnue : ${arg} (options : ${[...DRAPEAUX].join(", ")})`);
      drapeaux.add(arg);
    } else if (nomBase !== null) {
      throw new Error(`Un seul nom de base est accepté (reçu : ${nomBase} et ${arg})`);
    } else {
      // Nom simple dans e2e/.data : pas de dossier, pas de « .. », extension .db obligatoire.
      if (path.basename(arg) !== arg || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.db$/.test(arg)) throw new Error(`Nom de base invalide : ${arg}`);
      nomBase = arg;
    }
  }
  return { exigerSource: drapeaux.has("--exiger-source"), dbFile: nomBase ? path.join(DATA_DIR, nomBase) : DB_DEFAUT };
}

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
function sourceVerifiee(dbFile) {
  const source = process.env.E2E_SOURCE_DB;
  if (!source) return null;
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`E2E_SOURCE_DB introuvable (ou pas un fichier) : ${source}`);
  // La base cible est effacée juste après : la désigner comme source la détruirait avant la copie.
  if (canonique(source) === canonique(dbFile)) throw new Error(`E2E_SOURCE_DB désigne la base cible elle-même (${dbFile}) : indiquez la base à copier.`);
  return path.resolve(source);
}

(async () => {
  const { exigerSource, dbFile } = lireArguments(process.argv.slice(2));

  if (exigerSource) {
    if (!sourceVerifiee(dbFile)) {
      console.error("[e2e] E2E_SOURCE_DB n'est pas défini : indiquez la base SQLite à copier (voir e2e/README.md, « Lancer sur une copie de la vraie base »).");
      process.exit(1);
    }
    return;
  }

  const source = sourceVerifiee(dbFile);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const suffixe of ["", "-wal", "-shm", "-journal"]) fs.rmSync(dbFile + suffixe, { force: true });

  if (source) {
    const Database = require("better-sqlite3");
    const src = new Database(source, { readonly: true, fileMustExist: true });
    try {
      await src.backup(dbFile);
    } finally {
      src.close();
    }
    let appliquees = "?";
    const copie = new Database(dbFile, { readonly: true });
    try {
      appliquees = copie.prepare("select count(*) n from _prisma_migrations where finished_at is not null and rolled_back_at is null").get().n;
    } catch {
      /* base sans table de migrations : migrate deploy dira quoi faire */
    } finally {
      copie.close();
    }
    console.log(`[e2e] base copiée depuis ${source} (${appliquees} migration(s) déjà appliquée(s) ; les suivantes s'appliquent sur la copie)`);
  }

  const env = envE2E({ dbFile });
  const r = spawnSync(process.execPath, [require.resolve("prisma/build/index.js"), "migrate", "deploy"], { cwd: ROOT, env, stdio: "inherit" });
  if (r.status !== 0) {
    if (source) console.error("[e2e] `prisma migrate deploy` a échoué sur la COPIE de la base (la source n'a pas été touchée).");
    process.exit(r.status ?? 1);
  }
  console.log(`[e2e] base prête : ${dbFile}`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
