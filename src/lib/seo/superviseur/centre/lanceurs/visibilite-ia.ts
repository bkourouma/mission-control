import { HttpError } from "@/lib/http";
import { getQuote, startRun, VisibilityHttpError } from "@/lib/seo/ai-visibility/service";
import type { VisibilityQuoteDto } from "@/lib/seo/ai-visibility/api-types";
import type { CentreCodeErreur } from "../types";
import { depassePlafond, formatUsd } from "./plafond";
import { RefusLanceur, type Lanceur, type LanceurDevis } from "./types";

/**
 * Relevé de visibilité IA (modèles IA payants) lancé depuis le centre. Services : `getQuote` (devis) et `startRun` (lancement),
 * ceux de la route `/api/seo/[siteId]/visibilite-ia/releves`, avec le même plafond (`maxCostUsd`).
 *
 * Refus de la route traduits : `run_running` → DEJA_EN_COURS ; `site_archived`, `not_configured`, `no_prompts`, `no_models` →
 * INDISPONIBLE ; `cap_reached`, `cost_changed` → PLAFOND (avec le devis courant).
 */

const CODES: Record<string, CentreCodeErreur> = {
  run_running: "DEJA_EN_COURS",
  site_archived: "INDISPONIBLE",
  not_configured: "INDISPONIBLE",
  no_prompts: "INDISPONIBLE",
  no_models: "INDISPONIBLE",
  cap_reached: "PLAFOND",
  cost_changed: "PLAFOND",
};

function detailOf(dto: VisibilityQuoteDto): string {
  const { prompts, models, calls } = dto.quote;
  return `${prompts} invite${prompts > 1 ? "s" : ""} × ${models.length} modèle${models.length > 1 ? "s" : ""} (${calls} appel${calls > 1 ? "s" : ""})`;
}

/** Devis courant, lu sans dépenser ; null s'il ne peut pas être lu (le refus d'origine est alors gardé sans devis). */
async function devisCourant(siteId: string): Promise<number | null> {
  try {
    return (await getQuote(siteId)).quote.totalUsd;
  } catch {
    return null;
  }
}

export const lanceurVisibiliteIa: Lanceur = {
  actionId: "VISIBILITE_IA",

  async devis(siteId): Promise<LanceurDevis> {
    let dto: VisibilityQuoteDto;
    try {
      dto = await getQuote(siteId);
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) throw new RefusLanceur("INDISPONIBLE", "Site introuvable.");
      throw err;
    }
    const base = { coutUsd: dto.quote.totalUsd, detail: detailOf(dto) };
    if (dto.block) return { ...base, disponible: false, raison: dto.block.message };
    return { ...base, disponible: true };
  },

  async lancer(ctx) {
    if (ctx.maxCostUsd === undefined) {
      throw new RefusLanceur("DEVIS_REQUIS", "Le relevé de visibilité IA est payant : indiquez le coût maximal accepté avant de le lancer.");
    }
    const max = ctx.maxCostUsd;
    // Contrôle préalable sans dépense : un devis hors plafond ne démarre rien.
    const dto = await getQuote(ctx.siteId);
    if (dto.block && dto.block.code !== "cap_reached") {
      throw new RefusLanceur(CODES[dto.block.code] ?? "INDISPONIBLE", dto.block.message);
    }
    if (dto.block?.code === "cap_reached") {
      throw new RefusLanceur("PLAFOND", dto.block.message, { coutUsd: dto.quote.totalUsd });
    }
    if (depassePlafond(dto.quote.totalUsd, max)) {
      throw new RefusLanceur("PLAFOND", `Le relevé est estimé à ${formatUsd(dto.quote.totalUsd)}, au-dessus du plafond accepté (${formatUsd(max)}).`, { coutUsd: dto.quote.totalUsd });
    }

    try {
      const run = await startRun(ctx.siteId, { maxCostUsd: max });
      return { statut: "EN_COURS", refId: run.id, costUsd: dto.quote.totalUsd, message: "Relevé de visibilité IA lancé." };
    } catch (err) {
      if (err instanceof VisibilityHttpError) {
        const code = CODES[err.code];
        if (code === "PLAFOND") throw new RefusLanceur("PLAFOND", err.message, { coutUsd: await devisCourant(ctx.siteId) });
        if (code) throw new RefusLanceur(code, err.message);
      }
      throw err;
    }
  },
};
