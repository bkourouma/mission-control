/**
 * Résolution des blocs de la source « Visibilité dans les IA » : dernier relevé TERMINÉ du site (SeoAiVisibilityRun au statut
 * DONE, finishedAt renseigné) et ses réponses exploitables (SeoAiVisibilityResult au statut OK).
 *
 * Règles (celles de `summarize` du module de visibilité IA : seules les réponses réussies comptent) :
 *  - `answers` : réponses exploitables ; `mentions` : réponses qui nomment la marque ou le domaine ;
 *  - `citation_rate` : réponses qui citent le domaine du site / réponses exploitables, en FRACTION (0,25 = 25 %), comme toutes
 *    les mesures « percent » des rapports (le rendu multiplie par 100) ; null sans réponse exploitable ;
 *  - dimensions : « model » (identifiant du modèle interrogé) et « prompt » (texte de la question, borné à 120 caractères) ;
 *  - c'est un état COURANT (dernier relevé terminé), indépendant de la période du rapport, sans comparaison ;
 *  - pas d'axe des dates : un bloc « courbe » est vide avec une note ;
 *  - les extraits des réponses, les sources citées et les concurrents ne sont jamais lus.
 */
import { prisma } from "@/lib/db";
import type { DataBlock } from "../types";
import { finishGrouped, finishLine, finishMetric, type GroupRow } from "./common";
import { UNAVAILABLE_NOTE, emptyDataBlock } from "./helpers";
import type { ResolveContext, ResolvedDataBlock } from "./types";

export const NO_AI_RUN_NOTE = "Donnée non disponible : aucun relevé de visibilité dans les IA n'est terminé.";
export const NO_AI_TIME_NOTE = "Cette source n'a pas d'évolution dans le temps.";
export const CURRENT_AI_NOTE = "État actuel : dernier relevé terminé, quelle que soit la période du rapport.";
const PROMPT_MAX = 120;
const MAX_RESULTS = 5000;

/** Une réponse exploitable. */
export interface AiAnswer {
  model: string;
  prompt: string;
  cited: boolean;
  mentioned: boolean;
}

const bound = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Valeur d'une mesure pour ces réponses (fonction pure). Le taux est une fraction ; null sans réponse. */
export function aiMeasure(measure: string, answers: readonly AiAnswer[]): number | null {
  switch (measure) {
    case "answers":
      return answers.length;
    case "mentions":
      return answers.filter((a) => a.mentioned).length;
    case "citation_rate":
      return answers.length === 0 ? null : answers.filter((a) => a.cited).length / answers.length;
    default:
      return null;
  }
}

/** Lignes d'une dimension (fonction pure) : une par modèle ou par question, dans l'ordre d'apparition. */
export function aiGroups(dimension: string, measures: readonly string[], answers: readonly AiAnswer[]): GroupRow[] {
  const groups = new Map<string, AiAnswer[]>();
  for (const a of answers) {
    const label = dimension === "prompt" ? bound(a.prompt.trim() || "Question sans texte", PROMPT_MAX) : a.model.trim() || "Modèle inconnu";
    const list = groups.get(label);
    if (list) list.push(a);
    else groups.set(label, [a]);
  }
  return [...groups].map(([label, list]) => ({ label, values: Object.fromEntries(measures.map((m) => [m, aiMeasure(m, list)])) }));
}

/** Réponses exploitables du dernier relevé terminé, ou null sans relevé terminé. */
export async function loadAiAnswers(siteId: string): Promise<AiAnswer[] | null> {
  const run = await prisma.seoAiVisibilityRun.findFirst({
    where: { siteId, state: "DONE", finishedAt: { not: null } },
    orderBy: [{ finishedAt: "desc" }, { startedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (!run) return null;
  const rows = await prisma.seoAiVisibilityResult.findMany({
    where: { runId: run.id, state: "OK" },
    select: { promptText: true, model: true, cited: true, mentioned: true },
    orderBy: { id: "asc" },
    take: MAX_RESULTS,
  });
  return rows.map((r) => ({ model: r.model, prompt: r.promptText, cited: r.cited, mentioned: r.mentioned }));
}

export async function resolveAiVisibilityBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  if (block.type === "line") return finishLine(block, ctx, block.measures.map(() => ({ points: [], previousPoints: null })), NO_AI_TIME_NOTE);
  let answers: AiAnswer[] | null;
  try {
    answers = await loadAiAnswers(ctx.siteId);
  } catch (err) {
    console.error("[rapports] lecture impossible", block.source, err instanceof Error ? err.message : "erreur inconnue");
    return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
  }
  if (answers === null) return emptyDataBlock(block, ctx, NO_AI_RUN_NOTE);
  if (block.type === "metric") return finishMetric(block, ctx, aiMeasure(block.measure, answers), null, CURRENT_AI_NOTE);
  const measures = block.type === "table" ? block.measures : [block.measure];
  return finishGrouped(block, ctx, aiGroups(block.dimension, measures, answers), CURRENT_AI_NOTE);
}
