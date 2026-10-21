/**
 * Calculs PURS de la page « Projets » (aucun accès à la base) : agrégation des clics 28 j / 28 j précédents,
 * bloc de visibilité à partir du résumé des relevés, regroupement par dossier. La lecture de la base est dans `dashboard.ts`.
 */
import { shiftDays } from "@/lib/seo/period";
import type { ProjectCard, ProjectGroup, TrafficBlock, VisibilityBlock } from "@/lib/seo/dashboard-types";
import type { IsoDate } from "@/lib/seo/types";
import type { SiteRankBlockData } from "@/lib/seo/rank-metrics-types";

/** Nombre de jours de la période de trafic (comparée aux mêmes jours juste avant). */
export const TRAFFIC_DAYS = 28;
/** Nombre de semaines de la courbe de visibilité. */
export const VISIBILITY_WEEKS = 12;

const round1 = (n: number) => Math.round(n * 10) / 10;

// ── Trafic ───────────────────────────────────────────────────

/** Une ligne Search Console « tous appareils » d'un jour. */
export interface ClickDay {
  date: IsoDate;
  clicks: number;
}

/** Période courante (28 jours finissant à `to`) et période précédente (les 28 jours d'avant). */
export function trafficRanges(to: IsoDate): { current: { from: IsoDate; to: IsoDate }; previous: { from: IsoDate; to: IsoDate } } {
  const from = shiftDays(to, -(TRAFFIC_DAYS - 1));
  return { current: { from, to }, previous: { from: shiftDays(from, -TRAFFIC_DAYS), to: shiftDays(from, -1) } };
}

/**
 * Bloc « Trafic organique » d'un site à partir de ses lignes GscDay (toute plage ; seules celles des deux périodes comptent).
 * `to` = dernier jour complet (avant-hier, Pacifique). Sans propriété : NO_PROPERTY ; sans aucune ligne sur les
 * deux périodes : NO_DATA ; période précédente vide : `previousClicks` et `change` à null.
 */
export function buildTrafficBlock(hasProperty: boolean, days: ClickDay[], to: IsoDate): TrafficBlock {
  if (!hasProperty) return { state: "NO_PROPERTY" };
  const { current, previous } = trafficRanges(to);
  const byDate = new Map<string, number>();
  for (const d of days) byDate.set(d.date, (byDate.get(d.date) ?? 0) + (Number.isFinite(d.clicks) ? d.clicks : 0));

  const sparkline: number[] = [];
  let clicks = 0;
  let currentRows = 0;
  for (let i = 0; i < TRAFFIC_DAYS; i++) {
    const v = byDate.get(shiftDays(current.from, i));
    if (v !== undefined) currentRows++;
    sparkline.push(v ?? 0);
    clicks += v ?? 0;
  }
  let previousClicks = 0;
  let previousRows = 0;
  for (let i = 0; i < TRAFFIC_DAYS; i++) {
    const v = byDate.get(shiftDays(previous.from, i));
    if (v !== undefined) {
      previousRows++;
      previousClicks += v;
    }
  }
  if (currentRows === 0 && previousRows === 0) return { state: "NO_DATA" };
  const prev = previousRows > 0 ? previousClicks : null;
  return { state: "OK", clicks, previousClicks: prev, change: prev !== null && prev > 0 ? (clicks - prev) / prev : null, sparkline };
}

// ── Visibilité ───────────────────────────────────────────────

/**
 * Bloc « Visibilité et positions » d'un site à partir de son résumé hebdomadaire (`loadSiteRankBlocks`).
 * - aucun résumé ou aucun mot-clé suivi : NO_KEYWORDS ; des mots-clés mais aucun relevé : NO_CHECK ;
 * - écart : visibilité de la dernière semaine moins celle de la semaine précédente (points, 1 décimale), null sans précédent.
 */
export function visibilityBlockFromRank(data: SiteRankBlockData | undefined): VisibilityBlock {
  if (!data || data.trackedKeywords <= 0) return { state: "NO_KEYWORDS" };
  if (!data.hasData || data.visibilityPct === null || data.lastWeek === null) return { state: "NO_CHECK", tracked: data.trackedKeywords };
  return {
    state: "OK",
    tracked: data.trackedKeywords,
    checked: data.checkedKeywords,
    visibility: data.visibilityPct,
    change: data.previousVisibilityPct === null ? null : round1(data.visibilityPct - data.previousVisibilityPct),
    top3: data.top3,
    top10: data.top10,
    averagePosition: data.averagePosition,
    estimatedTraffic: data.estimatedTraffic,
    sparkline: data.sparkline.slice(-VISIBILITY_WEEKS),
    device: data.device,
    lastCheckAt: `${data.lastWeek}T00:00:00.000Z`,
  };
}

// ── Regroupement par dossier ─────────────────────────────────

export const NO_FOLDER_NAME = "Sans dossier";

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "fr");

/**
 * Range les cartes par dossier : dossiers dans l'ordre de `position` (puis nom), « Sans dossier » en dernier,
 * dossiers vides omis, cartes triées par nom (collation française). Une carte dont le dossier est inconnu va dans « Sans dossier ».
 */
export function groupByFolder(cards: ProjectCard[], folders: { id: string; name: string; position: number }[]): ProjectGroup[] {
  const known = new Set(folders.map((f) => f.id));
  const groups: ProjectGroup[] = [...folders]
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, "fr"))
    .map((f) => ({ folderId: f.id, name: f.name, cards: cards.filter((c) => c.folderId === f.id).sort(byName) }));
  groups.push({ folderId: null, name: NO_FOLDER_NAME, cards: cards.filter((c) => !c.folderId || !known.has(c.folderId)).sort(byName) });
  return groups.filter((g) => g.cards.length > 0);
}
