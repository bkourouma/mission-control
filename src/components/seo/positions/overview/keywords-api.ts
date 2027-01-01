/**
 * Seul point d'appel des routes de gestion des mots-clés pour l'écran « Vue d'ensemble » (et le bouton « Suivre » de
 * l'écart). Contrat réel du serveur (`src/app/api/seo/[siteId]/mots-cles/**`) :
 *
 *   POST   …/mots-cles                        { query, tags?, page?, city? } ou { items } -> 201 AddReport
 *   POST   …/mots-cles/import                 { content, filename?, tags?, city? } (analyse faite par le serveur) -> ImportReport
 *   POST   …/mots-cles/import                 { …, dryRun: true } -> ImportQuote (devis : rapport et coût, rien n'est écrit)
 *   POST   …/mots-cles/import-search-console  { days?, limit?, minImpressions?, tags? } -> { candidates, selected, report }
 *   POST   …/mots-cles/rattacher              rattache les mots-clés hérités -> AdoptReport
 *   GET    …/mots-cles/<keywordId>            le mot-clé, son lieu propre et le lieu du site
 *   PATCH  …/mots-cles/<keywordId>            { status?, tags?, page?, city? }  (city vide = lieu du site)
 *   DELETE …/mots-cles/<keywordId>            retrait (statut REJECTED, historique conservé)
 *
 * Les erreurs sont des JSON { error } en français (400/404/409), relayées par `ApiError.message`.
 */
import { plainServerMessage } from "@/components/seo/rank/plain-message";
import { ApiError, api } from "@/lib/api-client";
import type { AddCostEstimate } from "@/lib/seo/rank-cost-core";
import type { AddReport, AdoptReport, GscImportReport, ImportReport } from "@/lib/seo/site-keywords";
import { buildImportBody, type GscBody } from "./keywords-report";

export type KeywordStatus = "TRACKED" | "PROPOSED" | "REJECTED";

export interface KeywordPatch {
  status?: KeywordStatus;
  tags?: string[];
  page?: string | null;
  /** Ville (résolue par le serveur dans le pays du site) ; chaîne vide = retour au lieu du site. */
  city?: string | null;
}

/** Lieu propre d'un mot-clé (null = celui du site) et lieu du site. */
export interface KeywordPlaceDto {
  id: string;
  locationCode: number | null;
  locationLabel: string | null;
  siteLocationCode: number | null;
}

export const UNAVAILABLE_MESSAGE = "La gestion des mots-clés n'est pas encore disponible sur ce serveur.";
export const GENERIC_ERROR_MESSAGE = "L'opération a échoué. Réessayez dans un instant.";

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/mots-cles`;

/**
 * Message d'erreur lisible : celui du serveur (déjà en français). Seul un 405 (méthode absente) signale une fonction
 * indisponible ; un 404 porte un message métier (« Site introuvable. », « Mot-clé introuvable. »).
 */
export function keywordsErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 405) return UNAVAILABLE_MESSAGE;
  return err instanceof Error && err.message ? plainServerMessage(err.message) : GENERIC_ERROR_MESSAGE;
}

export function addKeyword(siteId: string, body: { query: string; tags?: string[]; page?: string | null; city?: string }): Promise<AddReport> {
  return api<AddReport>(base(siteId), { method: "POST", body });
}

/** Envoie le contenu brut du fichier : le serveur l'analyse (CSV/TXT) et répond par son rapport. */
export function importKeywordsFile(siteId: string, content: string, filename: string | undefined, tagsText: string, city?: string): Promise<ImportReport> {
  const cityName = city?.trim();
  return api<ImportReport>(`${base(siteId)}/import`, { method: "POST", body: { ...buildImportBody(content, filename, tagsText), ...(cityName ? { city: cityName } : {}) } });
}

/** Devis d'un import : le rapport tel qu'il serait et le coût des nouveaux mots-clés suivis (budget du mois lu à l'instant). */
export type ImportQuote = ImportReport & { dryRun: true; cost: AddCostEstimate };

/** Demande le devis d'un import (mêmes champs que l'import) : rien n'est écrit ni facturé. */
export function quoteKeywordsImport(siteId: string, content: string, filename: string | undefined, tagsText: string, city?: string, signal?: AbortSignal): Promise<ImportQuote> {
  const cityName = city?.trim();
  return api<ImportQuote>(`${base(siteId)}/import`, {
    method: "POST",
    body: { ...buildImportBody(content, filename, tagsText), ...(cityName ? { city: cityName } : {}), dryRun: true },
    signal,
  });
}

export function importFromSearchConsole(siteId: string, body: GscBody): Promise<GscImportReport> {
  return api<GscImportReport>(`${base(siteId)}/import-search-console`, { method: "POST", body });
}

export function adoptOrphans(siteId: string): Promise<AdoptReport> {
  return api<AdoptReport>(`${base(siteId)}/rattacher`, { method: "POST" });
}

export function getKeywordPlace(siteId: string, keywordId: string): Promise<KeywordPlaceDto> {
  return api<KeywordPlaceDto>(`${base(siteId)}/${encodeURIComponent(keywordId)}`);
}

export function patchKeyword(siteId: string, keywordId: string, patch: KeywordPatch): Promise<unknown> {
  return api(`${base(siteId)}/${encodeURIComponent(keywordId)}`, { method: "PATCH", body: patch });
}

export function deleteKeyword(siteId: string, keywordId: string): Promise<unknown> {
  return api(`${base(siteId)}/${encodeURIComponent(keywordId)}`, { method: "DELETE" });
}
