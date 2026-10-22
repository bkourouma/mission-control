import { CircleAlert } from "lucide-react";
import { KpiCard, SectionHeader, formatDecimal, formatPercent } from "@/components/seo/ui";
import { SPEED_DEVICE_LABELS, type PageSpeedReading, type SpeedDevice } from "@/lib/seo/audit/types-speed";
import type { SpeedDeviceStats } from "@/lib/seo/speed/read-types";
import { Distribution } from "./distribution";
import { LabScore } from "./lab-score";
import { distributionOf, goodShareOf, scopeLabel } from "./speed-logic";
import { VitalsCard } from "./vitals-card";

/** Encart d'erreur de mesure, lisible et sans valeur technique. */
export function MeasureError({ message, title }: { message: string; title: string }) {
  return (
    <div role="alert" className="flex min-w-0 items-start gap-3 rounded-xl border border-urgent/40 bg-urgent/5 p-4">
      <CircleAlert className="mt-0.5 size-5 shrink-0 text-urgent" aria-hidden />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}

/** Aucune mesure encore : explique le rythme des mesures. */
export function SpeedEmptyState() {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
      <p className="text-sm font-medium">Aucune mesure de vitesse pour l&apos;instant</p>
      <p className="max-w-md text-sm text-muted-foreground">
        Les mesures sont lancées chaque nuit, après l&apos;audit du site. Vous pouvez aussi en lancer une maintenant avec le bouton « Mesurer maintenant ».
      </p>
    </div>
  );
}

const vitalsTitle = (r: PageSpeedReading) => (r.crux ? `Core Web Vitals (${scopeLabel(r.crux.scope).toLowerCase()})` : "Core Web Vitals");

/** Page d'accueil (Core Web Vitals et test en laboratoire) puis répartition des pages pour l'appareil choisi. */
export function SpeedOverview({
  device,
  home,
  stats,
  readings,
}: {
  device: SpeedDevice;
  home: PageSpeedReading | null;
  stats: SpeedDeviceStats;
  readings: PageSpeedReading[];
}) {
  const label = SPEED_DEVICE_LABELS[device].toLowerCase();
  const dist = distributionOf(readings);
  const n = dist.total;
  return (
    <>
      <section className="space-y-3" aria-label="Page d'accueil">
        <SectionHeader as="h2" title="Page d'accueil" description={`Mesure de la page d'accueil sur ${label}.`} />
        {home === null ? (
          <p role="status" className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            La page d&apos;accueil n&apos;a pas encore été mesurée sur {label}.
          </p>
        ) : (
          <>
            {home.error && <MeasureError title="La mesure de la page d'accueil a échoué" message={home.error} />}
            <div className="grid min-w-0 gap-4 lg:grid-cols-2">
              <VitalsCard crux={home.crux} title={vitalsTitle(home)} />
              <LabScore lab={home.lab} />
            </div>
          </>
        )}
      </section>

      <section className="space-y-3" aria-label="Répartition des pages">
        <SectionHeader as="h2" title="Répartition des pages" description={`Où en sont les pages mesurées sur ${label}.`} />
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <KpiCard
            label="Part de bonnes pages"
            value={formatPercent(goodShareOf(dist), 0)}
            help="Part des pages notées dont la note est « Bon »."
            hint={`${n} page${n > 1 ? "s" : ""} mesurée${n > 1 ? "s" : ""}`}
          />
          <KpiCard
            label="Note moyenne de laboratoire"
            value={stats.averageLabScore === null ? "—" : `${formatDecimal(stats.averageLabScore, 1)} / 100`}
            help="Moyenne des notes de performance de laboratoire (0 à 100)."
          />
        </div>
        <Distribution readings={readings} />
      </section>
    </>
  );
}
