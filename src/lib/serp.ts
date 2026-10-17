/**
 * Mots-clés objectifs et concurrents — types partagés et calculs purs (aucun réseau ni variable d'environnement :
 * importable côté navigateur). La lecture de Google (Serper.dev) est dans `serper.ts`, la base dans `seo-keywords.ts`.
 *
 * Search Console ne dit que NOS positions ; pour savoir qui occupe la 1re page, on relève chaque semaine la page de
 * résultats Google (Côte d'Ivoire, en français) de chaque mot-clé objectif, et on en tire la « part de visibilité » de
 * chaque domaine.
 */
import { normalizeHost } from "@/lib/search";

export const SERP_COUNTRY = "ci";
export const SERP_LANGUAGE = "fr";
export const SERP_COUNTRY_LABEL = "Côte d'Ivoire";
/** L'objectif : 10 mots-clés sur lesquels être bien placé. */
export const MAX_TRACKED = 10;
export const CHECK_EVERY_DAYS = 7;
export const QUERY_MAX = 120;

export type KeywordStatus = "PROPOSED" | "TRACKED" | "REJECTED";

export interface SerpResult {
  position: number;
  domain: string;
  url: string;
  title: string;
}

/** « Logiciel  Gestion  Immobilière » → « logiciel gestion immobilière » (une même recherche n'est enregistrée qu'une fois). */
export function normalizeQuery(query: string): string {
  return query.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ").slice(0, QUERY_MAX);
}

/** Domaine affiché d'une adresse : « https://www.exemple.com/a » → « exemple.com ». */
export function domainOf(url: string): string {
  try {
    return normalizeHost(new URL(url).hostname);
  } catch {
    return "";
  }
}

/** Résultats naturels d'une réponse Serper (`organic`), dans l'ordre, au plus 10. Ce qui est illisible est ignoré. */
export function parseSerper(json: unknown): SerpResult[] {
  const organic = (json as { organic?: unknown })?.organic;
  if (!Array.isArray(organic)) return [];
  const out: SerpResult[] = [];
  for (const raw of organic) {
    const r = raw as { link?: unknown; title?: unknown; position?: unknown };
    if (typeof r?.link !== "string") continue;
    const domain = domainOf(r.link);
    if (!domain) continue;
    const position = typeof r.position === "number" && r.position > 0 ? Math.round(r.position) : out.length + 1;
    out.push({ position, domain, url: r.link.slice(0, 500), title: typeof r.title === "string" ? r.title.slice(0, 300) : "" });
  }
  return out.sort((a, b) => a.position - b.position).slice(0, 10);
}

/** Le domaine est-il celui du site (ou l'un de ses sous-domaines : blog.exemple.com compte pour exemple.com) ? */
export function isOwnDomain(domain: string, siteDomain: string): boolean {
  const site = normalizeHost(siteDomain);
  const d = normalizeHost(domain);
  return !!site && (d === site || d.endsWith(`.${site}`));
}

/** Meilleur résultat du site dans la page ; null = absent de la 1re page. */
export function ownResult(results: SerpResult[], siteDomain: string): SerpResult | null {
  return results.find((r) => isOwnDomain(r.domain, siteDomain)) ?? null;
}

/**
 * Part des clics qu'obtient en moyenne chaque position de la 1re page (ordre de grandeur des études de taux de clic).
 * Être 1er rapporte bien plus qu'être 8e : la visibilité en tient compte au lieu de compter les présences.
 */
const CTR = [0.28, 0.15, 0.11, 0.08, 0.06, 0.05, 0.04, 0.03, 0.025, 0.02];
export const ctrOf = (position: number | null | undefined): number => (position && position >= 1 && position <= CTR.length ? CTR[Math.round(position) - 1] : 0);

/** Un relevé d'un mot-clé, tel que les calculs le voient. */
export interface Snapshot {
  query: string;
  checkedAt: string;
  results: SerpResult[];
}

/** Meilleure position de chaque domaine dans une page de résultats (un domaine présent deux fois ne compte qu'une fois). */
function bestByDomain(results: SerpResult[], siteDomain: string): Map<string, number> {
  const best = new Map<string, number>();
  for (const r of results) {
    const key = isOwnDomain(r.domain, siteDomain) ? normalizeHost(siteDomain) : r.domain;
    const cur = best.get(key);
    if (cur === undefined || r.position < cur) best.set(key, r.position);
  }
  return best;
}

/**
 * Part de visibilité d'un domaine, en % : 100 = 1er sur TOUS les mots-clés relevés, 0 = absent de toutes les 1res pages.
 * Somme des taux de clic de ses positions, rapportée à ce que donnerait la 1re place partout.
 */
export function visibility(positions: (number | null)[], keywordCount: number): number {
  if (keywordCount <= 0) return 0;
  const sum = positions.reduce<number>((s, p) => s + ctrOf(p), 0);
  return Math.round((sum / (keywordCount * CTR[0])) * 1000) / 10;
}

export interface CompetitorStat {
  domain: string;
  /** C'est le site lui-même. */
  self: boolean;
  /** Mots-clés objectifs où le domaine est en 1re page. */
  keywords: number;
  /** Mots-clés où il est dans le top 3. */
  top3: number;
  /** Position moyenne là où il apparaît. */
  avgPosition: number | null;
  visibility: number;
  /** Écart de visibilité (en points) depuis le relevé précédent, sur les mêmes mots-clés ; null = pas encore de relevé précédent. */
  change: number | null;
  /** Une page représentative (sa meilleure position). */
  bestUrl: string | null;
}

/**
 * Classement des domaines présents sur les 1res pages des mots-clés objectifs, du plus visible au moins visible.
 * `previous` = relevé précédent de chaque mot-clé (même requête) : sert à dire qui monte et qui descend.
 */
export function competitorStats(latest: Snapshot[], previous: Snapshot[], siteDomain: string, limit = 12): CompetitorStat[] {
  const self = normalizeHost(siteDomain);
  const n = latest.length;
  const positions = new Map<string, (number | null)[]>();
  const bestUrl = new Map<string, { url: string; position: number }>();
  latest.forEach((snap, i) => {
    for (const [domain, position] of bestByDomain(snap.results, siteDomain)) {
      if (!positions.has(domain)) positions.set(domain, new Array(n).fill(null));
      positions.get(domain)![i] = position;
      const url = snap.results.find((r) => r.position === position)?.url;
      const cur = bestUrl.get(domain);
      if (url && (!cur || position < cur.position)) bestUrl.set(domain, { url, position });
    }
  });
  if (self && !positions.has(self) && n > 0) positions.set(self, new Array(n).fill(null));

  // Tendance : les deux relevés comparés sur les MÊMES mots-clés (un mot-clé ajouté cette semaine ne fausse pas l'écart).
  const prevByQuery = new Map(previous.map((s) => [s.query, s]));
  const comparable = latest.filter((s) => prevByQuery.has(s.query));
  const change = (domain: string): number | null => {
    if (!comparable.length) return null;
    const now = visibility(comparable.map((s) => bestByDomain(s.results, siteDomain).get(domain) ?? null), comparable.length);
    const before = visibility(comparable.map((s) => bestByDomain(prevByQuery.get(s.query)!.results, siteDomain).get(domain) ?? null), comparable.length);
    return Math.round((now - before) * 10) / 10;
  };

  const stats = [...positions].map(([domain, pos]): CompetitorStat => {
    const present = pos.filter((p): p is number => p !== null);
    return {
      domain,
      self: domain === self,
      keywords: present.length,
      top3: present.filter((p) => p <= 3).length,
      avgPosition: present.length ? Math.round((present.reduce((a, b) => a + b, 0) / present.length) * 10) / 10 : null,
      visibility: visibility(pos, n),
      change: change(domain),
      bestUrl: bestUrl.get(domain)?.url ?? null,
    };
  });
  const order = (a: CompetitorStat, b: CompetitorStat) => b.visibility - a.visibility || b.keywords - a.keywords || a.domain.localeCompare(b.domain);
  const others = stats.filter((s) => !s.self).sort(order).slice(0, limit);
  const mine = stats.find((s) => s.self);
  return (mine ? [...others, mine] : others).sort(order);
}

/** Lundi (AAAA-MM-JJ, UTC) de la semaine d'une date : les relevés se regroupent par semaine. */
export function weekOf(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // lundi = 0
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

export interface VisibilityPoint {
  week: string;
  /** Nombre de mots-clés relevés cette semaine-là. */
  keywords: number;
  /** domaine → part de visibilité (%) cette semaine-là. */
  values: Record<string, number>;
}

/**
 * Part de visibilité semaine par semaine pour quelques domaines (le site + les principaux concurrents).
 * Pour chaque mot-clé, on garde le dernier relevé de la semaine.
 */
export function visibilitySeries(snapshots: Snapshot[], domains: string[], siteDomain: string): VisibilityPoint[] {
  const byWeek = new Map<string, Map<string, Snapshot>>();
  for (const s of snapshots) {
    const week = weekOf(s.checkedAt);
    if (!byWeek.has(week)) byWeek.set(week, new Map());
    const cur = byWeek.get(week)!.get(s.query);
    if (!cur || cur.checkedAt < s.checkedAt) byWeek.get(week)!.set(s.query, s);
  }
  return [...byWeek]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, snaps]) => {
      const list = [...snaps.values()];
      const best = list.map((s) => bestByDomain(s.results, siteDomain));
      return { week, keywords: list.length, values: Object.fromEntries(domains.map((d) => [d, visibility(best.map((b) => b.get(d) ?? null), list.length)])) };
    });
}

// ── Réponses de l'API ─────────────────────────────────────────

export interface KeywordCheckDto {
  checkedAt: string;
  ownPosition: number | null;
  ownUrl: string | null;
}

export interface KeywordTargetDto {
  id: string;
  query: string;
  status: KeywordStatus;
  reason: string | null;
  page: string | null;
  createdAt: string;
  /** Dernier relevé (top 10 complet) ; null = pas encore relevé. */
  latest: (KeywordCheckDto & { results: SerpResult[] }) | null;
  /** Relevé d'avant (pour la flèche de tendance). */
  previous: KeywordCheckDto | null;
  /** Relevés successifs, du plus ancien au plus récent. */
  history: KeywordCheckDto[];
}

export interface KeywordsDto {
  /** La clé Serper est-elle renseignée (sinon : pas de relevé, et on explique quoi faire) ? */
  configured: boolean;
  country: string;
  countryLabel: string;
  maxTracked: number;
  checkEveryDays: number;
  domain: string;
  tracked: KeywordTargetDto[];
  proposed: KeywordTargetDto[];
  rejected: { id: string; query: string }[];
  competitors: CompetitorStat[];
  series: VisibilityPoint[];
  /** Domaines tracés dans `series` (le site d'abord). */
  seriesDomains: string[];
  lastCheckAt: string | null;
}

/** Places gagnées entre deux relevés (positif = monté). Absent → présent compte comme une entrée en 1re page. */
export function checkTrend(latest: number | null | undefined, previous: number | null | undefined): "up" | "down" | "same" | "entered" | "left" | null {
  if (latest === undefined || previous === undefined) return null;
  if (latest === null && previous === null) return "same";
  if (previous === null) return "entered";
  if (latest === null) return "left";
  return latest < previous ? "up" : latest > previous ? "down" : "same";
}

/** Le relevé d'un mot-clé est-il dû ? (jamais relevé, ou dernier relevé plus vieux que la période, à une heure près) */
export function isDue(lastCheckedAt: Date | null, now: number, everyDays = CHECK_EVERY_DAYS): boolean {
  return !lastCheckedAt || now - lastCheckedAt.getTime() >= everyDays * 86_400_000 - 3_600_000;
}
