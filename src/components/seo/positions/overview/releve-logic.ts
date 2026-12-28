import { estimateSerpTasksCost } from "@/lib/dataforseo/config";
import type { RankDevice } from "@/lib/seo/rank-types";
import type { KeywordOption, RefusalReason, ReleveRun, RelevesState, WeeklyStatus } from "@/lib/seo/rank-releve-types";

/** Fonctions pures de l'écran « Relever maintenant » et de l'état des relevés (aucun accès réseau ni DOM). */

const NBSP = " ";

/** Montant en dollars, format français : au moins 2 décimales, jusqu'à 3 (0,018 $ ; 42,31 $ ; 50,00 $). */
export function formatUsd(value: number): string {
  const v = Number.isFinite(value) ? value : 0;
  let text = v.toFixed(3);
  if (text.endsWith("0")) text = text.slice(0, -1);
  return `${text.replace(".", ",")}${NBSP}$`;
}

/** Comme `formatUsd`, mais sans « ,00 » pour un montant rond (plafond : « 50 $ »). */
export function formatUsdCompact(value: number): string {
  const text = formatUsd(value);
  return Number.isInteger(value) ? text.replace(",00", "") : text;
}

/** « 18 nov. à 14:32 » (fuseau Europe/Paris). Texte vide si la date est invalide. */
export function formatDateTimeFr(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")} ${get("month")} à ${get("hour")}:${get("minute")}`;
}

/** « aujourd'hui » ou « il y a N j » (jours entiers écoulés ; une date future compte pour aujourd'hui). */
export function relativeDays(iso: string, now: Date = new Date()): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "";
  const days = Math.floor((now.getTime() - time) / 86_400_000);
  return days <= 0 ? "aujourd'hui" : `il y a ${days} j`;
}

/** Ajoute ou retire `id` de la sélection ; un ajout au-delà de `max` est ignoré (la sélection est rendue inchangée). */
export function toggleSelection(selected: readonly string[], id: string, max: number): string[] {
  if (selected.includes(id)) return selected.filter((s) => s !== id);
  if (selected.length >= max) return [...selected];
  return [...selected, id];
}

const REFUSAL_LABELS: Record<RefusalReason, string> = {
  cap: "plafond mensuel",
  already_pending: "déjà en cours",
  recent: "relevé il y a moins d'1 h",
  no_location: "pays inconnu",
  not_found: "mot-clé introuvable",
  rejected: "refusé par le service de relevé",
  send_error: "envoi impossible",
};

export function refusalLabel(reason: RefusalReason): string {
  return REFUSAL_LABELS[reason] ?? "refusé";
}

/** État d'une demande : « en cours… », « terminé le … », « échec : … », « partiel : 2 sur 3, échec : … ». */
export function runStatusLabel(run: ReleveRun): string {
  const failed = run.items.find((i) => i.state === "failed");
  const reason = failed?.message ?? run.message;
  switch (run.status) {
    case "running":
      return "en cours…";
    case "success":
      return run.finishedAt ? `terminé le ${formatDateTimeFr(run.finishedAt)}` : "terminé";
    case "failed":
      return `échec : ${reason}`;
    case "partial": {
      const done = run.items.filter((i) => i.state === "done").length;
      return `partiel : ${done} sur ${run.items.length}, échec : ${reason}`;
    }
  }
}

/** Libellé court du statut d'une demande (badge). */
export function runStatusShort(status: ReleveRun["status"]): string {
  return { running: "en cours", success: "terminé", failed: "échec", partial: "partiel" }[status];
}

const WEEKLY_LABELS: Record<WeeklyStatus, string> = { success: "à jour", running: "en cours", partial: "partiel", failed: "échec", idle: "inactif" };

export function weeklyStatusLabel(status: WeeklyStatus): string {
  return WEEKLY_LABELS[status] ?? "inactif";
}

/** Vrai si une demande ou le relevé hebdomadaire est en cours : l'écran se rafraîchit alors vite. */
export function isActive(state: Pick<RelevesState, "runs" | "weekly"> | null | undefined): boolean {
  if (!state) return false;
  return state.weekly.status === "running" || state.runs.some((r) => r.status === "running");
}

/** Date du dernier relevé du mot-clé pour l'appareil : « relevé le 18 nov. à 14:32 » ou « jamais relevé ». */
export function keywordLastCheckedLabel(option: Pick<KeywordOption, "lastCheckedAt">, device: RankDevice): string {
  const iso = option.lastCheckedAt?.[device] ?? null;
  const text = iso ? formatDateTimeFr(iso) : "";
  return text ? `relevé le ${text}` : "jamais relevé";
}

/** Demandes qui étaient « en cours » dans `prev` et ne le sont plus dans `next` (ou ont disparu) : le tableau serveur doit être relu. */
export function finishedRunIds(prev: readonly ReleveRun[], next: readonly ReleveRun[]): string[] {
  return prev
    .filter((p) => p.status === "running")
    .filter((p) => {
      const n = next.find((r) => r.id === p.id);
      return !n || n.status !== "running";
    })
    .map((p) => p.id);
}

/** Message affiché au-delà de la limite de sélection. */
export function selectionLimitMessage(max: number): string {
  return `${max} mots-clés au plus par relevé : décochez-en un pour en choisir un autre.`;
}

/** « 3 mots-clés · coût estimé 0,018 $ · budget restant 42,31 $ sur 50 $ ». */
export function estimateLine(count: number, estimatedUsd: number, remainingUsd: number, capUsd: number): string {
  const noun = count > 1 ? "mots-clés" : "mot-clé";
  return `${count} ${noun} · coût estimé ${formatUsd(estimatedUsd)} · budget restant ${formatUsd(remainingUsd)} sur ${formatUsdCompact(capUsd)}`;
}

/** Message près du bouton désactivé quand le service de relevé n'est pas relié. */
export const NOT_CONFIGURED_MESSAGE = "Le service de relevé de positions n'est pas encore relié : demandez à l'administrateur de le faire.";

/** Coût unitaire d'un relevé : celui du serveur s'il est connu (> 0), sinon l'estimation partagée (1 tâche SERP standard). Jamais absent. */
export function unitCostUsd(serverUnitUsd: number | null | undefined): number {
  return typeof serverUnitUsd === "number" && Number.isFinite(serverUnitUsd) && serverUnitUsd > 0 ? serverUnitUsd : estimateSerpTasksCost(1);
}

/** « Coût d'un relevé : 0,006 $ · budget restant 42,31 $ » (budget omis s'il est inconnu). */
export function unitCostLine(unitUsd: number, remainingUsd?: number | null): string {
  const budget = typeof remainingUsd === "number" && Number.isFinite(remainingUsd) ? ` · budget restant ${formatUsd(remainingUsd)}` : "";
  return `Coût d'un relevé : ${formatUsd(unitUsd)}${budget}.`;
}
