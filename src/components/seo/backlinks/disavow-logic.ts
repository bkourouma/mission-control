/**
 * Logique pure de l'écran de désaveu : adresses d'API, cibles d'ajout, détection des lignes déjà dans la liste.
 * Testée dans disavow-logic.test.ts. Les adresses et domaines sont des DONNÉES non fiables : jamais du HTML.
 */
import { normalizeDomain } from "@/lib/dataforseo/domain";
import type { DisavowType } from "@/lib/seo/backlinks/disavow";
import type { DisavowEntry } from "@/lib/seo/backlinks/disavow-store";

export type { DisavowEntry };

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/backlinks/desaveu`;

export const disavowListUrl = (siteId: string): string => base(siteId);
export const disavowEntryUrl = (siteId: string, entryId: string): string => `${base(siteId)}/${encodeURIComponent(entryId)}`;
export const disavowFileUrl = (siteId: string): string => `${base(siteId)}/fichier`;
/** Page de gestion de la liste. */
export const disavowPageHref = (siteId: string): string => `/seo/${encodeURIComponent(siteId)}/backlinks/desaveu`;

/** Réponse de `GET …/desaveu`. */
export interface DisavowList {
  items: DisavowEntry[];
  total: number;
}

/** Ce qu'on propose de désavouer à partir d'une ligne d'un tableau. */
export type DisavowTarget =
  | { kind: "domain"; domain: string }
  | { kind: "link"; url: string; domain: string };

export interface DisavowChoice {
  type: DisavowType;
  value: string;
  label: string;
}

/** Choix proposés dans la boîte de dialogue : un domaine seul, ou (pour un lien) la page source ou tout son domaine. */
export function disavowChoices(target: DisavowTarget): DisavowChoice[] {
  if (target.kind === "domain") return [{ type: "domain", value: normalizeDomain(target.domain), label: "Tout le domaine" }];
  return [
    { type: "url", value: target.url, label: "Cette page seulement" },
    { type: "domain", value: normalizeDomain(target.domain), label: "Tout le domaine source" },
  ];
}

/** Ensembles de recherche rapide sur la liste (domaines normalisés, adresses telles quelles). */
export function disavowIndex(entries: readonly DisavowEntry[] | null | undefined): { domains: Set<string>; urls: Set<string> } {
  const domains = new Set<string>();
  const urls = new Set<string>();
  for (const e of entries ?? []) {
    if (e.type === "domain") domains.add(normalizeDomain(e.value));
    else urls.add(e.value);
  }
  return { domains, urls };
}

/** La ligne est-elle déjà couverte par la liste ? (domaine entier, ou page précise pour un lien) */
export function isInDisavow(index: ReturnType<typeof disavowIndex>, target: DisavowTarget): boolean {
  if (target.kind === "domain") return index.domains.has(normalizeDomain(target.domain));
  return index.urls.has(target.url) || index.domains.has(normalizeDomain(target.domain));
}


export function entryCountLabel(total: number): string {
  return `${total} entrée${total > 1 ? "s" : ""}`;
}
