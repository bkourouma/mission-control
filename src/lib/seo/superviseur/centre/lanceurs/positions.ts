import { HttpError } from "@/lib/http";
import { getRankClient } from "@/lib/seo/rank-client";
import { requestOnDemandRanks } from "@/lib/seo/rank-on-demand";
import { DEFAULT_RELEVE_DEVICE, loadKeywordSelection } from "@/lib/seo/rank-releve-selection";
import type { OnDemandResponse, RefusalReason } from "@/lib/seo/rank-releve-types";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import type { CentreCodeErreur } from "../types";
import { depassePlafond, formatUsd } from "./plafond";
import { RefusLanceur, type Lanceur, type LanceurDevis } from "./types";

/**
 * Relevé de positions (DataForSEO, payant) lancé depuis le centre. Service : `requestOnDemandRanks` (celui de la route
 * `/api/seo/[siteId]/positions/releve`), mêmes garde-fous (plafond mensuel, déjà en cours, relevé de moins d'une heure).
 *
 * Choix des mots-clés (règle dans `rank-releve-selection.ts`) : au plus 10 mots-clés suivis ayant un lieu, d'abord les jamais
 * relevés, puis les relevés le plus anciennement. Appareil : ordinateur (premier appareil du relevé hebdomadaire).
 */

const DEVICE = DEFAULT_RELEVE_DEVICE;
const DEVICE_LABEL = RANK_DEVICE_LABELS[DEVICE].toLowerCase();
const NOT_CONFIGURED = "DataForSEO n'est pas configuré : aucun relevé de position ne peut être lancé.";
const SITE_INCONNU = "Site introuvable.";
const NO_KEYWORD = "Aucun mot-clé suivi à relever sur ce site.";
const NO_PLACE = "Aucun mot-clé suivi n'a de pays connu : précisez un lieu dans les paramètres du site ou sur les mots-clés.";

interface Estimation {
  coutUsd: number;
  acceptes: string[];
  detail: string;
  /** Raison française quand rien n'est acceptable. */
  raison?: string;
  /** Raison de refus dominante (pour choisir le code de refus). */
  dominante?: RefusalReason;
}

const pluriel = (n: number): string => (n > 1 ? "s" : "");

function raisonDominante(refused: OnDemandResponse["refused"]): RefusalReason | undefined {
  const counts = new Map<RefusalReason, number>();
  for (const r of refused) counts.set(r.reason, (counts.get(r.reason) ?? 0) + 1);
  let best: RefusalReason | undefined;
  let bestN = 0;
  for (const [reason, n] of counts) {
    if (n > bestN) {
      best = reason;
      bestN = n;
    }
  }
  return best;
}

function messagesRefus(refused: OnDemandResponse["refused"], repli: string): string {
  const uniques = [...new Set(refused.map((r) => r.message))];
  return uniques.length > 0 ? uniques.join(" ") : repli;
}

/** Traduit une erreur du service (site inconnu/archivé, DataForSEO non configuré) en refus lisible. */
function traduire(err: unknown): never {
  if (err instanceof HttpError) {
    if (err.status === 503) throw new RefusLanceur("INDISPONIBLE", NOT_CONFIGURED);
    if (err.status === 404 || err.status === 409 || err.status === 403 || err.status === 400) throw new RefusLanceur("INDISPONIBLE", err.message);
    if (err.status === 402) throw new RefusLanceur("PLAFOND", err.message);
  }
  throw err;
}

/** Sélection + simulation (`dryRun: true`) : rien n'est écrit ni facturé. */
async function estimer(siteId: string): Promise<Estimation> {
  const selection = await loadKeywordSelection({ siteId, device: DEVICE });
  if (!selection) throw new RefusLanceur("INDISPONIBLE", SITE_INCONNU);
  if (selection.keywordIds.length === 0) {
    return { coutUsd: 0, acceptes: [], detail: `0 mot-clé, ${DEVICE_LABEL}`, raison: selection.trackedCount === 0 ? NO_KEYWORD : NO_PLACE };
  }
  const reponse = await requestOnDemandRanks({ client: getRankClient(), siteId, keywordIds: selection.keywordIds, device: DEVICE, dryRun: true }).catch(traduire);
  const acceptes = reponse.accepted.map((a) => a.keywordId);
  const detail = `${acceptes.length} mot${pluriel(acceptes.length)}-clé${pluriel(acceptes.length)}, ${DEVICE_LABEL}`;
  if (acceptes.length === 0) {
    return { coutUsd: 0, acceptes, detail, raison: messagesRefus(reponse.refused, reponse.message), dominante: raisonDominante(reponse.refused) };
  }
  return { coutUsd: reponse.estimatedUsd, acceptes, detail };
}

export const lanceurPositions: Lanceur = {
  actionId: "POSITIONS_RELEVE",

  async devis(siteId): Promise<LanceurDevis> {
    // `getRankClient()` renvoie null sans identifiants : le service répond alors 503, traduit en « non disponible ».
    try {
      const e = await estimer(siteId);
      if (e.raison) {
        const dejaEnCours = e.dominante === "already_pending" || e.dominante === "recent";
        return { coutUsd: e.coutUsd, detail: e.detail, disponible: false, raison: e.raison, ...(dejaEnCours ? { dejaEnCours: true } : {}) };
      }
      return { coutUsd: e.coutUsd, detail: e.detail, disponible: true };
    } catch (err) {
      if (err instanceof RefusLanceur && err.code === "INDISPONIBLE" && err.message !== SITE_INCONNU) return { coutUsd: null, disponible: false, raison: err.message };
      throw err;
    }
  },

  async lancer(ctx) {
    if (ctx.maxCostUsd === undefined) {
      throw new RefusLanceur("DEVIS_REQUIS", "Le relevé de positions est payant : indiquez le coût maximal accepté avant de le lancer.");
    }
    const e = await estimer(ctx.siteId);
    if (e.raison) {
      const code: CentreCodeErreur = e.dominante === "already_pending" || e.dominante === "recent" ? "DEJA_EN_COURS" : "INDISPONIBLE";
      throw new RefusLanceur(code, e.raison);
    }
    if (depassePlafond(e.coutUsd, ctx.maxCostUsd)) {
      throw new RefusLanceur("PLAFOND", `Le relevé coûterait environ ${formatUsd(e.coutUsd)}, au-dessus du plafond accepté (${formatUsd(ctx.maxCostUsd)}).`, { coutUsd: e.coutUsd });
    }

    // Lancement réel : uniquement les mots-clés acceptés par la simulation.
    const reponse = await requestOnDemandRanks({ client: getRankClient(), siteId: ctx.siteId, keywordIds: e.acceptes, device: DEVICE, dryRun: false }).catch(traduire);
    if (!reponse.launched) {
      const dominante = raisonDominante(reponse.refused);
      const code: CentreCodeErreur = dominante === "already_pending" || dominante === "recent" ? "DEJA_EN_COURS" : "INDISPONIBLE";
      throw new RefusLanceur(code, messagesRefus(reponse.refused, reponse.message));
    }
    return {
      statut: "EN_COURS",
      ...(reponse.runId ? { refId: reponse.runId } : {}),
      costUsd: reponse.estimatedUsd,
      message: reponse.message,
    };
  },
};
