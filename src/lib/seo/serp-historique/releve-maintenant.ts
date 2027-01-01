import type { PrismaClient } from "@/generated/prisma/client";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { formatUsdNumber } from "@/lib/format-usd";
import { requestOnDemandRanks } from "@/lib/seo/rank-on-demand";
import { estimerDevisReleve, type DevisReleve } from "@/lib/seo/rank-cost-core";
import { formatDevicesFr, normalizeDevices } from "@/lib/seo/rank-releve-selection";
import { HttpError } from "@/lib/http";
import type { OnDemandResponse } from "@/lib/seo/rank-releve-types";
import { RANK_DEVICES, type RankDevice } from "@/lib/seo/rank-types";

/**
 * « Relever le top 10 maintenant » pour UN mot-clé (appelé par le chat et par un bouton ; aucune route d'API ici).
 *
 * Règle : le devis est TOUJOURS calculé d'abord (simulation de `requestOnDemandRanks`), puis l'envoi n'a lieu que si l'appelant
 * confirme le coût exact du devis (`confirmeUsd`). Jamais de lancement partiel silencieux : si moins de tâches que demandées sont
 * acceptées (plafond, déjà en cours, relevé récent…), le devis le dit et la confirmation porte sur le coût des tâches acceptées.
 * HYPOTHÈSE MÉTIER : cette fonction relève LES DEUX appareils par défaut (les appels existants restent sur l'ordinateur seul).
 */

/** Écart toléré entre le coût confirmé et le coût du devis (dollars). */
export const TOLERANCE_CONFIRMATION_USD = 0.0005;

export interface DevisReleveTop10 extends DevisReleve {
  motCleId: string;
  /** Requête du mot-clé, null si introuvable. */
  motCle: string | null;
  /** Appareils effectivement acceptés par le devis (ordinateur puis mobile). */
  appareils: RankDevice[];
  /** Appareils demandés (ordinateur puis mobile). */
  appareilsDemandes: RankDevice[];
}

export type ResultatReleveTop10 =
  | { statut: "devis"; devis: DevisReleveTop10; reponse: OnDemandResponse; message: string }
  | { statut: "refuse"; devis: DevisReleveTop10; reponse: OnDemandResponse; message: string }
  | { statut: "lance"; devis: DevisReleveTop10; reponse: OnDemandResponse; message: string };

export interface ReleverTop10Options {
  siteId: string;
  motCleId: string;
  /** Défaut : ordinateur ET mobile. */
  appareils?: RankDevice[];
  /** Coût total (dollars) que l'appelant accepte de payer : doit être celui du devis, sinon rien n'est envoyé. */
  confirmeUsd?: number;
  /** null = DataForSEO non configuré (erreur 503 remontée telle quelle). */
  client: DataForSeoClient | null;
  prisma?: PrismaClient;
  now?: Date;
  monthlyCapUsd?: number;
}

const usd = (v: number) => formatUsdNumber(v);
const tachesLabel = (n: number) => `${n} tâche${n > 1 ? "s" : ""}`;

function construireDevis(opts: { motCleId: string; demandes: RankDevice[]; reponse: OnDemandResponse }): DevisReleveTop10 {
  const { reponse } = opts;
  const appareils = normalizeDevices(reponse.accepted.flatMap((a) => (a.device ? [a.device] : [])));
  const motCle = reponse.accepted[0]?.query ?? reponse.refused.find((r) => r.query !== null)?.query ?? null;
  const base = estimerDevisReleve({ motsCles: appareils.length > 0 ? 1 : 0, appareils: appareils.length, budget: reponse.budget });
  return {
    ...base,
    // Le plafond « dépasse » aussi quand une tâche demandée a été refusée pour cause de budget.
    depasseLePlafond: base.depasseLePlafond || reponse.refused.some((r) => r.reason === "cap"),
    motCleId: opts.motCleId,
    motCle,
    appareils,
    appareilsDemandes: opts.demandes,
  };
}

function raisonsDeRefus(reponse: OnDemandResponse): string {
  return reponse.refused.map((r) => (r.device ? `${formatDevicesFr([r.device], true)} : ${r.message}` : r.message)).join(" ");
}

export async function releverTop10Maintenant(opts: ReleverTop10Options): Promise<ResultatReleveTop10> {
  const demandes = normalizeDevices(opts.appareils ?? RANK_DEVICES);
  if (demandes.length === 0) throw new HttpError(400, "Choisissez au moins un appareil.");
  const commun = { client: opts.client, prisma: opts.prisma, siteId: opts.siteId, keywordIds: [opts.motCleId], device: demandes[0]!, now: opts.now, monthlyCapUsd: opts.monthlyCapUsd };

  // Étape 1 : devis (simulation, rien n'est écrit ni envoyé).
  const simulation = await requestOnDemandRanks({ ...commun, devices: demandes, dryRun: true });
  const devis = construireDevis({ motCleId: opts.motCleId, demandes, reponse: simulation });

  if (devis.taches === 0) {
    return { statut: "refuse", devis, reponse: simulation, message: `Aucun relevé possible : ${raisonsDeRefus(simulation) || "rien à lancer."}` };
  }

  const manquants = demandes.filter((d) => !devis.appareils.includes(d));
  const partiel = manquants.length > 0 ? ` ${formatDevicesFr(manquants, true)} non lancé : ${raisonsDeRefus(simulation)}` : "";
  const annonce = `${tachesLabel(devis.taches)} (${formatDevicesFr(devis.appareils)}), ≈ ${usd(devis.coutTotalUsd)} $`;

  // Étape 2 : confirmation exacte du coût annoncé.
  if (opts.confirmeUsd === undefined || !Number.isFinite(opts.confirmeUsd) || Math.abs(opts.confirmeUsd - devis.coutTotalUsd) > TOLERANCE_CONFIRMATION_USD) {
    const faux = opts.confirmeUsd !== undefined ? ` La confirmation (${usd(opts.confirmeUsd)} $) ne correspond pas au devis.` : "";
    return { statut: "devis", devis, reponse: simulation, message: `Devis : ${annonce}.${partiel}${faux} Confirmez pour lancer.` };
  }

  // Étape 3 : envoi réel, uniquement des appareils acceptés par le devis.
  const reponse = await requestOnDemandRanks({ ...commun, devices: devis.appareils });
  const lance = reponse.launched;
  return {
    statut: lance ? "lance" : "refuse",
    devis: lance ? { ...devis, ...construireDevisLance(devis, reponse) } : devis,
    reponse,
    message: lance ? reponse.message : `Aucun relevé lancé : ${raisonsDeRefus(reponse) || reponse.message}`,
  };
}

/** Après l'envoi réel : tâches effectivement acceptées (peuvent être moins nombreuses que le devis si l'état a changé). */
function construireDevisLance(devis: DevisReleveTop10, reponse: OnDemandResponse): Partial<DevisReleveTop10> {
  const appareils = normalizeDevices(reponse.accepted.flatMap((a) => (a.device ? [a.device] : [])));
  const recalcule = estimerDevisReleve({ motsCles: 1, appareils: appareils.length, budget: reponse.budget });
  return { ...recalcule, depasseLePlafond: devis.depasseLePlafond, appareils };
}
