import Link from "next/link";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { SectionHeader } from "@/components/seo/ui";
import { SPEED_DEVICE_LABELS, type PageSpeedReading, type SpeedDevice } from "@/lib/seo/audit/types-speed";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import type { SpeedHistoryPoint } from "@/lib/seo/speed/read-types";
import { LabScore } from "./lab-score";
import { PageRemeasure } from "./page-remeasure";
import { RecommendationsList } from "./recommendations-list";
import { formatMeasureDate, scopeLabel } from "./speed-logic";
import { SpeedHistoryChart } from "./speed-history-chart";
import { MeasureError } from "./speed-overview";
import { VitalsCard } from "./vitals-card";

/** Détail d'une page : indicateurs, recommandations, historique et nouvelle mesure. */
export function SpeedDetail({
  siteId,
  url,
  device,
  detail,
  history,
  durableFailure,
  backHref,
  running,
  archived,
}: {
  siteId: string;
  url: string;
  device: SpeedDevice;
  detail: PageSpeedReading | null;
  history: SpeedHistoryPoint[];
  durableFailure: boolean;
  backHref: string;
  running: boolean;
  archived?: boolean;
}) {
  const external = safeHttpUrl(url);
  const label = SPEED_DEVICE_LABELS[device].toLowerCase();
  return (
    <section className="space-y-4" aria-label="Détail de la page">
      <Link
        href={backHref}
        className="inline-flex min-h-8 items-center gap-1 text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline pointer-coarse:min-h-10"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Retour à toutes les pages
      </Link>
      <SectionHeader
        as="h2"
        title={url}
        description={`Mesure sur ${label}${detail ? ` du ${formatMeasureDate(detail.date)}` : ""}.`}
        actions={
          external ? (
            <a
              href={external}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1 text-sm underline-offset-2 hover:underline pointer-coarse:min-h-10"
            >
              Ouvrir la page
              <ExternalLink className="size-4" aria-hidden />
              <span className="sr-only">(nouvel onglet)</span>
            </a>
          ) : undefined
        }
        className="[&_h2]:break-all"
      />

      {detail === null ? (
        <p role="status" className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          Aucune mesure n&apos;est disponible pour cette page sur {label}.
        </p>
      ) : (
        <>
          {detail.error && <MeasureError title="La dernière mesure de cette page a échoué" message={detail.error} />}
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <VitalsCard crux={detail.crux} title={detail.crux ? `Vos vrais visiteurs (${scopeLabel(detail.crux.scope).toLowerCase()})` : "Vos vrais visiteurs"} />
            <LabScore lab={detail.lab} />
          </div>
          <RecommendationsList recommendations={detail.recommendations} />
        </>
      )}

      <SpeedHistoryChart points={history} />
      <PageRemeasure siteId={siteId} url={url} durableFailure={durableFailure} initialRunning={running} archived={archived} />
    </section>
  );
}
