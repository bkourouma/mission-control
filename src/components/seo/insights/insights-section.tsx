import { computeInsights } from "@/lib/seo/insights/service";
import type { Insight } from "@/lib/seo/insights/types";
import type { IsoDate } from "@/lib/seo/types";
import { Skeleton } from "@/components/ui/skeleton";
import { InsightsPanel } from "./insights-list";

/**
 * Section serveur asynchrone « Points d'attention », à poser EN TÊTE de la vue d'ensemble dans un <Suspense>
 * (fallback : <InsightsSkeleton />). Lecture en base seulement ; un échec donne un message discret, jamais une page cassée.
 */
export async function InsightsSection({ siteId, latest }: { siteId: string; latest?: IsoDate | null }) {
  let insights: Insight[] | null = null;
  try {
    insights = await computeInsights(siteId, new Date(), { latest });
  } catch (error) {
    console.error("[seo] vue d'ensemble : points d'attention impossibles à calculer", error);
  }
  return <InsightsPanel insights={insights} />;
}

/** Squelette de chargement de la section. */
export function InsightsSkeleton() {
  return <Skeleton className="h-48 w-full rounded-xl" aria-busy="true" />;
}
