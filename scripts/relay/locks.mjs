/**
 * Verrous par fichier du relais : un fichier JSON par verrou, créé de façon atomique (flag « wx »).
 * Noms usuels : `repo-<owner>__<repo>` (run en cours), `cache-<owner>__<repo>` (cache git), `wt-<owner>__<repo>-<clé>` (worktree vivant).
 * Un verrou est périmé si son processus est mort, s'il dépasse la durée `staleMs` déclarée par son PORTEUR
 * (écrite dans le verrou ; à défaut, celle de l'acquéreur ; 0 = jamais par l'âge) ou s'il est illisible depuis plus de 60 s.
 * Aucune dépendance.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Un fichier de verrou illisible (écriture interrompue) est considéré comme périmé au bout de ce délai. */
const UNREADABLE_STALE_MS = 60_000;

/** Nom de fichier sûr : caractères hors [A-Za-z0-9_.-] remplacés par « _ », 150 caractères au plus. */
const safeLockName = (name) => String(name ?? "").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 150);

/** Le processus existe-t-il encore ? (EPERM : il existe mais n'est pas à nous ; ESRCH : disparu.) */
export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
}

const lockFile = (dir, name) => join(dir, `${safeLockName(name)}.lock`);

/** Contenu du verrou, ou null s'il est absent / illisible. */
export function readLock(dir, name) {
  try {
    const v = JSON.parse(readFileSync(lockFile(dir, name), "utf8"));
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** Le verrou décrit par `holder` (ou null si illisible, avec l'âge du fichier) est-il périmé ? */
function isStale(holder, ageMs, { now, staleMs, isAlive }) {
  if (!holder) return ageMs > UNREADABLE_STALE_MS;
  if (!isAlive(holder.pid)) return true;
  // La durée déclarée par le porteur prime : un acquéreur pressé ne reprend pas le verrou d'un run plus long.
  const limit = Number.isFinite(holder.staleMs) && holder.staleMs > 0 ? holder.staleMs : staleMs;
  return limit > 0 && Number.isFinite(holder.startedAt) && now() - holder.startedAt > limit;
}

const UNKNOWN_HOLDER = { pid: null, startedAt: null, token: null };

/**
 * Tente de prendre le verrou, sans attendre.
 * @returns {{acquired:true,path:string,token:string,release:()=>void}|{acquired:false,holder:object}}
 */
export function tryAcquire(dir, name, { pid = process.pid, now = Date.now, staleMs = 0, isAlive = isPidAlive, info = {} } = {}) {
  mkdirSync(dir, { recursive: true });
  const path = lockFile(dir, name);
  const token = randomBytes(8).toString("hex");
  const record = { ...info, pid, startedAt: now(), token, ...(staleMs > 0 ? { staleMs } : {}) };
  const won = () => ({
    acquired: true,
    path,
    token,
    release() {
      // Ne supprime que notre propre verrou (un autre a pu le reprendre après péremption).
      if (readLock(dir, name)?.token === token) rmSync(path, { force: true });
    },
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileSync(path, JSON.stringify(record), { flag: "wx" });
      return won();
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
    }
    const holder = readLock(dir, name);
    let ageMs;
    try {
      ageMs = Date.now() - statSync(path).mtimeMs;
    } catch {
      continue; // disparu entre-temps : on réessaie la création
    }
    if (!isStale(holder, ageMs, { now, staleMs, isAlive })) return { acquired: false, holder: holder ?? UNKNOWN_HOLDER };

    // Reprise atomique : renommer vers un nom unique (un seul rename réussit), puis recréer.
    const grave = `${path}.stale-${token}`;
    try {
      renameSync(path, grave);
    } catch {
      continue; // un autre a déjà repris ou supprimé : on regarde le nouvel état
    }
    let taken = null;
    try {
      taken = JSON.parse(readFileSync(grave, "utf8"));
    } catch {
      /* illisible */
    }
    if (holder && taken?.token !== holder.token) {
      // On a déplacé le verrou frais de quelqu'un d'autre : on le remet en place s'il n'y en a pas de nouveau.
      try {
        writeFileSync(path, JSON.stringify(taken), { flag: "wx" });
      } catch {
        /* un autre verrou a été posé entre-temps */
      }
    }
    rmSync(grave, { force: true });
  }
  return { acquired: false, holder: readLock(dir, name) ?? UNKNOWN_HOLDER };
}

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Prend le verrou en attendant au plus `waitMs` ms (attente mesurée par la somme des pauses : testable avec `sleep` injecté).
 * `onWait(holder, waitedMs)` peut être asynchrone ; s'il rend « abort », l'attente s'arrête.
 * @returns {Promise<object>} le résultat de tryAcquire, ou `{ acquired:false, holder, aborted:true }` si onWait a demandé l'arrêt.
 */
export async function acquire(dir, name, { waitMs = 0, pollMs = 1000, onWait, sleep = realSleep, ...opts } = {}) {
  let waited = 0;
  for (;;) {
    const r = tryAcquire(dir, name, opts);
    if (r.acquired || waited >= waitMs) return r;
    if ((await onWait?.(r.holder, waited)) === "abort") return { acquired: false, holder: r.holder, aborted: true };
    const step = Math.min(pollMs, waitMs - waited);
    await sleep(step);
    waited += step;
  }
}

/** Tous les verrous du dossier : [{ name, holder, stale }] (stale évalué avec `isAlive`). */
export function listLocks(dir, { isAlive = isPidAlive } = {}) {
  let files;
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".lock"));
  } catch {
    return [];
  }
  return files.sort().map((f) => {
    const name = f.slice(0, -".lock".length);
    const holder = readLock(dir, name);
    return { name, holder, stale: holder ? !isAlive(holder.pid) : true };
  });
}
