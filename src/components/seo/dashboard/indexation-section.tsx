import { getSiteIndexationStatus } from "@/lib/seo/indexation/read";
import type { SiteIndexationStatus } from "@/lib/seo/indexation/status";
import { HomeIndexationBanner } from "./indexation-banner";

/**
 * Section serveur de la vue d'ensemble : lit les inspections déjà enregistrées (aucune inspection lancée) et affiche le
 * bandeau d'indexation. Une lecture en échec n'empêche jamais la page de s'afficher : la section disparaît.
 */
export async function IndexationOverviewSection({ siteId, now }: { siteId: string; now?: Date }) {
  let status: SiteIndexationStatus | null = null;
  try {
    status = await getSiteIndexationStatus(siteId, { now });
  } catch (error) {
    console.error("[seo] vue d'ensemble : état d'indexation illisible", error instanceof Error ? error.name : "erreur");
  }
  return status ? <HomeIndexationBanner status={status} /> : null;
}
