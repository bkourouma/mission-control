import type { AiOverviewsResponse } from "@/lib/seo/ai-visibility/ai-overviews";
import type { OverviewDevice, OverviewKeywordRow, OverviewWeekPoint } from "@/lib/seo/ai-visibility/ai-overviews-logic";
import type { TrendSeries } from "@/lib/seo/types";

export type { AiOverviewsResponse };
export type OverviewFilter = "all" | "cited" | "not_cited";

export const FILTER_LABELS: Record<OverviewFilter, string> = { all: "Tous", cited: "Site cité", not_cited: "Site non cité" };
export const DEVICE_LABELS: Record<OverviewDevice, string> = { desktop: "Ordinateur", mobile: "Mobile" };

export function filterRows(rows: readonly OverviewKeywordRow[], filter: OverviewFilter): OverviewKeywordRow[] {
  if (filter === "cited") return rows.filter((r) => r.siteCited);
  if (filter === "not_cited") return rows.filter((r) => !r.siteCited);
  return [...rows];
}

export function devicesLabel(devices: readonly OverviewDevice[]): string {
  return devices.length === 0 ? "Non précisé" : devices.map((d) => DEVICE_LABELS[d]).join(" et ");
}

/** Concurrents cités, en texte : jamais « aucun » quand les occupants n'ont pas été enregistrés. */
export function competitorsLabel(row: Pick<OverviewKeywordRow, "competitors" | "competitorsKnown">): string {
  if (!row.competitorsKnown && row.competitors.length === 0) return "Inconnu (relevé ancien)";
  return row.competitors.length === 0 ? "Aucun" : row.competitors.join(", ");
}

export function otherDomainsLabel(row: Pick<OverviewKeywordRow, "otherDomains" | "otherCount">): string {
  if (row.otherDomains.length === 0) return "";
  const more = row.otherCount - row.otherDomains.length;
  return row.otherDomains.join(", ") + (more > 0 ? ` et ${more} autre${more > 1 ? "s" : ""}` : "");
}

export function summarySentence(s: AiOverviewsResponse["summary"]): string {
  if (s.keywordsRead === 0) return "Aucun mot-clé relevé pour le moment.";
  if (s.withOverview === 0) return "Aucun de vos mots-clés ne déclenche d'aperçu généré par l'IA lors de leur dernier relevé.";
  const own = s.siteCited === 0 ? "votre site n'y est cité pour aucun" : `votre site est cité pour ${s.siteCited}`;
  return `${s.withOverview} mot${s.withOverview > 1 ? "s-clés" : "-clé"} sur ${s.keywordsRead} déclenche${s.withOverview > 1 ? "nt" : ""} un aperçu généré par l'IA ; ${own}.`;
}

/** Deux courbes : mots-clés avec aperçu IA, dont site cité. */
export function weeksToSeries(points: readonly OverviewWeekPoint[]): TrendSeries[] {
  const mk = (id: string, label: string, pick: (p: OverviewWeekPoint) => number): TrendSeries => ({ id, label, points: points.map((p) => ({ date: p.weekStart, value: pick(p) })) });
  return [mk("with-overview", "Mots-clés avec aperçu IA", (p) => p.withOverview), mk("site-cited", "Dont site cité", (p) => p.siteCited)];
}
