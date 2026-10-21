import { loadSpendSummary, type SpendSummary } from "@/lib/seo/spend-summary";
import { SpendSummaryStrip } from "./spend-summary-strip";

/**
 * Composant serveur autonome pour la page Projets : charge le résumé et l'affiche. Une erreur de lecture (base, estimation)
 * ne casse jamais la page : le résumé est alors simplement omis.
 */
export async function SpendSummarySection() {
  let summary: SpendSummary;
  try {
    summary = await loadSpendSummary();
  } catch (err) {
    console.error("[seo] résumé de dépense DataForSEO indisponible", err instanceof Error ? err.message : "erreur inconnue");
    return null;
  }
  return <SpendSummaryStrip summary={summary} />;
}
