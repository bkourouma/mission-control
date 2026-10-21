/**
 * Chemin de Chromium pour le rendu JavaScript de l'audit (lot 1). Aucun import de puppeteer ici : ce fichier est lu par
 * les routes d'API et le job, il doit rester léger.
 *
 * Règle : `AUDIT_CHROMIUM_PATH` vide ou absente vaut `/usr/bin/chromium` si ce fichier existe ; sinon le rendu est refusé
 * proprement (l'audit en HTML brut reste possible).
 */
import { existsSync } from "node:fs";

export const DEFAULT_CHROMIUM_PATH = "/usr/bin/chromium";

/** Message affiché quand le rendu JavaScript est demandé sans navigateur disponible. */
export const CHROMIUM_MISSING_MESSAGE =
  "Le rendu JavaScript est activé pour ce site, mais Chromium est introuvable sur ce serveur (variable AUDIT_CHROMIUM_PATH). Désactivez le rendu JavaScript dans les réglages d'audit, ou installez Chromium.";

/** Chemin exécutable de Chromium, ou null s'il n'y en a pas. `exists` est injectable pour les tests. */
export function resolveChromiumPath(env: Record<string, string | undefined> = process.env, exists: (path: string) => boolean = existsSync): string | null {
  const configured = env.AUDIT_CHROMIUM_PATH?.trim();
  const candidate = configured ? configured : DEFAULT_CHROMIUM_PATH;
  return exists(candidate) ? candidate : null;
}
