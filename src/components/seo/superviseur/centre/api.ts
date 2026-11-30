/**
 * Appels du centre de pilotage (navigateur). Les échecs sont des `ApiError` (`@/lib/api-client`) : 400 = entrée invalide,
 * 501 = fonction pas encore livrée (lots A et B).
 */
import { api } from "@/lib/api-client";
import type { LancerBody, RegleBody } from "@/lib/seo/superviseur/centre/schemas";
import type {
  CentreActionId,
  CentreActionsReponse,
  CentreDevis,
  CentreEtatReponse,
  CentreJournalReponse,
  CentreLancerReponse,
  CentreRegleAuto,
  CentreReglesReponse,
} from "@/lib/seo/superviseur/centre/types";

const BASE = "/api/seo/superviseur/centre";
const enc = encodeURIComponent;

/** Registre des actions (sans fonction). */
export const fetchCentreActions = () => api<CentreActionsReponse>(`${BASE}/actions`);

/** État de chaque action pour chaque site ; `siteIds` absent = tous. */
export const fetchCentreEtat = (siteIds?: string[]) =>
  api<CentreEtatReponse>(`${BASE}/etat${siteIds && siteIds.length > 0 ? `?siteIds=${enc(siteIds.join(","))}` : ""}`);

/** Lance une action pour 1 à 200 sites ; le déclencheur est MANUEL par défaut, RELANCE pour un nouvel essai. */
export const lancerCentreAction = (body: LancerBody) => api<CentreLancerReponse>(`${BASE}/lancer`, { method: "POST", body });

/** Devis d'une action pour un site (ne dépense rien). */
export const fetchCentreDevis = (actionId: CentreActionId, siteId: string) =>
  api<CentreDevis>(`${BASE}/devis?actionId=${enc(actionId)}&siteId=${enc(siteId)}`);

/** Règles d'automatisation. */
export const fetchCentreRegles = () => api<CentreReglesReponse>(`${BASE}/regles`);

/** Crée ou met à jour une règle (`siteId` nul = tous les sites). */
export const saveCentreRegle = (body: RegleBody) => api<{ regle: CentreRegleAuto }>(`${BASE}/regles`, { method: "PUT", body });

/** Supprime la règle d'un site (`siteId` nul = règle globale) : retour au comportement par défaut. */
export const deleteCentreRegle = (actionId: CentreActionId, siteId: string | null = null) =>
  api<{ supprimee: boolean }>(`${BASE}/regles?actionId=${enc(actionId)}${siteId ? `&siteId=${enc(siteId)}` : ""}`, { method: "DELETE" });

/** Journal des exécutions du centre. */
export const fetchCentreJournal = (opts: { siteId?: string; limit?: number } = {}) => {
  const q = new URLSearchParams();
  if (opts.siteId) q.set("siteId", opts.siteId);
  if (opts.limit) q.set("limit", String(opts.limit));
  const qs = q.toString();
  return api<CentreJournalReponse>(`${BASE}/journal${qs ? `?${qs}` : ""}`);
};
