/**
 * Stockage des pièces jointes sur le disque, hors webroot. Nom aléatoire (192 bits), sous-dossier par mois, droits 0600.
 * `cheminStockage` (en base) est RELATIF au dossier racine ; toute résolution vérifie qu'elle reste dans la racine.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const FORME_CHEMIN = /^\d{4}-\d{2}\/[0-9a-f]{48}$/;

/** Chemin relatif neuf, ex. « 2026-12/9f3c…(48 hex) ». */
export function nouveauCheminRelatif(maintenant: Date): string {
  const mois = `${maintenant.getUTCFullYear()}-${String(maintenant.getUTCMonth() + 1).padStart(2, "0")}`;
  return `${mois}/${randomBytes(24).toString("hex")}`;
}

/** Chemin absolu d'un chemin relatif, ou `null` s'il n'a pas la forme attendue ou sort de la racine. */
export function resoudreChemin(racine: string, relatif: string): string | null {
  if (!FORME_CHEMIN.test(relatif)) return null;
  const absolu = path.resolve(racine, relatif);
  return absolu.startsWith(path.resolve(racine) + path.sep) ? absolu : null;
}

export async function ecrireFichier(racine: string, relatif: string, contenu: Buffer): Promise<void> {
  const absolu = resoudreChemin(racine, relatif);
  if (!absolu) throw new Error("Chemin de stockage invalide.");
  await mkdir(path.dirname(absolu), { recursive: true, mode: 0o700 });
  await writeFile(absolu, contenu, { mode: 0o600, flag: "wx" });
}

export async function lireFichier(racine: string, relatif: string): Promise<Buffer> {
  const absolu = resoudreChemin(racine, relatif);
  if (!absolu) throw new Error("Chemin de stockage invalide.");
  return readFile(absolu);
}

/** Supprime le fichier ; ne lève jamais (déjà absent = réussi). */
export async function supprimerFichier(racine: string, relatif: string): Promise<void> {
  const absolu = resoudreChemin(racine, relatif);
  if (absolu) await rm(absolu, { force: true }).catch(() => undefined);
}
