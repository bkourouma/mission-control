/**
 * Logique des vues « À portée de main », « Cannibalisation » et « Contenus en déclin » (Search Console). Aucun accès base :
 * les lectures SQL sont dans `gsc-opportunities-queries.ts`. Les seuils de distance de frappe et de cannibalisation ne sont PAS
 * recopiés : ils sont importés de `actions/generators-search.ts` (même règle que les idées du plan d'actions).
 * NB : cet import tire `@/lib/db` de façon transitive ; le module n'est donc destiné qu'au serveur et aux tests (qui moquent
 * `@/lib/db`, comme `generators-search.test.ts`).
 *
 * ── « À portée de main » (distance de frappe) ───────────────────────────────────────────────────────────────────────
 *  - requêtes en position moyenne 4 à 20 (bornes incluses) avec au moins `STRIKING_MIN_IMPRESSIONS` impressions ;
 *  - clics attendus = impressions × CTR attendu en position `STRIKING_TARGET_POSITION` (3) ; gain = max(0, clics attendus − clics) ;
 *  - CTR attendu : courbe du site (`SeoCtrCurve`, appareil « all », 20 points) si elle est valide, sinon `ctrAt` (rank-ctr.ts,
 *    courbe standard, source unique) ;
 *  - tri : gain décroissant, impressions décroissantes, requête (ordre binaire).
 *
 * ── Cannibalisation ─────────────────────────────────────────────────────────────────────────────────────────────────
 *  - mêmes seuils que la règle « cannibalization » : page significative = au moins `CANNIBAL_MIN_PAGE_IMPRESSIONS` impressions et
 *    `CANNIBAL_MIN_PAGE_SHARE` des impressions de la requête ; requête retenue avec au moins `CANNIBAL_MIN_PAGES` pages
 *    significatives et `CANNIBAL_MIN_QUERY_IMPRESSIONS` impressions (toutes pages dans la portée confondues) ;
 *  - page à privilégier : celle qui a le plus de clics ; si aucune page n'a de clic ou si plusieurs sont à égalité de clics,
 *    la mieux placée (position la plus petite), puis le plus d'impressions, puis l'URL (ordre binaire). `preferredReason`
 *    vaut « clicks » si une seule page mène en clics, « position » sinon ;
 *  - tri : impressions décroissantes (puis requête). Pages hors portée du site ignorées (`matchesGscPage`).
 *
 * ── Contenus en déclin ──────────────────────────────────────────────────────────────────────────────────────────────
 *  - fenêtre courante = `DECLINE_WINDOW_DAYS` (90) jours finissant au dernier jour de données ; précédente = les 90 jours d'avant ;
 *    année précédente = fenêtre courante décalée de `DECLINE_YEAR_SHIFT_DAYS` (364 jours, même jour de semaine), seulement si
 *    la première date connue la couvre (sinon null, jamais 0) ;
 *  - 28 derniers jours (`DECLINE_RECENT_DAYS`) : valeurs récentes à côté des 90 jours, pour repérer une reprise ;
 *  - une page décline si elle avait au moins `DECLINE_MIN_PREVIOUS_CLICKS` (20) clics avant et perd au moins
 *    `DECLINE_MIN_DROP_CLICKS` (10) clics ET au moins `DECLINE_MIN_DROP_RATIO` (30 %) ;
 *  - tri : perte absolue de clics décroissante (puis URL, ordre binaire).
 */
import {
  CANNIBAL_MIN_PAGE_IMPRESSIONS,
  CANNIBAL_MIN_PAGE_SHARE,
  CANNIBAL_MIN_PAGES,
  CANNIBAL_MIN_QUERY_IMPRESSIONS,
  STRIKING_MAX_POSITION,
  STRIKING_MIN_IMPRESSIONS,
  STRIKING_MIN_POSITION,
  STRIKING_TARGET_POSITION,
  type QueryPageStat,
  type QueryStat,
} from "@/lib/seo/actions/generators-search";
import { DECLINE_MIN_DROP_CLICKS, DECLINE_MIN_DROP_RATIO, DECLINE_MIN_PREVIOUS_CLICKS, isDecliningClicks } from "@/lib/seo/gsc-decline-rule";
import { shiftDays } from "@/lib/seo/period";
import { ctrAt } from "@/lib/seo/rank-ctr";
import { matchesGscPage, type PageScopeRule } from "@/lib/seo/scope-filter";
import type { DateRange, IsoDate } from "@/lib/seo/types";

// ── Constantes de déclin ─────────────────────────────────────

/** Longueur des fenêtres courante et précédente (jours). */
export const DECLINE_WINDOW_DAYS = 90;
// Règle unique de déclin (gsc-decline-rule.ts) : seuils ré-exportés ici pour les appelants existants.
export { DECLINE_MIN_DROP_CLICKS, DECLINE_MIN_DROP_RATIO, DECLINE_MIN_PREVIOUS_CLICKS };
/** Décalage de la fenêtre « année précédente » (52 semaines : même jour de semaine). */
export const DECLINE_YEAR_SHIFT_DAYS = 364;
/** Longueur de la fenêtre récente (jours). */
export const DECLINE_RECENT_DAYS = 28;
/** Nombre de CTR dans une courbe de site (positions 1 à 20). */
export const CTR_CURVE_POINTS = 20;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const safeDiv = (a: number, b: number): number => (b > 0 ? a / b : 0);

// ── Courbe de CTR ────────────────────────────────────────────

/** Courbe `SeoCtrCurve.points` : exactement 20 nombres finis dans [0, 1] ; sinon null (jamais d'exception). */
export function parseCtrCurvePoints(raw: string | null | undefined): number[] | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(data) || data.length !== CTR_CURVE_POINTS) return null;
  for (const v of data) if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) return null;
  return data as number[];
}

/** CTR attendu (fraction 0..1) pour une position arrondie : courbe du site pour 1 à 20 si fournie, sinon `ctrAt`. */
export function expectedCtr(position: number, curve: readonly number[] | null): number {
  if (!Number.isFinite(position)) return 0;
  const p = Math.round(position);
  if (curve && curve.length === CTR_CURVE_POINTS && p >= 1 && p <= CTR_CURVE_POINTS) return curve[p - 1];
  return ctrAt(p);
}

/** Clics gagnés si la page passait en position `STRIKING_TARGET_POSITION` : max(0, impressions × CTR attendu − clics). */
export function expectedTop3Gain(impressions: number, clicks: number, curve: readonly number[] | null): number {
  return Math.max(0, impressions * expectedCtr(STRIKING_TARGET_POSITION, curve) - clicks);
}

// ── À portée de main ─────────────────────────────────────────

export interface StrikingRow {
  query: string;
  page: string | null;
  clicks: number;
  impressions: number;
  /** Fraction 0..1. */
  ctr: number;
  position: number;
  /** Clics attendus en position cible (`STRIKING_TARGET_POSITION`). */
  expectedClicks: number;
  gain: number;
}

export function buildStrikingList(
  stats: readonly QueryStat[],
  mainPages: ReadonlyMap<string, string>,
  curve: readonly number[] | null,
): StrikingRow[] {
  const rows: StrikingRow[] = [];
  for (const s of stats) {
    if (s.query.trim() === "") continue;
    if (!(s.impressions >= STRIKING_MIN_IMPRESSIONS)) continue;
    if (!(s.position >= STRIKING_MIN_POSITION && s.position <= STRIKING_MAX_POSITION)) continue;
    const expectedClicks = s.impressions * expectedCtr(STRIKING_TARGET_POSITION, curve);
    rows.push({
      query: s.query,
      page: mainPages.get(s.query) ?? null,
      clicks: s.clicks,
      impressions: s.impressions,
      ctr: safeDiv(s.clicks, s.impressions),
      position: s.position,
      expectedClicks,
      gain: Math.max(0, expectedClicks - s.clicks),
    });
  }
  return rows.sort((a, b) => b.gain - a.gain || b.impressions - a.impressions || byText(a.query, b.query));
}

// ── Cannibalisation ──────────────────────────────────────────

export interface CannibalPage {
  page: string;
  clicks: number;
  impressions: number;
  /** Part des impressions de la requête (0..1). */
  share: number;
  position: number;
}

export interface CannibalRow {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
  pages: CannibalPage[];
  preferredPage: string;
  preferredReason: "clicks" | "position";
}

/** Page à privilégier parmi des pages significatives (liste non vide). */
function pickPreferred(pages: readonly CannibalPage[]): { page: string; reason: "clicks" | "position" } {
  const maxClicks = Math.max(...pages.map((p) => p.clicks));
  const leaders = pages.filter((p) => p.clicks === maxClicks);
  if (maxClicks > 0 && leaders.length === 1) return { page: leaders[0].page, reason: "clicks" };
  const best = [...leaders].sort((a, b) => a.position - b.position || b.impressions - a.impressions || byText(a.page, b.page))[0];
  return { page: best.page, reason: "position" };
}

export function buildCannibalList(rows: readonly QueryPageStat[], scope: PageScopeRule | null): CannibalRow[] {
  const byQuery = new Map<string, QueryPageStat[]>();
  for (const r of rows) {
    if (r.query.trim() === "" || r.page.trim() === "" || !(r.impressions > 0)) continue;
    if (scope && !matchesGscPage(r.page, scope)) continue;
    const list = byQuery.get(r.query);
    if (list) list.push(r);
    else byQuery.set(r.query, [r]);
  }
  const out: CannibalRow[] = [];
  for (const [query, list] of byQuery) {
    const total = list.reduce((a, r) => a + r.impressions, 0);
    if (total < CANNIBAL_MIN_QUERY_IMPRESSIONS) continue;
    const pages: CannibalPage[] = list
      .map((r) => ({ page: r.page, clicks: r.clicks, impressions: r.impressions, share: r.impressions / total, position: r.positionSum / r.impressions }))
      .filter((p) => p.impressions >= CANNIBAL_MIN_PAGE_IMPRESSIONS && p.share >= CANNIBAL_MIN_PAGE_SHARE)
      .sort((a, b) => b.impressions - a.impressions || byText(a.page, b.page));
    if (pages.length < CANNIBAL_MIN_PAGES) continue;
    const preferred = pickPreferred(pages);
    out.push({
      query,
      clicks: list.reduce((a, r) => a + r.clicks, 0),
      impressions: total,
      position: list.reduce((a, r) => a + r.positionSum, 0) / total,
      pages,
      preferredPage: preferred.page,
      preferredReason: preferred.reason,
    });
  }
  return out.sort((a, b) => b.impressions - a.impressions || byText(a.query, b.query));
}

// ── Contenus en déclin ───────────────────────────────────────

export interface DeclineWindows {
  current: DateRange;
  previous: DateRange;
  yearAgo: DateRange | null;
}

/** Fenêtres de comparaison à partir du dernier (et du premier) jour de données. */
export function declineWindows(latest: IsoDate, earliest: IsoDate | null): DeclineWindows {
  const current: DateRange = { from: shiftDays(latest, -(DECLINE_WINDOW_DAYS - 1)), to: latest };
  const previous: DateRange = { from: shiftDays(current.from, -DECLINE_WINDOW_DAYS), to: shiftDays(current.from, -1) };
  const yearAgo: DateRange = { from: shiftDays(current.from, -DECLINE_YEAR_SHIFT_DAYS), to: shiftDays(latest, -DECLINE_YEAR_SHIFT_DAYS) };
  return { current, previous, yearAgo: earliest !== null && earliest <= yearAgo.from ? yearAgo : null };
}

export interface PageWindowStats {
  page: string;
  clicks: number;
  impressions: number;
  position: number;
  previousClicks: number;
  previousImpressions: number;
  previousPosition: number;
  /** null si la fenêtre de l'année précédente n'est pas couverte par l'historique. */
  yearAgoClicks: number | null;
  clicks28: number;
  impressions28: number;
  position28: number;
}

/** Page en déclin : au moins 20 clics avant, et une perte d'au moins 10 clics ET 30 %. */
export function isDeclining(p: PageWindowStats): boolean {
  return isDecliningClicks(p.clicks, p.previousClicks);
}

export interface QueryLoss {
  query: string;
  clicks: number;
  previousClicks: number;
  /** clicks − previousClicks (négatif = perte). */
  delta: number;
}

export interface DeclineRow extends PageWindowStats {
  /** clicks − previousClicks (négatif). */
  delta: number;
  /** Variation relative vs la fenêtre précédente (−0,4 = −40 %). */
  change: number;
  /** Variation relative vs l'année précédente ; null si inconnue ou nulle. */
  yearAgoChange: number | null;
  losses: QueryLoss[];
}

/** Lignes d'affichage, perte absolue décroissante. Le filtrage `isDeclining` est fait par l'appelant. */
export function buildDeclineList(pages: readonly PageWindowStats[], losses: ReadonlyMap<string, QueryLoss[]>): DeclineRow[] {
  return pages
    .map((p): DeclineRow => {
      const delta = p.clicks - p.previousClicks;
      return {
        ...p,
        delta,
        change: p.previousClicks > 0 ? delta / p.previousClicks : 0,
        yearAgoChange: p.yearAgoClicks != null && p.yearAgoClicks > 0 ? (p.clicks - p.yearAgoClicks) / p.yearAgoClicks : null,
        losses: losses.get(p.page) ?? [],
      };
    })
    .sort((a, b) => a.delta - b.delta || byText(a.page, b.page));
}

// ── Lien ─────────────────────────────────────────────────────

// Module pur à part (importable par les composants client, contrairement à ce fichier qui tire @/lib/db).
export { optimizePageHref } from "@/lib/seo/gsc-optimize-href";
