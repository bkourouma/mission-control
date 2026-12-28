import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { SectionHeader } from "@/components/seo/ui";
import { buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { RealSpeedPanel } from "@/components/seo/web-vitals";
import { DeviceToggle } from "@/components/seo/audit/speed/device-toggle";
import { MissingKeyNotice } from "@/components/seo/audit/speed/missing-key-notice";
import { isDurableFailure } from "@/components/seo/audit/speed/measure-logic";
import { SpeedMeasurePanel } from "@/components/seo/audit/speed/measure-panel";
import { SpeedDetail } from "@/components/seo/audit/speed/speed-detail";
import { loadSpeed } from "@/components/seo/audit/speed/speed-data";
import { SpeedEmptyState, SpeedOverview } from "@/components/seo/audit/speed/speed-overview";
import { SpeedPagesTable } from "@/components/seo/audit/speed/speed-pages-table";
import {
  buildSpeedRows,
  isSpeedEmpty,
  parseSpeedSearch,
  readingsForDevice,
  speedHref,
} from "@/components/seo/audit/speed/speed-screen-logic";
import { SPEED_DEVICE_LABELS } from "@/lib/seo/audit/types-speed";

export const metadata: Metadata = { title: "Vitesse" };
// Les mesures changent chaque nuit et à la demande : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

export default async function SeoAuditSpeedPage({ params, searchParams }: PageProps<"/seo/[siteId]/audit/vitesse">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const { device, page } = parseSpeedSearch(search);

  const loaded = await loadSpeed(siteId, device, page);
  if (!loaded.ok) {
    return (
      <ErrorState
        title="Impossible de lire les mesures de vitesse"
        description="Les mesures de vitesse n'ont pas pu être lues pour le moment. Réessayez dans un instant."
        action={
          <Link href={speedHref(siteId, device, page)} className={buttonVariants({ variant: "outline" })}>
            Réessayer
          </Link>
        }
      />
    );
  }
  const { summary, detail, archived } = loaded;
  if (!summary) notFound();

  const backHref = speedHref(siteId, device);
  const deviceLabel = SPEED_DEVICE_LABELS[device];
  const home = device === "DESKTOP" ? summary.overview.home.desktop : summary.overview.home.mobile;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <SectionHeader
        as="h2"
        title="Vitesse du site"
        description="Vos pages s'affichent-elles assez vite ? Google en tient compte pour vous classer."
        actions={
          isSpeedEmpty(summary) ? undefined : (
            <DeviceToggle value={device} hrefs={{ MOBILE: speedHref(siteId, "MOBILE", page), DESKTOP: speedHref(siteId, "DESKTOP", page) }} />
          )
        }
      />
      <SpeedMeasurePanel
        siteId={siteId}
        initialRunning={summary.running}
        lastMeasuredAt={summary.lastMeasuredAt}
        archived={archived}
      />

      {isSpeedEmpty(summary) ? (
        <SpeedEmptyState />
      ) : (
        <>
          {page !== null ? (
            detail ? (
              <SpeedDetail
                siteId={siteId}
                url={page}
                device={device}
                detail={detail.reading}
                history={detail.history}
                durableFailure={isDurableFailure(detail.history)}
                backHref={backHref}
                running={summary.running}
                archived={archived}
              />
            ) : (
              <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-card p-4 text-sm">
                Cette page n&apos;est pas dans les mesures.
                <Link href={backHref} className="font-medium underline-offset-2 hover:underline">
                  Retour à toutes les pages
                </Link>
              </p>
            )
          ) : (
            <>
              <SpeedOverview
                device={device}
                home={home}
                stats={summary.devices[device]}
                readings={readingsForDevice(summary, device)}
                homeHref={home ? speedHref(siteId, device, home.url) : undefined}
              />
              <section className="space-y-3" aria-label="Pages mesurées">
                <SectionHeader
                  as="h2"
                  title="Pages mesurées"
                  description={`Note de chaque page sur${deviceLabel.toLowerCase()}. Ouvrez une page pour savoir quoi améliorer.`}
                />
                <SpeedPagesTable rows={buildSpeedRows(summary, device)} deviceLabel={deviceLabel.toLowerCase()} />
              </section>
            </>
          )}
        </>
      )}

      {/* Vitesse mesurée chez les visiteurs du site entier : sous les mesures de laboratoire, hors détail d'une page. Le panneau porte son propre titre. */}
      {page === null && <RealSpeedPanel siteId={siteId} />}
      {!summary.keyState.configured && <MissingKeyNotice />}
    </div>
  );
}
