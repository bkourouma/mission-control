/**
 * Ce qu'un relevé de position permet d'affirmer. Fonctions PURES, partagées par la collecte, les alertes et les lecteurs (serveur et
 * navigateur) : un seul endroit décide si « pas de position » veut dire « absent du top 100 » ou « non mesuré ».
 *
 * `depthRead` null (relevés d'avant son enregistrement) = profondeur inconnue : lecture d'avant conservée (absent = hors top 100).
 */
import { NOT_RANKED_POSITION } from "@/lib/seo/rank-types";

/** `ranked` : rang lu ; `absent` : vraiment hors du top 100 ; `unknown` : non mesuré, à ne jamais compter comme une absence. */
export type RankMeasure = "ranked" | "absent" | "unknown";

/** Filtre Prisma des relevés lisibles (à étaler dans un `where` de `SeoRankCheck`). */
export const READABLE_CHECK = { status: { not: "ERREUR" } } as const;

/** Profondeur lue à partir de laquelle une page de résultats demandée sur 100 rangs est considérée complète. */
export const FULL_DEPTH_READ = 80;

/** Délai laissé à la confirmation automatique avant qu'un relevé `SUSPECT` en attente ne devienne un relevé faible. */
export const CONFIRM_WAIT_MS = 24 * 3_600_000;

export interface MeasuredCheck {
  position: number | null;
  /** Absent = « OK » (données d'avant le statut). */
  status?: string;
  depthRead?: number | null;
}

export interface ConfirmableCheck {
  status?: string;
  confirmStatus?: string;
  checkedAt: Date;
}

/** La page de résultats a-t-elle été lue assez loin pour affirmer une absence ? Profondeur inconnue = oui (comportement d'avant). */
export function isFullDepth(depthRead: number | null | undefined): boolean {
  return depthRead == null || depthRead >= FULL_DEPTH_READ;
}

/**
 * Un rang trouvé reste toujours un rang, quelle que soit la profondeur lue. Sans rang, seul un relevé `OK` lu en entier prouve une
 * absence : erreur, page tronquée et chute non confirmée (`SUSPECT`) sont « non mesurés ».
 */
export function measureCheck(check: MeasuredCheck): RankMeasure {
  if (check.position !== null) return "ranked";
  if ((check.status ?? "OK") !== "OK") return "unknown";
  return isFullDepth(check.depthRead) ? "absent" : "unknown";
}

/** `SUSPECT` dont la confirmation n'est pas arrivée : plafond atteint, expirée, ou toujours en attente après 24 h. */
export function isWeakCheck(check: ConfirmableCheck, now: Date = new Date()): boolean {
  if (check.status !== "SUSPECT" || check.confirmStatus === "CONFIRMED") return false;
  return !isAwaitingConfirmation(check, now);
}

/** `SUSPECT` dont la confirmation peut encore arriver (moins de 24 h) : ne rien conclure, attendre. */
export function isAwaitingConfirmation(check: ConfirmableCheck, now: Date = new Date()): boolean {
  return check.status === "SUSPECT" && check.confirmStatus === "PENDING" && now.getTime() - check.checkedAt.getTime() < CONFIRM_WAIT_MS;
}

/**
 * Position à utiliser dans une COMPARAISON (jamais à afficher) : le rang lu, sinon la borne basse de ce qui est prouvé. Absent d'une
 * page lue jusqu'au rang 18 = au mieux 19e ; absent d'une page complète ou de profondeur inconnue = 100.
 */
export function effectivePosition(check: Pick<MeasuredCheck, "position" | "depthRead">): number {
  if (check.position !== null) return check.position;
  return check.depthRead == null || check.depthRead >= FULL_DEPTH_READ ? NOT_RANKED_POSITION : check.depthRead + 1;
}
