import { OverviewNotice, OverviewPanel } from "@/components/seo/dashboard/overview-panel";
import type { OverviewLinks } from "@/lib/seo/dashboard-overview";
import { loadWeeklyForecast, type ForecastResult } from "@/lib/seo/forecast/service";
import { ForecastChart } from "./forecast-chart";
import { forecastSummary } from "./logic";

export const FORECAST_TITLE = "Prévision des clics";
export const FORECAST_DESCRIPTION = "Estimation sur 12 semaines, à partir de l'historique Search Console ; ce n'est pas un engagement.";

/**
 * Section serveur asynchrone de la vue d'ensemble, à poser dans son propre <Suspense> :
 * `<ForecastSection siteId={site.id} links={links} />`. Masquée (rien) sans propriété Search Console
 * ou avec moins de 12 semaines d'historique ; discrète en cas d'erreur de lecture.
 */
export async function ForecastSection({ siteId, links }: { siteId: string; links?: Pick<OverviewLinks, "searchConsole"> }) {
  let data: ForecastResult | null = null;
  try {
    data = await loadWeeklyForecast(siteId);
  } catch (error) {
    console.error("[seo] vue d'ensemble : prévision des clics impossible", error);
  }
  if (!data) {
    return (
      <OverviewPanel title={FORECAST_TITLE} description={FORECAST_DESCRIPTION}>
        <OverviewNotice title="La prévision n'a pas pu être chargée">Le reste de la page n&apos;est pas concerné. Rechargez la page dans un instant.</OverviewNotice>
      </OverviewPanel>
    );
  }
  if (data.state !== "ok") return null;
  const summary = forecastSummary(data);
  return (
    <OverviewPanel title={FORECAST_TITLE} description={FORECAST_DESCRIPTION} href={links?.searchConsole} linkLabel="Search Console">
      <p className="text-sm font-medium">{summary}</p>
      <ForecastChart data={data} summary={summary} />
      <p className="text-xs text-muted-foreground">
        Méthode : lissage exponentiel à tendance amortie sur {data.weeksOfHistory} semaines complètes (lundi au dimanche). La fourchette s&apos;élargit avec l&apos;horizon.
      </p>
    </OverviewPanel>
  );
}
