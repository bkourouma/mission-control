/**
 * Stockage des PDF de rapports sur le disque : `<base>/<siteId>/<runId>.pdf`.
 *
 * Base : variable `REPORTS_DIR` si définie, sinon `<dossier courant>/data/reports`. Les identifiants sont validés
 * (lettres, chiffres, tiret, soulignement) : aucun segment venu de l'extérieur ne peut sortir du dossier. La lecture et la
 * suppression refusent tout chemin hors du dossier de base, liens symboliques compris. L'écriture est atomique
 * (fichier temporaire puis renommage).
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Dossier de base des PDF (absolu). */
export function reportsBaseDir(): string {
  const configured = process.env.REPORTS_DIR?.trim();
  return resolve(configured ? configured : join(process.cwd(), "data", "reports"));
}

function assertId(value: string, what: string): void {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) throw new Error(`Identifiant de ${what} invalide.`);
}

/** Comparaison de chemins : insensible à la casse sous Windows. */
function normalizeForCompare(path: string): string {
  return process.platform === "win32" ? path.toLowerCase() : path;
}

function isInside(base: string, target: string): boolean {
  const b = normalizeForCompare(base);
  const t = normalizeForCompare(target);
  return t !== b && t.startsWith(b.endsWith(sep) ? b : b + sep);
}

/** Chemin absolu du PDF d'une exécution (identifiants validés). */
export function reportPdfPath(siteId: string, runId: string): string {
  assertId(siteId, "site");
  assertId(runId, "exécution");
  return join(reportsBaseDir(), siteId, `${runId}.pdf`);
}

/**
 * Chemin à lire ou supprimer : doit être absolu, dans le dossier de base et se terminer par `.pdf`. Renvoie null sinon.
 * Si le fichier existe, son chemin réel (liens symboliques résolus) doit rester dans le dossier de base réel.
 */
async function safePath(path: string): Promise<{ target: string; exists: boolean } | null> {
  if (typeof path !== "string" || path === "" || path.includes("\0") || !isAbsolute(path)) return null;
  const base = reportsBaseDir();
  const target = resolve(path);
  if (!isInside(base, target) || !target.toLowerCase().endsWith(".pdf")) return null;
  let realTarget: string;
  try {
    realTarget = await realpath(target);
  } catch {
    // Absent : rien à lire ; on a seulement vérifié que le chemin lexical est dans le dossier de base.
    return { target, exists: false };
  }
  let realBase: string;
  try {
    realBase = await realpath(base);
  } catch {
    return null;
  }
  if (!isInside(realBase, realTarget)) return null;
  return { target: realTarget, exists: true };
}

/** Écrit le PDF (écriture atomique) et renvoie son chemin absolu et sa taille. */
export async function writeReportPdf(siteId: string, runId: string, data: Buffer): Promise<{ path: string; bytes: number }> {
  const path = reportPdfPath(siteId, runId);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, data);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
  return { path, bytes: data.length };
}

/** Lit un PDF stocké ; null s'il n'existe plus. Lève une erreur si le chemin sort du dossier de base. */
export async function readReportPdf(path: string): Promise<Buffer | null> {
  const safe = await safePath(path);
  if (!safe) throw new Error("Chemin de PDF refusé.");
  if (!safe.exists) return null;
  try {
    if (!(await stat(safe.target)).isFile()) return null;
    return await readFile(safe.target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Supprime un PDF stocké ; ne lève pas s'il est absent. Lève une erreur si le chemin sort du dossier de base. */
export async function deleteReportPdf(path: string): Promise<void> {
  const safe = await safePath(path);
  if (!safe) throw new Error("Chemin de PDF refusé.");
  if (!safe.exists) return;
  await rm(safe.target, { force: true });
}
