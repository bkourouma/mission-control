/** Logique pure de l'écart de mots-clés et du choix de domaines (testée dans gap-logic.test.ts). */
import { MAX_GAP_DOMAINS, type GapData, type GapDomainCoverage, type GapRow, type LabsEnvelope } from "@/lib/seo/competitors-types";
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

const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);

/**
 * Phrase de couverture d'un écart :
 *  - Labs avec couverture par domaine : « 184 mots-clés comparés : jusqu'à 500 mots-clés classés par domaine (les plus recherchés) » ;
 *  - relevés : « 12 mots-clés suivis comparés sur 15 relevés » ;
 *  - ancien format : `coverageSentence`.
 */
export function gapCoverageSentence(data: Pick<GapData, "returned" | "limit" | "total" | "source" | "coverage">): string {
  const nf = new Intl.NumberFormat("fr-FR");
  const n = data.returned;
  if (data.source === "releves") {
    return `${nf.format(n)} ${plural(n, "mot-clé suivi comparé", "mots-clés suivis comparés")} sur ${nf.format(data.limit)} ${plural(data.limit, "relevé", "relevés")}`;
  }
  if (data.coverage) {
    return `${nf.format(n)} ${plural(n, "mot-clé comparé", "mots-clés comparés")} : jusqu'à ${nf.format(data.limit)} mots-clés classés par domaine (les plus recherchés)`;
  }
  return coverageSentence(data.returned, data.limit, data.total);
}

/**
 * Remarques de couverture par domaine (écart Labs) : domaines sans aucun mot-clé connu de Labs, et domaines dont la liste
 * est coupée (une case vide peut alors cacher une position au-delà). Liste vide si rien à signaler.
 */
export function coverageNotes(coverage: readonly GapDomainCoverage[] | undefined): string[] {
  if (!coverage) return [];
  const nf = new Intl.NumberFormat("fr-FR");
  const notes: string[] = [];
  const empty = coverage.filter((c) => c.returned === 0).map((c) => c.domain);
  if (empty.length > 0) {
    notes.push(
      `DataForSEO Labs ne connaît aucun mot-clé classé pour ${empty.join(", ")} dans ce pays et cette langue : ${plural(empty.length, "ce domaine apparaît", "ces domaines apparaissent")} « non classé${plural(empty.length, "", "s")} » partout.`,
    );
  }
  for (const c of coverage) {
    if (c.returned > 0 && c.truncated) {
      const of = c.total !== null ? ` sur ${nf.format(c.total)}` : "";
      notes.push(`${c.domain} : seuls ses ${nf.format(c.returned)} mots-clés les plus recherchés${of} sont comparés ; une case vide peut cacher une position au-delà.`);
    }
  }
  return notes;
}

/** En dessous de ce nombre de mots-clés comparés, l'écart Labs est jugé « presque vide » (couverture trop mince du pays). */
export const GAP_ALMOST_EMPTY_THRESHOLD = 10;

/**
 * Écart Labs « presque vide » : moins de GAP_ALMOST_EMPTY_THRESHOLD mots-clés comparés, ou Labs ne connaît aucun mot-clé
 * classé pour le site lui-même (les positions du site seraient « non classé » partout, même avec beaucoup de lignes).
 */
export function isLabsGapAlmostEmpty(data: Pick<GapData, "rows" | "site" | "coverage"> | null): boolean {
  if (data === null) return false;
  if (data.rows.length < GAP_ALMOST_EMPTY_THRESHOLD) return true;
  return (data.coverage ?? []).some((c) => c.domain === data.site && c.returned === 0);
}

/**
 * Proposer l'écart gratuit sur les relevés ? Oui quand l'écart Labs est impossible pour ce pays ou cette langue, quand
 * il a échoué, quand il ne peut pas être lancé faute de données (plafond atteint, identifiants absents), ou quand il est
 * vide ou presque vide (couverture Labs trop mince). Le résultat Labs reste affiché : le repli est proposé à côté.
 */
export function shouldOfferSerpFallback(envelope: Pick<LabsEnvelope<GapData>, "status" | "data"> | null, error: string | null): boolean {
  if (error) return true;
  if (!envelope) return false;
  if (envelope.status === "unsupported_location") return true;
  if ((envelope.status === "cap_reached" || envelope.status === "not_configured") && envelope.data === null) return true;
  return isLabsGapAlmostEmpty(envelope.data);
}

/** Phrase courte expliquant pourquoi le repli est proposé à côté d'un écart Labs presque vide ; chaîne vide sinon. */
export function serpFallbackReasonSentence(envelope: Pick<LabsEnvelope<GapData>, "data"> | null): string {
  if (!envelope || !isLabsGapAlmostEmpty(envelope.data)) return "";
  return "DataForSEO Labs a peu de données pour ce pays et cette langue : l'écart ci-dessus est très limité. Cette solution gratuite complète le résultat sans le remplacer.";
}

/** Paramètres de la requête GET de l'écart gratuit : `concurrents=a.com,b.com`. */
export function serpGapQueryString(competitors: readonly string[]): string {
  const params = new URLSearchParams();
  params.set("concurrents", competitors.join(","));
  return params.toString();
}

const WEEK_DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

/** « Relevés de la semaine du 30 novembre 2026 (mobile), positions lues jusqu'à la 100e. » */
export function serpGapSourceSentence(report: { latestWeek: string | null; device: string; depth: number }): string {
  const device = report.device === "desktop" ? "ordinateur" : "mobile";
  const day = report.latestWeek ? new Date(`${report.latestWeek}T12:00:00Z`) : null;
  const when = day && !Number.isNaN(day.getTime()) ? `Relevés de la semaine du ${WEEK_DAY.format(day)}` : "Derniers relevés";
  return `${when} (${device}), positions lues jusqu'à la ${report.depth}e.`;
}

/** « 500 mots-clés sur 18 240 (les plus recherchés) » ; sans total connu, on compare à la taille demandée. */
export function coverageSentence(returned: number, limit: number, total: number | null): string {
  const nf = new Intl.NumberFormat("fr-FR");
  const of = total !== null && total >= returned ? total : Math.max(limit, returned);
  return `${nf.format(returned)} mot${returned > 1 ? "s" : ""}-clé${returned > 1 ? "s" : ""} sur ${nf.format(of)} (les plus recherchés)`;
}
