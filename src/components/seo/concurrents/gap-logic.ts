/** Logique pure de l'écart de mots-clés et du choix de domaines (testée dans gap-logic.test.ts). */
import { MAX_GAP_DOMAINS, type GapRow } from "@/lib/seo/competitors-types";
import type { KeywordGapCategory } from "@/lib/seo/rank-types";

export type GapFilter = KeywordGapCategory | "all";

/** Nombre maximal de concurrents dans une comparaison (le site occupe la première place). */
export const MAX_GAP_COMPETITORS_PICK = MAX_GAP_DOMAINS - 1;

/** Mot-clé comparé sans tenir compte de la casse ni des espaces multiples ou en bordure. */
export function normalizeQuery(query: string): string {
  return query.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Ensemble des mots-clés déjà suivis, normalisés. */
export function trackedSet(queries: readonly string[]): Set<string> {
  return new Set(queries.map(normalizeQuery).filter(Boolean));
}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/**
 * Validation légère d'un domaine saisi : « https://www.Exemple.com/page » → « exemple.com ».
 * Renvoie null si ce n'est pas une forme d'hôte (au moins un point, étiquettes correctes). Le serveur revalide.
 */
export function parseDomainInput(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (!value || /\s/.test(value)) return null;
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.split(/[/?#]/)[0] ?? "";
  value = value.replace(/^www\./, "").replace(/\.+$/, "");
  if (!value || value.length > 253 || value.includes("@") || value.includes(":")) return null;
  const labels = value.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (!TLD.test(labels[labels.length - 1] ?? "")) return null;
  return value;
}

export interface PickResult {
  list: string[];
  /** Message d'erreur à afficher (français), absent si tout va bien. */
  error?: string;
}

/** Coche ou décoche un concurrent ; refuse un ajout au-delà du maximum. */
export function toggleDomain(selected: readonly string[], domain: string, max: number = MAX_GAP_COMPETITORS_PICK): PickResult {
  if (selected.includes(domain)) return { list: selected.filter((d) => d !== domain) };
  if (selected.length >= max) return { list: [...selected], error: `Vous pouvez comparer ${max} concurrents au plus.` };
  return { list: [...selected, domain] };
}

/** Ajoute un domaine saisi librement (validé, sans doublon, différent du site, dans la limite). */
export function addFreeDomain(selected: readonly string[], input: string, siteDomain: string, max: number = MAX_GAP_COMPETITORS_PICK): PickResult {
  const domain = parseDomainInput(input);
  if (!domain) return { list: [...selected], error: "Ce domaine n'est pas valide (exemple : concurrent.com)." };
  if (domain === parseDomainInput(siteDomain)) return { list: [...selected], error: "Ce domaine est celui de votre site : il est déjà inclus." };
  if (selected.includes(domain)) return { list: [...selected], error: "Ce domaine est déjà dans la comparaison." };
  if (selected.length >= max) return { list: [...selected], error: `Vous pouvez comparer ${max} concurrents au plus.` };
  return { list: [...selected, domain] };
}

/** Paramètres de la requête GET de l'écart : `concurrents=a.com,b.com&limite=500`. */
export function gapQueryString(competitors: readonly string[], limit: number): string {
  const params = new URLSearchParams();
  params.set("concurrents", competitors.join(","));
  params.set("limite", String(limit));
  return params.toString();
}

/** Garde les lignes d'une catégorie (« all » garde tout). */
export function filterGapRows(rows: readonly GapRow[], filter: GapFilter): GapRow[] {
  return filter === "all" ? [...rows] : rows.filter((r) => r.categories.includes(filter));
}

export interface GapColumnSpec {
  key: string;
  header: string;
  /** Domaine concerné pour les colonnes de position, absent sinon. */
  domain?: string;
  kind: "keyword" | "volume" | "difficulty" | "intent" | "position" | "categories";
  isSite?: boolean;
}

/** Colonnes de l'écart : mot-clé, volume, difficulté, intention, position du site, un concurrent par colonne, catégories. */
export function buildGapColumnSpecs(site: string, competitors: readonly string[]): GapColumnSpec[] {
  return [
    { key: "keyword", header: "Mot-clé", kind: "keyword" },
    { key: "volume", header: "Volume", kind: "volume" },
    { key: "difficulty", header: "Difficulté", kind: "difficulty" },
    { key: "intent", header: "Intention", kind: "intent" },
    { key: `pos:${site}`, header: `${site} (vous)`, kind: "position", domain: site, isSite: true },
    ...competitors.map((domain): GapColumnSpec => ({ key: `pos:${domain}`, header: domain, kind: "position", domain })),
    { key: "categories", header: "Catégories", kind: "categories" },
  ];
}

/** « 500 mots-clés sur 18 240 (les plus recherchés) » ; sans total connu, on compare à la taille demandée. */
export function coverageSentence(returned: number, limit: number, total: number | null): string {
  const nf = new Intl.NumberFormat("fr-FR");
  const of = total !== null && total >= returned ? total : Math.max(limit, returned);
  return `${nf.format(returned)} mot${returned > 1 ? "s" : ""}-clé${returned > 1 ? "s" : ""} sur ${nf.format(of)} (les plus recherchés)`;
}
