/**
 * Seul point d'appel des routes de gestion des mots-clés (lot 1) pour l'écran « Vue d'ensemble ».
 *
 * CONTRAT SUPPOSÉ (écrit en parallèle par le lot 1, non documenté au moment de l'écriture) : si les routes réelles
 * diffèrent, ne corriger QUE ce fichier.
 *
 *   POST   /api/seo/<siteId>/mots-cles            corps { query, tags?: string[], page?: string | null }
 *          ajoute le mot-clé et le suit (statut TRACKED) ; réponse JSON libre.
 *   POST   /api/seo/<siteId>/mots-cles/import     corps { rows: { query, tags?: string[], page?: string | null }[] }
 *          ajoute et suit plusieurs mots-clés ; réponse JSON libre (le plafond est vérifié aussi côté serveur).
 *   PATCH  /api/seo/<siteId>/mots-cles/<keywordId> corps { status?: "TRACKED" | "PROPOSED" | "REJECTED", tags?: string[], page?: string | null }
 *   DELETE /api/seo/<siteId>/mots-cles/<keywordId>
 *          retire le mot-clé du suivi.
 *
 * Une réponse 404 ou 405 signifie « route absente » : on affiche un message clair au lieu de planter.
 */
import { ApiError, api } from "@/lib/api-client";
import type { ImportRow } from "@/lib/seo/rank-keywords-import";

export type KeywordStatus = "TRACKED" | "PROPOSED" | "REJECTED";

export interface KeywordPatch {
  status?: KeywordStatus;
  tags?: string[];
  page?: string | null;
}

export const UNAVAILABLE_MESSAGE = "La gestion des mots-clés n'est pas encore disponible sur ce serveur.";

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/mots-cles`;

/** Message d'erreur lisible : 404/405 = route absente. */
export function keywordsErrorMessage(err: unknown): string {
  if (err instanceof ApiError && (err.status === 404 || err.status === 405)) return UNAVAILABLE_MESSAGE;
  return err instanceof Error && err.message ? err.message : "L'opération a échoué. Réessayez dans un instant.";
}

export function addKeyword(siteId: string, body: { query: string; tags?: string[]; page?: string | null }): Promise<unknown> {
  return api(base(siteId), { method: "POST", body });
}

export function importKeywords(siteId: string, rows: ImportRow[]): Promise<unknown> {
  return api(`${base(siteId)}/import`, { method: "POST", body: { rows } });
}

export function patchKeyword(siteId: string, keywordId: string, patch: KeywordPatch): Promise<unknown> {
  return api(`${base(siteId)}/${encodeURIComponent(keywordId)}`, { method: "PATCH", body: patch });
}

export function deleteKeyword(siteId: string, keywordId: string): Promise<unknown> {
  return api(`${base(siteId)}/${encodeURIComponent(keywordId)}`, { method: "DELETE" });
}
