import type { SitePurgeState } from "@/lib/seo/sites-types";

/** Délai entre deux rafraîchissements tant qu'une purge est en cours. */
export const PURGE_REFRESH_MS = 5000;

/** Un message par source en cours de suppression, dans l'ordre Search Console puis GA4. PUR (testé). */
export function purgeMessages(purging: SitePurgeState | undefined | null): string[] {
  const out: string[] = [];
  if (purging?.gsc) out.push(purgeMessage("Search Console"));
  if (purging?.ga4) out.push(purgeMessage("GA4"));
  return out;
}

function purgeMessage(source: string): string {
  return `Suppression des anciennes données ${source} en cours. Les nouvelles données seront importées une fois la suppression terminée ; les chiffres peuvent être incomplets d'ici là.`;
}

/** Faut-il rafraîchir la page ? Oui tant qu'une purge est en cours et que l'onglet est visible. */
export function shouldAutoRefresh(purging: SitePurgeState | undefined | null, visible: boolean): boolean {
  return visible && purgeMessages(purging).length > 0;
}
