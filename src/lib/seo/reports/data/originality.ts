/**
 * Résolution des blocs de la source « Originalité » : notes d'originalité des textes de la rédaction (SeoOriginalityRun) et des
 * pages publiées du site (SeoPageOriginalityScan / SeoPageOriginality).
 *
 * Règles :
 *  - c'est un état COURANT, indépendant de la période du rapport (et sans comparaison avec la période précédente) : les textes
 *    donnent leur DERNIER relevé (un par document du site), les pages donnent le dernier scan terminé (statut DONE) ;
 *  - textes : `avg_score` = moyenne des notes (arrondie à l'entier), `texts_analyzed` = textes ayant un relevé,
 *    `texts_below_60` = notes strictement inférieures à 60, `passages_copied` = nombre de passages repris listés dans les relevés ;
 *  - pages : `pages_analyzed` = pages avec une note, `pages_with_duplicates` = pages ayant au moins un doublon,
 *    `page_avg_score` = moyenne des notes, `page_duplicates` = nombre total de doublons ;
 *  - dimensions : « document » (une ligne par texte), « page » (une ligne par page du dernier scan), « niveau » (Bon, À surveiller,
 *    Faible). Les mesures d'une autre famille que la ligne (une mesure de page sur un texte) valent null ;
 *  - aucun relevé / aucun scan : valeurs null (jamais 0), listes vides, note explicative ;
 *  - pas d'axe des dates : un bloc « courbe » est vide avec une note ;
 *  - seuls les notes, niveaux, compteurs, titres de textes et adresses de pages sont conservés : les extraits des passages, les
 *    contenus des textes et des pages ne sortent jamais de la lecture.
 */
import { prisma } from "@/lib/db";
import type { DataBlock } from "../types";
import { finishGrouped, finishLine, finishMetric, type GroupRow } from "./common";
import { UNAVAILABLE_NOTE, emptyDataBlock } from "./helpers";
import type { ResolveContext, ResolvedDataBlock } from "./types";

export const NO_TEXT_NOTE = "Donnée non disponible : aucun texte n'a encore été analysé pour l'originalité.";
export const NO_PAGE_SCAN_NOTE = "Donnée non disponible : aucune analyse des pages publiées n'a encore été terminée.";
export const NO_TIME_NOTE = "Cette source n'a pas d'évolution dans le temps.";
export const CURRENT_TEXT_NOTE = "État actuel : dernier relevé de chaque texte, quelle que soit la période du rapport.";
export const CURRENT_PAGE_NOTE = "État actuel : dernière analyse terminée des pages publiées, quelle que soit la période du rapport.";

/** Au-dessous de cette note, un texte est « sous 60 ». */
export const BELOW_SCORE = 60;
const LABEL_MAX = 120;
const URL_MAX = 200;
const MAX_DOCUMENTS = 1000;
const MAX_PAGES = 3000;

export const LEVEL_LABELS = { good: "Bon", watch: "À surveiller", low: "Faible" } as const;
export type Level = keyof typeof LEVEL_LABELS;
const LEVEL_ORDER: Level[] = ["good", "watch", "low"];

/** Niveau d'une note (mêmes seuils que le score d'originalité : 85 et 60). */
export function levelOfScore(score: number): Level {
  return score >= 85 ? "good" : score >= 60 ? "watch" : "low";
}

function levelOf(stored: string | null | undefined, score: number): Level {
  return stored === "good" || stored === "watch" || stored === "low" ? stored : levelOfScore(score);
}

/** Ce qui est gardé du dernier relevé d'un texte. `passages` : null quand le détail du relevé est illisible. */
export interface TextItem {
  label: string;
  score: number;
  level: Level;
  passages: number | null;
}

/** Ce qui est gardé d'une page du dernier scan. */
export interface PageItem {
  label: string;
  score: number;
  level: Level;
  duplicates: number;
}

const bound = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Nombre de passages repris d'un relevé (`report.passages`). Parse tolérant : null si le JSON est illisible ou sans liste. */
export function countPassages(raw: string | null | undefined): number | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const passages = (parsed as { passages?: unknown }).passages;
    return Array.isArray(passages) ? passages.length : null;
  } catch {
    return null;
  }
}

/** Nombre de doublons d'une page (`duplicates` est un tableau JSON, sinon aucun). */
export function countDuplicates(raw: string | null | undefined): number {
  if (!raw) return 0;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

const average = (values: number[]): number | null => (values.length === 0 ? null : Math.round(values.reduce((s, v) => s + v, 0) / values.length));

/** Valeur d'une mesure d'originalité pour ces textes et ces pages (fonction pure). Null quand la famille n'a aucun élément. */
export function originalityMeasure(measure: string, texts: readonly TextItem[], pages: readonly PageItem[]): number | null {
  switch (measure) {
    case "avg_score":
      return average(texts.map((t) => t.score));
    case "texts_analyzed":
      return texts.length;
    case "texts_below_60":
      return texts.length === 0 ? null : texts.filter((t) => t.score < BELOW_SCORE).length;
    case "passages_copied": {
      const known = texts.filter((t) => t.passages !== null);
      return known.length === 0 ? null : known.reduce((s, t) => s + (t.passages ?? 0), 0);
    }
    case "pages_analyzed":
      return pages.length;
    case "pages_with_duplicates":
      return pages.length === 0 ? null : pages.filter((p) => p.duplicates > 0).length;
    case "page_avg_score":
      return average(pages.map((p) => p.score));
    case "page_duplicates":
      return pages.length === 0 ? null : pages.reduce((s, p) => s + p.duplicates, 0);
    default:
      return null;
  }
}

const TEXT_MEASURES = new Set(["avg_score", "texts_analyzed", "texts_below_60", "passages_copied"]);
const isTextMeasure = (m: string) => TEXT_MEASURES.has(m);

/** Données lues pour la source. `hasTexts` / `hasScan` : au moins un relevé / un scan terminé existe. */
export interface OriginalityData {
  texts: TextItem[];
  pages: PageItem[];
  hasScan: boolean;
}

/** Lignes d'une dimension (fonction pure). Une ligne ne porte que les mesures de sa famille ; l'autre vaut null. */
export function originalityGroups(dimension: string, measures: readonly string[], data: OriginalityData): GroupRow[] {
  const row = (label: string, texts: TextItem[], pages: PageItem[], textRow: boolean, pageRow: boolean): GroupRow => ({
    label,
    values: Object.fromEntries(
      measures.map((m) => [m, isTextMeasure(m) ? (textRow ? originalityMeasure(m, texts, pages) : null) : pageRow ? originalityMeasure(m, texts, pages) : null]),
    ),
  });
  if (dimension === "document") return data.texts.map((t) => row(t.label, [t], [], true, false));
  if (dimension === "page") return data.pages.map((p) => row(p.label, [], [p], false, true));
  if (dimension === "level") {
    return LEVEL_ORDER.map((level) => row(LEVEL_LABELS[level], data.texts.filter((t) => t.level === level), data.pages.filter((p) => p.level === level), true, true));
  }
  return [];
}

export async function loadOriginality(siteId: string): Promise<OriginalityData> {
  // Textes : le dernier relevé de chaque document du site.
  const documents = await prisma.seoWritingDocument.findMany({
    where: { siteId },
    select: { id: true, title: true, keyword: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: MAX_DOCUMENTS,
  });
  const texts: TextItem[] = [];
  if (documents.length > 0) {
    const runs = await prisma.seoOriginalityRun.findMany({
      where: { documentId: { in: documents.map((d) => d.id) } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { documentId: true, score: true, level: true, report: true },
    });
    const latest = new Map<string, (typeof runs)[number]>();
    for (const run of runs) if (!latest.has(run.documentId)) latest.set(run.documentId, run);
    for (const doc of documents) {
      const run = latest.get(doc.id);
      if (!run || !Number.isFinite(run.score)) continue;
      const label = doc.title.trim() || doc.keyword.trim() || "Texte sans titre";
      texts.push({ label: bound(label, LABEL_MAX), score: run.score, level: levelOf(run.level, run.score), passages: countPassages(run.report) });
    }
  }

  // Pages : le dernier scan terminé.
  const scan = await prisma.seoPageOriginalityScan.findFirst({ where: { siteId, status: "DONE" }, orderBy: [{ startedAt: "desc" }, { id: "desc" }], select: { id: true } });
  const pages: PageItem[] = [];
  if (scan) {
    const items = await prisma.seoPageOriginality.findMany({
      where: { scanId: scan.id, score: { not: null } },
      select: { url: true, score: true, level: true, duplicates: true },
      orderBy: [{ id: "asc" }],
      take: MAX_PAGES,
    });
    for (const item of items) {
      if (item.score === null) continue;
      pages.push({ label: bound(item.url, URL_MAX), score: item.score, level: levelOf(item.level, item.score), duplicates: countDuplicates(item.duplicates) });
    }
  }
  return { texts, pages, hasScan: scan !== null };
}

/** Familles de données qu'un bloc consulte. */
function families(block: DataBlock): { text: boolean; page: boolean } {
  const measures = block.type === "table" ? block.measures : block.type === "line" ? block.measures : [block.measure];
  const dimension = block.type === "table" || block.type === "bar" || block.type === "donut" ? block.dimension : null;
  return {
    text: dimension === "document" || (dimension !== "page" && measures.some(isTextMeasure)),
    page: dimension === "page" || (dimension !== "document" && measures.some((m) => !isTextMeasure(m))),
  };
}

export async function resolveOriginalityBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (block.type === "line") return finishLine(block, ctx, block.measures.map(() => ({ points: [], previousPoints: null })), NO_TIME_NOTE);
  let data: OriginalityData;
  try {
    data = await loadOriginality(ctx.siteId);
  } catch (err) {
    console.error("[rapports] lecture impossible", block.source, err instanceof Error ? err.message : "erreur inconnue");
    return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
  }
  const fam = families(block);
  const textOk = data.texts.length > 0;
  const pageOk = data.hasScan;
  // Rien à montrer dans aucune des familles consultées : note de la première.
  const missing = (fam.text && !textOk ? [NO_TEXT_NOTE] : []).concat(fam.page && !pageOk ? [NO_PAGE_SCAN_NOTE] : []);
  const usable = (fam.text && textOk) || (fam.page && pageOk);
  const note = !usable ? (missing[0] ?? NO_TEXT_NOTE) : missing.length > 0 ? missing[0] : fam.text && fam.page ? `${CURRENT_TEXT_NOTE} ${CURRENT_PAGE_NOTE}` : fam.text ? CURRENT_TEXT_NOTE : CURRENT_PAGE_NOTE;

  if (block.type === "metric") {
    const available = isTextMeasure(block.measure) ? textOk : pageOk;
    return finishMetric(block, ctx, available ? originalityMeasure(block.measure, data.texts, data.pages) : null, null, note);
  }
  const measures = block.type === "table" ? block.measures : [block.measure];
  const groups = originalityGroups(block.dimension, measures, data);
  return finishGrouped(block, ctx, groups, note);
}
