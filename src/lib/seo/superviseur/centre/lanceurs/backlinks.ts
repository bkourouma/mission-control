import { transmettreCoutFacture } from "@/lib/dataforseo/cout-facture";
import { HttpError } from "@/lib/http";
import { clientOf, defaultBacklinksDeps } from "@/lib/seo/backlinks/deps";
import { runSurveyForSite, surveyQuoteOf } from "@/lib/seo/backlinks/service";
import { CodedHttpError, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { depassePlafond, formatUsd } from "./plafond";
import { RefusLanceur, type Lanceur, type LanceurDevis } from "./types";

/**
 * Relevé de backlinks (DataForSEO, payant) lancé depuis le centre. Services : `surveyQuoteOf` (devis, sans dépense) et
 * `runSurveyForSite` (relevé), ceux de la route `/api/seo/[siteId]/backlinks/releve`.
 *
 * Devis : coût à payer du relevé (0 $ si tout vient du cache de 30 jours). Indisponible : DataForSEO non configuré, site archivé,
 * plafond mensuel dépassé. Refus de la route traduits : 409 `site_archived`, 503 `not_configured`, 403 `subscription_missing` →
 * INDISPONIBLE ; 402 `cap_reached`, 409 `cost_changed` → PLAFOND. Le relevé tourne en tâche de fond (`enFond`).
 */

const MESSAGE_ECHEC_FOND = "Le relevé de backlinks a échoué.";
const NOT_CONFIGURED = "DataForSEO n'est pas configuré : aucun relevé de backlinks ne peut être lancé.";
const ARCHIVED = "Ce site est archivé : plus aucun appel payant n'est lancé. Désarchivez-le pour lancer un relevé.";
const CAP = "Le plafond mensuel DataForSEO est insuffisant pour ce relevé : attendez le mois suivant.";

async function chargerSite(siteId: string) {
  try {
    return await loadKeywordSite(siteId);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) throw new RefusLanceur("INDISPONIBLE", "Site introuvable.");
    throw err;
  }
}

/** Traduit un refus connu de la route de rubrique en refus du centre ; les autres erreurs sont renvoyées telles quelles. */
function traduire(err: unknown, coutUsd: number | null): unknown {
  if (err instanceof CodedHttpError) {
    if (err.code === "cap_reached" || err.code === "cost_changed") return new RefusLanceur("PLAFOND", err.message, { coutUsd });
    if (err.code === "site_archived" || err.code === "not_configured" || err.code === "subscription_missing") {
      return new RefusLanceur("INDISPONIBLE", err.message);
    }
  }
  return err;
}

export const lanceurBacklinks: Lanceur = {
  actionId: "BACKLINKS_RELEVE",

  async devis(siteId): Promise<LanceurDevis> {
    const site = await chargerSite(siteId);
    const deps = defaultBacklinksDeps();
    const { quote } = await surveyQuoteOf(deps, site, false);
    const base = {
      coutUsd: quote.payableUsd,
      detail: quote.allCached ? "Relevé complet, tout vient du cache de 30 jours" : "Relevé complet du site",
    };
    if (site.archivedAt) return { ...base, disponible: false, raison: ARCHIVED };
    if (clientOf(deps) === null) return { ...base, disponible: false, raison: NOT_CONFIGURED };
    if (quote.exceedsCap) return { ...base, disponible: false, raison: CAP };
    return { ...base, disponible: true };
  },

  async lancer(ctx) {
    if (ctx.maxCostUsd === undefined) {
      throw new RefusLanceur("DEVIS_REQUIS", "Le relevé de backlinks est payant : indiquez le coût maximal accepté avant de le lancer.");
    }
    const max = ctx.maxCostUsd;
    const site = await chargerSite(ctx.siteId);
    const deps = defaultBacklinksDeps();
    if (site.archivedAt) throw new RefusLanceur("INDISPONIBLE", ARCHIVED);
    if (clientOf(deps) === null) throw new RefusLanceur("INDISPONIBLE", NOT_CONFIGURED);
    const { quote } = await surveyQuoteOf(deps, site, false);
    if (quote.exceedsCap) throw new RefusLanceur("PLAFOND", CAP, { coutUsd: quote.payableUsd });
    if (depassePlafond(quote.payableUsd, max)) {
      throw new RefusLanceur("PLAFOND", `Le relevé coûterait ${formatUsd(quote.payableUsd)}, au-dessus du plafond accepté (${formatUsd(max)}).`, {
        coutUsd: quote.payableUsd,
      });
    }

    // Tâche de fond : la promesse est rendue au dispatcher, qui clôt la ligne du journal ; aucun rejet non géré.
    const enFond = runSurveyForSite(deps, site, { maxCostUsd: max, actualiser: false }).then(
      (result) => ({
        message: `Relevé terminé : ${result.snapshot.totalBacklinks ?? 0} liens, ${result.snapshot.referringDomains ?? 0} domaines référents`,
        costUsd: result.costUsd,
        refId: result.snapshot.id,
      }),
      (err: unknown) => {
        const t = transmettreCoutFacture(err, traduire(err, quote.payableUsd));
        // Seuls les refus connus (RefusLanceur / HttpError) ont un message sûr : on relance l'erreur d'origine (le dispatcher ne reprend le
        // message que pour ces classes) ; toute autre erreur reste générique.
        if (t instanceof RefusLanceur || t instanceof HttpError || t instanceof CodedHttpError) throw t;
        throw transmettreCoutFacture(err, new Error(MESSAGE_ECHEC_FOND));
      },
    );
    enFond.catch(() => undefined);
    return { statut: "EN_COURS", costUsd: quote.payableUsd, message: "Relevé de backlinks lancé en tâche de fond.", enFond };
  },
};
