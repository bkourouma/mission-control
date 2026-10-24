/** Avertissement NON bloquant d'originalité faible avant l'export ou l'envoi vers WordPress (décision O4). */
import { SCORE_THRESHOLDS, type OriginalityRun } from "@/lib/seo/originality/types";
import { formatRunDate } from "./logic";

export interface PublicationWarning {
  score: number;
  /** Vrai : le texte a changé depuis l'analyse. */
  stale: boolean;
  title: string;
  message: string;
  dateLabel: string;
}

const BASE_MESSAGE =
  "Une grande partie de ce texte ressemble à des textes déjà publiés (concurrents ou autres textes de votre site). Vous pouvez tout de même l'envoyer, mais relisez d'abord les passages signalés dans l'onglet Originalité.";
const STALE_MESSAGE = "Cette note date d'avant vos dernières modifications : relancez l'analyse pour la mettre à jour.";

/** Avertissement à afficher, ou `null` (pas de relevé, ou note d'au moins 60). */
export function publicationWarning(run: OriginalityRun | null | undefined, opts?: { timeZone?: string }): PublicationWarning | null {
  if (!run) return null;
  const score = run.report.score;
  if (score >= SCORE_THRESHOLDS.watch) return null;
  return {
    score,
    stale: run.stale,
    title: `Originalité faible : ${score}/100`,
    message: run.stale ? `${BASE_MESSAGE} ${STALE_MESSAGE}` : BASE_MESSAGE,
    dateLabel: `Analyse du ${formatRunDate(run.createdAt, opts)}`,
  };
}
