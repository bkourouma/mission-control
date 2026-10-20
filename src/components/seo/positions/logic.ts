/**
 * Logique PURE de l'onglet « Positions » (aucun accès au DOM) : libellés de rang et de tendance, résumé chiffré,
 * préparation des séries des graphiques, tris, mises à jour locales après une décision.
 * Les types viennent de `@/lib/serp` (réponse de l'API des mots-clés objectifs).
 */
import { pointsUnit } from "@/components/seo/ui/format";
import { checkTrend, type CompetitorStat, type KeywordCheckDto, type KeywordsDto, type KeywordStatus, type KeywordTargetDto, type VisibilityPoint } from "@/lib/serp";

/** Position « hors 1re page » dans les tris et sur l'axe du graphique de position (juste sous la 10e place). */
export const ABSENT_RANK = 11;

// ── Libellés ────────────────────────────────────────────────

/** 1 → « 1er », 3 → « 3e », absent → « — ». */
export const rankLabel = (p: number | null | undefined): string => (p ? `${p}${p === 1 ? "er" : "e"}` : "—");

/** « 12,3 % » (pourcentage déjà exprimé en %, une décimale, virgule française). */
export const percentLabel = (v: number): string => `${v.toFixed(1).replace(".", ",")} %`;

/** Position moyenne : « 4,2 » ou « — ». */
export const averageLabel = (v: number | null | undefined): string => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(1).replace(".", ","));

export const plural = (n: number, one: string, many: string): string => (n > 1 ? many : one);

/** « 3 mots-clés » / « 1 mot-clé » / « 0 mot-clé ». */
export const keywordCount = (n: number): string => `${n} ${plural(n, "mot-clé", "mots-clés")}`;

/** Écart de visibilité en points : « +4,2 pts », « −1,5 pt », « stable » ; null = pas encore de relevé précédent. */
export function changeLabel(value: number | null): { text: string; sr: string; tone: "good" | "bad" | "neutral" } {
  if (value === null) return { text: "1er relevé", sr: "premier relevé, pas de comparaison", tone: "neutral" };
  if (Math.abs(value) < 0.1) return { text: "stable", sr: "stable depuis le relevé précédent", tone: "neutral" };
  const up = value > 0;
  const abs = Math.abs(value);
  const text = `${up ? "+" : "−"}${abs.toFixed(1).replace(".", ",")}${pointsUnit(abs)}`;
  return { text, sr: `${up ? "en hausse" : "en baisse"} de ${abs.toFixed(1).replace(".", ",")} point${pointsUnit(abs) === " pts" ? "s" : ""} depuis le relevé précédent`, tone: up ? "good" : "bad" };
}

/** Affichage de la place du site pour un mot-clé. */
export function positionCell(k: Pick<KeywordTargetDto, "latest">): { kind: "unchecked" | "ranked" | "absent"; text: string } {
  if (!k.latest) return { kind: "unchecked", text: "à relever" };
  if (!k.latest.ownPosition) return { kind: "absent", text: "après la 1re page" };
  return { kind: "ranked", text: rankLabel(k.latest.ownPosition) };
}

export interface TrendView {
  kind: "up" | "down" | "same" | "entered" | "left";
  /** Texte visible (avec flèche). */
  text: string;
  /** Texte pour lecteur d'écran : la flèche seule ne suffit pas. */
  sr: string;
  tone: "good" | "bad" | "neutral";
  /** Places gagnées (positif) ou perdues (négatif) ; 0 si sans objet. */
  places: number;
}

/** Évolution de la place du site entre les deux derniers relevés ; null s'il n'y en a pas deux. */
export function trendView(k: Pick<KeywordTargetDto, "latest" | "previous">): TrendView | null {
  if (!k.latest || !k.previous) return null;
  const trend = checkTrend(k.latest.ownPosition, k.previous.ownPosition);
  if (trend === null) return null;
  const places = k.latest.ownPosition && k.previous.ownPosition ? k.previous.ownPosition - k.latest.ownPosition : 0;
  const n = Math.abs(places);
  switch (trend) {
    case "up":
      return { kind: trend, text: `▲ ${n}`, sr: `${n} ${plural(n, "place gagnée", "places gagnées")}`, tone: "good", places };
    case "down":
      return { kind: trend, text: `▼ ${n}`, sr: `${n} ${plural(n, "place perdue", "places perdues")}`, tone: "bad", places };
    case "entered":
      return { kind: trend, text: "▲ entré", sr: "entré en 1re page", tone: "good", places: ABSENT_RANK - (k.latest.ownPosition ?? ABSENT_RANK) };
    case "left":
      return { kind: trend, text: "▼ sorti", sr: "sorti de la 1re page", tone: "bad", places: (k.previous.ownPosition ?? ABSENT_RANK) - ABSENT_RANK };
    default:
      return { kind: trend, text: "= stable", sr: "même place", tone: "neutral", places: 0 };
  }
}

/** Message de confirmation (toast) après une décision. */
export function decisionMessage(status: KeywordStatus, query: string): string {
  if (status === "TRACKED") return `« ${query} » est maintenant un objectif`;
  if (status === "REJECTED") return `« ${query} » est écarté`;
  return `« ${query} » est de nouveau proposé`;
}

/** Le motif d'une erreur est-il « Umami n'est pas relié » ? (limite connue des routes existantes) */
export const isUmamiError = (message: string): boolean => /umami/i.test(message);

// ── Résumé chiffré ──────────────────────────────────────────

export interface PositionsSummary {
  /** Objectifs déjà relevés au moins une fois. */
  checked: number;
  tracked: number;
  max: number;
  /** Objectifs où le site est en 1re page (top 10). */
  onFirstPage: number;
  top3: number;
  /** Part de visibilité du site (%), null tant que rien n'est relevé. */
  visibility: number | null;
  /** Écart de visibilité du site depuis le relevé précédent (points). */
  visibilityChange: number | null;
  /** Position moyenne du site là où il apparaît. */
  avgPosition: number | null;
  /** Concurrent le plus visible. */
  leader: CompetitorStat | null;
  /** Valeurs de la courbe du site (pour la mini-courbe). */
  visibilityTrail: number[];
}

export function summarize(data: KeywordsDto): PositionsSummary {
  const mine = data.competitors.find((c) => c.self) ?? null;
  const leader = data.competitors.find((c) => !c.self) ?? null;
  const checkedList = data.tracked.filter((t) => t.latest);
  const self = data.seriesDomains[0] ?? "";
  return {
    checked: checkedList.length,
    tracked: data.tracked.length,
    max: data.maxTracked,
    onFirstPage: checkedList.filter((t) => t.latest?.ownPosition).length,
    top3: checkedList.filter((t) => (t.latest?.ownPosition ?? 99) <= 3).length,
    visibility: mine && checkedList.length ? mine.visibility : null,
    visibilityChange: mine?.change ?? null,
    avgPosition: mine?.avgPosition ?? null,
    leader,
    visibilityTrail: data.series.map((p) => p.values[self] ?? 0),
  };
}

// ── Concurrents ─────────────────────────────────────────────

export interface CompetitorRow extends CompetitorStat {
  /** Visibilité moins celle du site (points) : positif = devant le site. null pour le site lui-même. */
  gap: number | null;
}

export function competitorRows(competitors: CompetitorStat[]): CompetitorRow[] {
  const mine = competitors.find((c) => c.self);
  return competitors.map((c) => ({ ...c, gap: c.self || !mine ? null : Math.round((c.visibility - mine.visibility) * 10) / 10 }));
}

/** « +12,0 pts » devant le site, « −3,0 pts » derrière ; « — » pour le site lui-même. */
export function gapLabel(gap: number | null): string {
  if (gap === null) return "—";
  if (Math.abs(gap) < 0.1) return "à égalité";
  const abs = Math.abs(gap);
  return `${gap > 0 ? "+" : "−"}${abs.toFixed(1).replace(".", ",")}${pointsUnit(abs)}`;
}

// ── Graphique de part de visibilité ─────────────────────────

/** Une série tracée : couleur (rang dans la palette du kit) et style de trait. 5e série et suivantes : trait pointillé. */
export interface SeriesStyle {
  /** Rang de la couleur dans la palette du kit (0 à 3). */
  colorIndex: number;
  dash: string | undefined;
}

export function seriesStyle(index: number): SeriesStyle {
  return { colorIndex: index % 4, dash: index >= 4 ? "5 3" : undefined };
}

/** Échelle verticale : de 0 au premier multiple de 10 au-dessus du maximum (au plus 100). */
export function visibilityScale(series: VisibilityPoint[], domains: string[], hidden: ReadonlySet<string> = new Set()): { top: number; ticks: number[] } {
  const shown = domains.filter((d) => !hidden.has(d));
  const max = Math.max(10, ...series.flatMap((p) => shown.map((d) => p.values[d] ?? 0)));
  const top = Math.min(100, Math.ceil(max / 10) * 10);
  return { top, ticks: [0, top / 2, top] };
}

/** Bascule l'affichage d'un domaine ; on garde toujours au moins une courbe visible. */
export function toggleHidden(hidden: ReadonlySet<string>, domain: string, all: string[]): ReadonlySet<string> {
  const next = new Set(hidden);
  if (next.has(domain)) next.delete(domain);
  else if (all.filter((d) => !next.has(d)).length > 1) next.add(domain);
  return next;
}

/** Points du tableau alternatif : une ligne par semaine, une valeur par domaine. */
export function visibilityTableRows(series: VisibilityPoint[], domains: string[]): { week: string; keywords: number; values: string[] }[] {
  return series.map((p) => ({ week: p.week, keywords: p.keywords, values: domains.map((d) => percentLabel(p.values[d] ?? 0)) }));
}

// ── Graphique de position d'un mot-clé ──────────────────────

export interface PositionPoint {
  /** Date du relevé (ISO complet). */
  checkedAt: string;
  /** null = le site n'était pas dans la 1re page. */
  position: number | null;
}

/** Relevés successifs triés du plus ancien au plus récent (l'API les fournit déjà ainsi, mais on ne s'y fie pas). */
export function positionPoints(history: KeywordCheckDto[]): PositionPoint[] {
  return history.map((h) => ({ checkedAt: h.checkedAt, position: h.ownPosition })).sort((a, b) => a.checkedAt.localeCompare(b.checkedAt));
}

/**
 * Échelle de l'axe des positions (1 en haut). Une absence se trace sur une ligne « hors 1re page » sous la 10e place.
 * `bottom` = valeur de la dernière ligne ; `ticks` = repères affichés.
 */
export function positionScale(points: PositionPoint[]): { top: number; bottom: number; ticks: number[]; hasAbsent: boolean } {
  const hasAbsent = points.some((p) => p.position === null);
  const worst = Math.max(...points.map((p) => p.position ?? 0), 0);
  const bottom = hasAbsent ? ABSENT_RANK : Math.max(5, Math.min(10, worst + 1));
  const base = [1, 5, 10].filter((t) => t < bottom || (!hasAbsent && t === bottom));
  const ticks = [...new Set([...base, bottom])].sort((x, y) => x - y);
  return { top: 1, bottom, ticks, hasAbsent };
}

/** Valeur placée sur l'axe pour un relevé. */
export const plotValue = (p: PositionPoint): number => p.position ?? ABSENT_RANK;

/** Libellé d'un repère de l'axe vertical. */
export const positionTickLabel = (t: number): string => (t === ABSENT_RANK ? "10+" : String(t));

/** « 3e → 2e → absent » : historique en texte. */
export function historyText(points: PositionPoint[]): string {
  return points.map((p) => (p.position ? rankLabel(p.position) : "absent")).join(" → ");
}

// ── Tris ────────────────────────────────────────────────────

/** Valeur de tri de la place : plus petit = mieux ; hors 1re page après la 10e ; jamais relevé = null (en dernier). */
export const positionSortValue = (k: Pick<KeywordTargetDto, "latest">): number | null => (k.latest ? (k.latest.ownPosition ?? ABSENT_RANK) : null);

/** Valeur de tri de la tendance : places gagnées (positif = monté) ; null sans comparaison. */
export const trendSortValue = (k: Pick<KeywordTargetDto, "latest" | "previous">): number | null => trendView(k)?.places ?? null;

// ── Mises à jour locales après une décision ─────────────────

function stub(id: string, query: string, status: KeywordStatus): KeywordTargetDto {
  return { id, query, status, reason: null, page: null, createdAt: "", latest: null, previous: null, history: [] };
}

/**
 * Applique localement une décision déjà acceptée par le serveur. Sert à garder l'écran juste même si le
 * rafraîchissement qui suit échoue (par exemple parce qu'Umami est injoignable). Les relevés et statistiques
 * des concurrents ne sont pas recalculés : le rafraîchissement le fera quand il réussira.
 */
export function applyDecision(data: KeywordsDto, id: string, status: KeywordStatus): KeywordsDto {
  const found = data.tracked.find((k) => k.id === id) ?? data.proposed.find((k) => k.id === id);
  const rej = data.rejected.find((k) => k.id === id);
  const base = found ?? (rej ? stub(rej.id, rej.query, status) : null);
  if (!base) return data;
  const moved: KeywordTargetDto = { ...base, status };
  const tracked = data.tracked.filter((k) => k.id !== id);
  const proposed = data.proposed.filter((k) => k.id !== id);
  const rejected = data.rejected.filter((k) => k.id !== id);
  if (status === "TRACKED") tracked.push(moved);
  else if (status === "PROPOSED") proposed.push(moved);
  else rejected.push({ id: moved.id, query: moved.query });
  return { ...data, tracked, proposed, rejected };
}

/** Applique localement un ajout à la main déjà accepté par le serveur (`id` renvoyé par la route). */
export function applyAdded(data: KeywordsDto, id: string, query: string): KeywordsDto {
  const known = [...data.tracked, ...data.proposed, ...data.rejected].some((k) => k.id === id);
  if (known) return applyDecision(data, id, "TRACKED");
  return { ...data, tracked: [...data.tracked, stub(id, query, "TRACKED")] };
}
