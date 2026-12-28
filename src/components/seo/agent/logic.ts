/**
 * Logique pure de l'écran Agent SEO : choix de l'analyse en cours et de la dernière réussie, historique limité, libellés.
 * Aucun import de React ni de Next : testée seule (logic.test.ts).
 */
import { messageEchec, messageLisible } from "@/components/seo/superviseur/messages-lisibles";
import { isActive } from "@/lib/claude-run-events";
import { DEFAULT_RANGE } from "@/lib/analytics";
import { SEARCH_RANGE_DAYS, type SearchRange } from "@/lib/search";
import type { RunDto } from "@/lib/types";

/**
 * Libellé d'une durée en jours, règle UNIQUE de l'Agent : « jour(s) » en toutes lettres (« 1 jour », « 28 jours »), jamais « j ».
 * (« j » reste réservé aux espaces très contraints, graphiques et pastilles, qui n'existent pas dans l'Agent.)
 */
export function daysLabel(days: number): string {
  return `${days} ${days === 1 ? "jour" : "jours"}`;
}

/** Périodes proposées pour une analyse (Search Console ne donne que des journées entières : pas de « 24 heures »). */
export const ANALYSIS_RANGE_ITEMS: readonly { value: SearchRange; label: string }[] = (["7d", "30d", "90d"] as const).map((value) => ({ value, label: daysLabel(SEARCH_RANGE_DAYS[value]) }));

/** Une période d'analyse valide (7, 30 ou 90 jours) ? */
export const isAnalysisRange = (value: unknown): value is SearchRange => typeof value === "string" && ANALYSIS_RANGE_ITEMS.some((i) => i.value === value);

/**
 * Corps du POST /api/analytics/[id]/audits : la période choisie (`range`) part toujours, et valide ; une valeur inconnue
 * retombe sur la période par défaut plutôt que d'être refusée par le serveur.
 */
export function buildAuditRequestBody(range: unknown): { range: SearchRange } {
  return { range: isAnalysisRange(range) ? range : DEFAULT_ANALYSIS_RANGE };
}

/** Période par défaut : celle de l'ancien écran (7 jours). */
export const DEFAULT_ANALYSIS_RANGE: SearchRange = DEFAULT_RANGE === "24h" ? "7d" : DEFAULT_RANGE;

/** Nombre d'analyses visibles dans l'historique tant qu'il n'est pas déplié. */
export const HISTORY_SHOWN = 4;

type AuditLike = Pick<RunDto, "id" | "status" | "createdAt" | "finishedAt" | "summary">;

/** Plus récentes d'abord (l'API les renvoie déjà ainsi : on ne s'y fie pas pour choisir « la dernière »). */
export function sortAudits<T extends Pick<RunDto, "createdAt">>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/** L'analyse en cours (en file ou en exécution), la plus récente. */
export function runningAudit<T extends Pick<RunDto, "createdAt" | "status">>(list: readonly T[]): T | undefined {
  return sortAudits(list).find((a) => isActive(a.status));
}

/** La dernière analyse réussie. */
export function lastSuccessfulAudit<T extends Pick<RunDto, "createdAt" | "status">>(list: readonly T[]): T | undefined {
  return sortAudits(list).find((a) => a.status === "SUCCESS");
}

/** Date à afficher pour une analyse terminée : fin si connue, sinon création. */
export function auditDate(a: Pick<AuditLike, "finishedAt" | "createdAt">): string {
  return a.finishedAt ?? a.createdAt;
}

export interface HistoryView<T> {
  shown: T[];
  /** Nombre d'analyses masquées. */
  hidden: number;
  /** Libellé du bouton, ou null s'il n'y a rien à déplier. */
  toggleLabel: string | null;
}

/** Historique : les `limit` plus récentes, ou tout si `expanded`. */
export function historyView<T extends Pick<RunDto, "createdAt">>(list: readonly T[], expanded: boolean, limit = HISTORY_SHOWN): HistoryView<T> {
  const sorted = sortAudits(list);
  const shown = expanded ? sorted : sorted.slice(0, limit);
  const hidden = sorted.length - shown.length;
  const toggleLabel = sorted.length <= limit ? null : expanded ? "Réduire" : `Afficher les ${sorted.length} dernières`;
  return { shown, hidden, toggleLabel };
}

/** Ligne de détail d'une analyse dans l'historique : erreur éventuelle. */
export function auditErrorLabel(error: string | null | undefined): string | null {
  const text = error?.trim();
  return text ? messageLisible(text) : null;
}

export type AgentMode = "unlinked" | "archived" | "running" | "ready";

/** Ce que l'écran propose : relier Umami, lecture seule (site archivé), suivre l'analyse en cours, ou lancer. */
export function agentMode(input: { linked: boolean; archived: boolean; running: boolean }): AgentMode {
  if (!input.linked) return "unlinked";
  if (input.running) return "running";
  if (input.archived) return "archived";
  return "ready";
}

/** Message d'erreur affichable pour un rafraîchissement en échec : jamais un message vide. */
export function loadErrorMessage(error: unknown): string {
  return messageEchec(error, "Les analyses n'ont pas pu être chargées.");
}
