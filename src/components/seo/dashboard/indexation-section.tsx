import { cache } from "react";
import { getSiteIndexationStatus } from "@/lib/seo/indexation/read";
import type { SiteIndexationStatus } from "@/lib/seo/indexation/status";
import { HomeIndexationBanner } from "./indexation-banner";

/** Une seule lecture par requête, même quand la section est posée deux fois (bandeau puis invitation). */
const readStatus = cache((siteId: string, now?: Date) => getSiteIndexationStatus(siteId, { now }));

/**
 * Section serveur de la vue d'ensemble : lit les inspections déjà enregistrées (aucune inspection lancée) et affiche le
 * bandeau d'indexation. Une lecture en échec n'empêche jamais la page de s'afficher : la section disparaît.
 */
export async function IndexationOverviewSection({ siteId, now, part }: { siteId: string; now?: Date; part?: "banner" | "invite" }) {
  let status: SiteIndexationStatus | null = null;
  try {
    status = await readStatus(siteId, now);
  } catch (error) {
    console.error("[seo] vue d'ensemble : état d'indexation illisible", error instanceof Error ? error.name : "erreur");
  }
  return status ? <HomeIndexationBanner status={status} part={part} /> : null;
}
