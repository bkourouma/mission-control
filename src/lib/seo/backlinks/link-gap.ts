/**
 * Écart de liens avec les concurrents (« link gap ») : calculs PURS (aucun accès réseau ni base), importables côté
 * navigateur ET côté serveur.
 *
 * Définition : un domaine source fait partie de l'écart s'il fait un lien vers AU MOINS UN concurrent suivi mais PAS vers
 * le site. DataForSEO (`/backlinks/domain_intersection/live`) renvoie les domaines qui lient TOUTES les cibles demandées :
 * on fait donc UN appel par concurrent (cible = le concurrent, domaine exclu = le site), puis on fusionne ici les réponses.
 * Ce sont des sites à démarcher : ils parlent déjà de votre secteur.
 *
 * Tri : nombre de concurrents liés décroissant, puis autorité décroissante (rang DataForSEO, inconnue en dernier), puis
 * domaine. Une donnée inconnue vaut null (jamais 0). L'autorité 0-100 est le rang 0-1000 divisé par 10 : une estimation.
 * Forme de réponse DataForSEO à confirmer au premier appel réel.
 */
import type { LinkGapSourceItem } from "@/lib/dataforseo/backlinks-intersection-parse";
import type { BacklinksList } from "@/lib/dataforseo/backlinks-types";
import { estimateBacklinksCost, roundUsd } from "@/lib/dataforseo/config";
import { hostMatchesDomain, normalizeDomain } from "@/lib/dataforseo/domain";
import { CSV_BOM, csvCell, type CellValue } from "@/components/seo/ui/data-table-logic";
import { authorityFromRank } from "./authority";
import { MAX_COMPARED_COMPETITORS, type SurveyQuote, type SurveyQuoteLine } from "./types";

export type { LinkGapSourceItem };

// ─────────────────────────────────────────────────────────────
// Constantes
// ─────────────────────────────────────────────────────────────

/**
 * Domaines sources demandés par concurrent (1 appel facturé par concurrent : 0,02 $ + 500 x 0,00003 $ = 0,035 $).
 * Choix prudent : les 500 domaines les mieux classés suffisent à démarcher ; à relever si le besoin est confirmé.
 */
export const LINK_GAP_LIMIT_PER_COMPETITOR = 500;

/** Concurrents analysés au plus (limite des concurrents suivis du site). */
export const LINK_GAP_MAX_COMPETITORS = MAX_COMPARED_COMPETITORS;

/** Valeur de `SeoLabsCache.kind` des réponses par concurrent (validité 30 jours, comme les autres appels DataForSEO). */
export const LINK_GAP_CACHE_KIND = "bl_link_gap";

/** Mention affichée tant que la forme de réponse n'a pas été vérifiée sur un appel réel. */
export const LINK_GAP_SHAPE_NOTE = "Forme de réponse DataForSEO à confirmer au premier appel réel.";

/** Clé de cache d'un concurrent : `<concurrent>|-<site>|<limite>` (le « - » marque le domaine exclu). */
export function linkGapCacheTarget(competitor: string, siteDomain: string, limit: number = LINK_GAP_LIMIT_PER_COMPETITOR): string {
  return `${normalizeDomain(competitor)}|-${normalizeDomain(siteDomain)}|${limit}`;
}

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

/** Une ligne de l'écart de liens : un domaine source à démarcher. */
export interface LinkGapRow {
  /** Domaine source, normalisé. */
  domain: string;
  /** Concurrents vers lesquels il fait un lien, dans l'ordre des concurrents suivis. */
  competitors: string[];
  competitorCount: number;
  /** Rang DataForSEO (0-1000), null si inconnu. */
  rank: number | null;
  /** Autorité 0-100 (rang / 10, estimation), null si inconnue. */
  authority: number | null;
  /** Score de spam du fournisseur (0-100, le plus élevé reçu), null si absent. */
  spamScore: number | null;
  /** Liens vers les concurrents (somme des valeurs connues), null si toutes sont inconnues. */
  backlinks: number | null;
  /** Première apparition la plus ancienne d'un lien vers un concurrent (ISO), null si inconnue. */
  firstSeen: string | null;
}

/** Réponse d'un concurrent, telle que gardée en cache. */
export interface CompetitorGapResult {
  competitor: string;
  data: BacklinksList<LinkGapSourceItem>;
  /** Date de collecte (ISO). */
  collectedAt: string;
}

/** État d'un concurrent dans l'analyse. */
export interface LinkGapCompetitorState {
  domain: string;
  /** Date de collecte des données en cache (ISO), null = pas encore analysé. */
  collectedAt: string | null;
  /** Domaines sources reçus (null = pas encore analysé). */
  received: number | null;
  /** Total annoncé par DataForSEO (null = pas encore analysé). */
  total: number | null;
  /** true = DataForSEO en a davantage que ceux reçus (seuls les mieux classés sont gardés). */
  truncated: boolean;
}

export interface LinkGapData {
  /** Triées (voir l'en-tête du module). */
  rows: LinkGapRow[];
  competitors: LinkGapCompetitorState[];
  /** Concurrents sans donnée (pas encore analysés). */
  missing: string[];
}

export type LinkGapStatus = "ready" | "needs_call" | "not_configured" | "cap_reached" | "no_competitors";

/** `GET` et `POST /api/seo/:siteId/backlinks/ecart-liens`. */
export interface LinkGapEnvelope {
  status: LinkGapStatus;
  /** null = aucun concurrent n'a encore de donnée. */
  data: LinkGapData | null;
  /** Devis : une ligne par concurrent (une ligne en cache coûte 0 $). */
  quote: SurveyQuote;
  /** Date de collecte la plus ANCIENNE des données affichées (ISO), null sans donnée. */
  collectedAt: string | null;
}

/** Réponse de `POST …/ecart-liens` : l'enveloppe à jour et la dépense réelle de ce lancement. */
export interface LinkGapRunResult extends LinkGapEnvelope {
  /** Dépense réelle de ce lancement (0 = tout venait du cache). */
  costUsd: number;
}

// ─────────────────────────────────────────────────────────────
// Concurrents
// ─────────────────────────────────────────────────────────────

/** Concurrents analysés : normalisés, sans doublon, sans le site ni ses sous-domaines, `LINK_GAP_MAX_COMPETITORS` au plus. */
export function linkGapCompetitors(rawDomains: readonly string[], siteDomain: string): string[] {
  const own = normalizeDomain(siteDomain);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawDomains) {
    const d = normalizeDomain(raw);
    if (!d || seen.has(d) || (own && hostMatchesDomain(d, own))) continue;
    seen.add(d);
    out.push(d);
  }
  return out.slice(0, LINK_GAP_MAX_COMPETITORS);
}

// ─────────────────────────────────────────────────────────────
// Fusion et tri
// ─────────────────────────────────────────────────────────────

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

function maxKnown(a: number | null, b: number | null): number | null {
  if (!finite(a)) return finite(b) ? b : null;
  if (!finite(b)) return a;
  return Math.max(a, b);
}

function sumKnown(a: number | null, b: number | null): number | null {
  if (!finite(a)) return finite(b) ? b : null;
  if (!finite(b)) return a;
  return a + b;
}

function earliest(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a <= b ? a : b;
}

/** Ordre : concurrents liés desc, rang desc (inconnu en dernier), domaine asc. */
export function compareLinkGapRows(a: LinkGapRow, b: LinkGapRow): number {
  if (a.competitorCount !== b.competitorCount) return b.competitorCount - a.competitorCount;
  const ra = finite(a.rank) ? a.rank : null;
  const rb = finite(b.rank) ? b.rank : null;
  if (ra !== rb) {
    if (ra === null) return 1;
    if (rb === null) return -1;
    return rb - ra;
  }
  return a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0;
}

/**
 * Fusionne les réponses par concurrent : pour chaque domaine source, la liste des concurrents qu'il lie. Le site, ses
 * sous-domaines et les concurrents eux-mêmes ne sont jamais proposés comme domaines sources.
 */
export function mergeLinkGap(results: readonly CompetitorGapResult[], siteDomain: string, competitorOrder?: readonly string[]): LinkGapRow[] {
  const own = normalizeDomain(siteDomain);
  const order = competitorOrder ?? results.map((r) => r.competitor);
  const rank = new Map(order.map((c, i) => [normalizeDomain(c), i]));
  const allCompetitors = [...new Set([...order, ...results.map((r) => r.competitor)].map((c) => normalizeDomain(c)).filter(Boolean))];
  const excluded = (domain: string) => (own !== "" && hostMatchesDomain(domain, own)) || allCompetitors.some((c) => hostMatchesDomain(domain, c));
  const rows = new Map<string, LinkGapRow>();

  for (const result of results) {
    const competitor = normalizeDomain(result.competitor);
    if (!competitor) continue;
    for (const item of result.data.items) {
      const domain = normalizeDomain(item.domain);
      if (!domain || excluded(domain)) continue;
      const row = rows.get(domain);
      if (!row) {
        rows.set(domain, {
          domain,
          competitors: [competitor],
          competitorCount: 1,
          rank: finite(item.rank) ? item.rank : null,
          authority: null,
          spamScore: finite(item.spamScore) ? item.spamScore : null,
          backlinks: finite(item.backlinks) ? item.backlinks : null,
          firstSeen: item.firstSeen ?? null,
        });
        continue;
      }
      if (!row.competitors.includes(competitor)) row.competitors.push(competitor);
      row.competitorCount = row.competitors.length;
      row.rank = maxKnown(row.rank, item.rank);
      row.spamScore = maxKnown(row.spamScore, item.spamScore);
      row.backlinks = sumKnown(row.backlinks, item.backlinks);
      row.firstSeen = earliest(row.firstSeen, item.firstSeen ?? null);
    }
  }

  const pos = (c: string) => rank.get(c) ?? Number.MAX_SAFE_INTEGER;
  return [...rows.values()]
    .map((row) => ({
      ...row,
      competitors: [...row.competitors].sort((a, b) => pos(a) - pos(b) || (a < b ? -1 : a > b ? 1 : 0)),
      authority: authorityFromRank(row.rank),
    }))
    .sort(compareLinkGapRows);
}

/** Données de l'écart à partir des réponses en cache (null si aucun concurrent n'en a). */
export function buildLinkGapData(competitors: readonly string[], results: ReadonlyMap<string, CompetitorGapResult | null>, siteDomain: string): LinkGapData | null {
  const available = competitors.map((c) => results.get(c) ?? null).filter((r): r is CompetitorGapResult => r !== null);
  if (available.length === 0) return null;
  return {
    rows: mergeLinkGap(available, siteDomain, competitors),
    competitors: competitors.map((domain) => {
      const r = results.get(domain) ?? null;
      return {
        domain,
        collectedAt: r ? r.collectedAt : null,
        received: r ? r.data.items.length : null,
        total: r ? r.data.total : null,
        truncated: r ? r.data.total > r.data.items.length : false,
      };
    }),
    missing: competitors.filter((c) => !results.get(c)),
  };
}

/** Date de collecte la plus ancienne (ISO) des réponses disponibles ; null s'il n'y en a pas. */
export function oldestCollectedAt(results: Iterable<CompetitorGapResult | null>): string | null {
  let oldest: string | null = null;
  for (const r of results) {
    if (r && (oldest === null || r.collectedAt < oldest)) oldest = r.collectedAt;
  }
  return oldest;
}

// ─────────────────────────────────────────────────────────────
// Cache : charge utile `{ v: 1, data }`, relue avec protection
// ─────────────────────────────────────────────────────────────

export interface LinkGapPayload {
  v: 1;
  data: BacklinksList<LinkGapSourceItem>;
}

export function linkGapPayload(data: BacklinksList<LinkGapSourceItem>): LinkGapPayload {
  return { v: 1, data };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v : null);

/** Relit une charge utile du cache ; null si elle est illisible (traitée comme absente : à relancer). */
export function readLinkGapPayload(payload: unknown): BacklinksList<LinkGapSourceItem> | null {
  if (!isRecord(payload) || payload.v !== 1 || !isRecord(payload.data)) return null;
  const { total, items } = payload.data;
  if (!Array.isArray(items) || typeof total !== "number" || !Number.isFinite(total)) return null;
  const out: LinkGapSourceItem[] = [];
  for (const raw of items) {
    if (!isRecord(raw)) continue;
    const domain = normalizeDomain(strOrNull(raw.domain));
    if (!domain) continue;
    out.push({
      domain,
      rank: numOrNull(raw.rank),
      backlinks: numOrNull(raw.backlinks),
      referringPages: numOrNull(raw.referringPages),
      firstSeen: strOrNull(raw.firstSeen),
      lostDate: strOrNull(raw.lostDate),
      spamScore: numOrNull(raw.spamScore),
    });
  }
  return { total: Math.max(out.length, total), items: out };
}

// ─────────────────────────────────────────────────────────────
// Devis
// ─────────────────────────────────────────────────────────────

/** Devis : une ligne par concurrent ; une ligne en cache valide (et sans actualisation) coûte 0 $. */
export function buildLinkGapQuote(opts: {
  competitors: readonly string[];
  cachedAt: Readonly<Record<string, Date | null>>;
  remainingUsd: number;
  refresh?: boolean;
  limit?: number;
}): SurveyQuote {
  const refresh = opts.refresh === true;
  const limit = opts.limit ?? LINK_GAP_LIMIT_PER_COMPETITOR;
  const lines: SurveyQuoteLine[] = opts.competitors.map((domain) => {
    const cachedAt = opts.cachedAt[domain] ?? null;
    return {
      id: domain,
      label: `Sites qui font un lien vers ${domain}`,
      rows: limit,
      estimateUsd: estimateBacklinksCost(limit),
      cached: cachedAt !== null && !refresh,
      cachedAt: cachedAt ? cachedAt.toISOString() : null,
    };
  });
  const payableUsd = roundUsd(lines.filter((l) => !l.cached).reduce((sum, l) => sum + l.estimateUsd, 0));
  return {
    lines,
    payableUsd,
    remainingUsd: opts.remainingUsd,
    exceedsCap: payableUsd > roundUsd(opts.remainingUsd),
    allCached: lines.every((l) => l.cached),
  };
}

/** Statut de l'enveloppe (même logique que la comparaison d'autorité). */
export function linkGapStatus(opts: { competitors: number; quote: SurveyQuote; configured: boolean }): LinkGapStatus {
  if (opts.competitors === 0) return "no_competitors";
  if (opts.quote.allCached) return "ready";
  if (!opts.configured) return "not_configured";
  if (opts.quote.exceedsCap) return "cap_reached";
  return "needs_call";
}

// ─────────────────────────────────────────────────────────────
// Export CSV (même format que export.ts : BOM UTF-8, « ; », CRLF, formules neutralisées, inconnu = cellule vide)
// ─────────────────────────────────────────────────────────────

const SEPARATOR = ";";
const EOL = "\r\n";

const line = (cells: CellValue[]): string => cells.map((c) => csvCell(c)).join(SEPARATOR);

export const LINK_GAP_CSV_HEADERS = [
  "Domaine source",
  "Concurrents liés",
  "Nombre de concurrents liés",
  "Autorité du domaine (0-100, estimation)",
  "Score de spam (fournisseur)",
  "Liens vers les concurrents",
  "Première vue",
] as const;

export function linkGapCsv(rows: readonly LinkGapRow[]): string {
  const body = rows.map((r) => [
    r.domain,
    r.competitors.join(", "),
    r.competitorCount,
    r.authority ?? authorityFromRank(r.rank),
    r.spamScore,
    r.backlinks,
    r.firstSeen ? r.firstSeen.slice(0, 10) : null,
  ]);
  return CSV_BOM + [line([...LINK_GAP_CSV_HEADERS]), ...body.map(line)].join(EOL) + EOL;
}

/** « backlinks-ecart-liens-<domaine>-AAAA-MM-JJ.csv » : uniquement [a-z0-9.-] (aucune injection d'en-tête). */
export function linkGapExportFilename(domain: string, date: Date): string {
  const slug =
    domain
      .normalize("NFD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 80)
      .replace(/[-.]+$/g, "") || "site";
  return `backlinks-ecart-liens-${slug}-${date.toISOString().slice(0, 10)}.csv`;
}
