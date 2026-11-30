import type { SyncRefusal } from "@/lib/seo/gsc-import";

/** Réponse HTTP (code + message français) de chaque refus de la relance manuelle de la collecte Search Console. */
export const GSC_SYNC_REFUSALS: Record<SyncRefusal, { status: number; message: string }> = {
  "not-found": { status: 404, message: "Site introuvable." },
  archived: { status: 400, message: "Ce site est archivé : plus aucune mise à jour n'est faite." },
  "no-property": { status: 400, message: "Aucune propriété Search Console n'est configurée pour ce site : renseignez-la dans les paramètres." },
  "not-configured": { status: 503, message: "Search Console n'est pas configuré sur le serveur (GSC_CREDENTIALS manquant)." },
  "already-running": { status: 409, message: "Une collecte Search Console est déjà en cours pour ce site." },
};
