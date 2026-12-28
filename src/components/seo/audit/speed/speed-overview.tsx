import { ArrowRight, CircleAlert, Gauge } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiCard, SectionHeader, formatDecimal, formatPercent } from "@/components/seo/ui";
import { SPEED_DEVICE_LABELS, type PageSpeedReading, type SpeedDevice } from "@/lib/seo/audit/types-speed";
import type { SpeedDeviceStats } from "@/lib/seo/speed/read-types";
import { Distribution } from "./distribution";
import { LabScore } from "./lab-score";
import { distributionOf, goodShareOf, plainSpeedMessage, scopeLabel } from "./speed-logic";
import { VitalsCard } from "./vitals-card";

/** Encart d'erreur de mesure, lisible et sans valeur technique. */
export function MeasureError({ message, title }: { message: string; title: string }) {
  return (
    <div role="alert" className="flex min-w-0 items-start gap-3 rounded-xl border border-urgent/40 bg-urgent/5 p-4">
      <CircleAlert className="mt-0.5 size-5 shrink-0 text-urgent" aria-hidden />
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm break-words text-muted-foreground">{plainSpeedMessage(message)}</p>
      </div>
    </div>
  );
}

/** Aucune mesure encore : explique le rythme des mesures. */
export function SpeedEmptyState() {
  return (
    <EmptyState
      bordered
      icon={<Gauge />}
      title="Aucune mesure de vitesse pour l'instant"
      description="Cet écran dit si vos pages s'affichent assez vite. Les mesures sont lancées chaque nuit, après l'audit du site. Vous pouvez aussi en lancer une maintenant avec le bouton « Mesurer maintenant »."
    />
  );
}

const vitalsTitle = (r: PageSpeedReading) => (r.crux ? `Vos vrais visiteurs (${scopeLabel(r.crux.scope).toLowerCase()})` : "Vos vrais visiteurs");

/** Page d'accueil (Core Web Vitals et test en laboratoire) puis répartition des pages pour l'appareil choisi. */
export function SpeedOverview({
  device,
  home,
  stats,
  readings,
  homeHref,
}: {
  device: SpeedDevice;
  home: PageSpeedReading | null;
  stats: SpeedDeviceStats;
  readings: PageSpeedReading[];
  /** Détail de la page d'accueil (conseils). */
  homeHref?: string;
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
            {homeHref && (
              <Link href={homeHref} className={buttonVariants({ variant: "outline" })}>
                Voir quoi améliorer sur l&apos;accueil
                <ArrowRight aria-hidden />
              </Link>
            )}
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
            label="Note labo moyenne"
            value={stats.averageLabScore === null ? "—" : `${formatDecimal(stats.averageLabScore, 1)} / 100`}
            help="Moyenne des notes labo : note sur 100 donnée par le test automatique de Google."
          />
        </div>
        <Distribution readings={readings} />
      </section>
    </>
  );
}
