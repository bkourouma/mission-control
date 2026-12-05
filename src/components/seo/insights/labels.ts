import type { InsightSeverity } from "@/lib/seo/insights/types";

/** Libellé lisible de la gravité (jamais la couleur seule). */
export const SEVERITY_LABEL: Record<InsightSeverity, string> = { critical: "Urgent", warning: "À surveiller", info: "Pour information" };

export const SEVERITY_BADGE_CLASS: Record<InsightSeverity, string> = {
  critical: "bg-urgent/10 text-urgent",
  warning: "bg-high/10 text-high",
  info: "bg-info/10 text-info",
};

export const INSIGHTS_TITLE = "Points d'attention";
export const INSIGHTS_DESCRIPTION = "Ce qui mérite votre attention en premier, calculé à partir de vos données.";
export const INSIGHTS_EMPTY_TEXT = "Rien de particulier à signaler sur les 28 derniers jours.";
export const INSIGHTS_ERROR_TEXT = "Les points d'attention n'ont pas pu être calculés. Le reste de la page n'est pas concerné.";
