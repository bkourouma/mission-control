/** Ce qu'il faut faire pour débloquer une fusion, en une phrase. Logique pure, partagée par l'écran et le journal. */
import type { PublicationBlockersReport } from "./types";

/** Conseil correspondant au blocage, ou null si la fusion n'est pas bloquée. */
export function unblockAdvice(report: PublicationBlockersReport): string | null {
  if (!report.blocked) return null;
  if (report.unavailable) return "Réessayez dans une minute.";
  if (report.inconclusive) return "Réessayez quand le site répond de nouveau.";
  if (report.override?.reason === "unrelated_errors") {
    return "Corrigez d'abord ces problèmes en ligne puis relancez un audit du site, ou demandez la fusion au superviseur dans le chat : il vous fera confirmer.";
  }
  if (report.override) {
    return "Attendez un site d'essai sans nouvelle erreur pour la version actuelle de la PR, ou demandez la fusion au superviseur dans le chat : il vous fera confirmer.";
  }
  if (report.blockers.some((b) => b.code === "build_failed" || b.code === "preview_failed")) {
    return "Corrigez la PR : son site d'essai est refait après chaque nouveau commit.";
  }
  return "Corrigez d'abord ces problèmes en ligne, ou fusionnez la PR qui les corrige, puis relancez un audit du site.";
}
