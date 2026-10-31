import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { findReport, findSite, listReports } from "@/app/api/seo/[siteId]/autopilote/serialisation";
import { EtatDesLieuxView } from "@/components/seo/autopilote/etat-des-lieux/etat-des-lieux-view";
import { isWeekKey, type EmptyReason } from "@/components/seo/autopilote/etat-des-lieux/logic";
import { isAutopilotCycleEnabled } from "@/lib/seo/autopilote/config";
import { loadEffectivePolicy } from "@/lib/seo/autopilote/politique";

export const metadata: Metadata = { title: "État des lieux" };
// Un rapport est produit chaque semaine et son versement évolue : jamais de mise en cache de la page.
export const dynamic = "force-dynamic";

/** Pourquoi aucun état des lieux n'existe : interrupteur général coupé, site inactif (désactivé ou sans dépôt), ou simple attente de lundi. */
async function emptyReason(siteId: string): Promise<EmptyReason> {
  if (!isAutopilotCycleEnabled()) return "ENV_DISABLED";
  try {
    return (await loadEffectivePolicy(siteId)).active ? "READY" : "SITE_INACTIVE";
  } catch {
    return "READY";
  }
}

/** État des lieux hebdomadaire du site : dernier rapport, ou la semaine choisie dans l'adresse (`?semaine=2026-W44`). */
export default async function EtatDesLieuxPage({ params, searchParams }: PageProps<"/seo/[siteId]/autopilote">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  const site = await findSite(siteId);
  if (!site) notFound();

  const raw = Array.isArray(search.semaine) ? search.semaine[0] : search.semaine;
  const wanted = isWeekKey(raw) ? raw : undefined;
  const [history, chosen] = await Promise.all([listReports(siteId), wanted ? findReport(siteId, wanted) : Promise.resolve(null)]);
  const detail = chosen ?? (await findReport(siteId));
  const missingWeek = raw && !chosen ? raw.slice(0, 20) : null;

  return (
    <EtatDesLieuxView
      siteId={site.id}
      siteName={site.name}
      domain={site.domain}
      detail={detail}
      history={history}
      emptyReason={detail ? "READY" : await emptyReason(siteId)}
      missingWeek={detail ? missingWeek : null}
    />
  );
}
