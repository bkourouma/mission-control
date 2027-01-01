import { z } from "zod";
import { apiHandler, HttpError, readJson } from "@/lib/http";
import { getRankClient } from "@/lib/seo/rank-client";
import { requestOnDemandRanks } from "@/lib/seo/rank-on-demand";
import { loadRelevesState } from "@/lib/seo/rank-releve-state";
import { ON_DEMAND_MAX_KEYWORDS } from "@/lib/seo/rank-releve-types";

export const dynamic = "force-dynamic";

const KEYWORDS_MESSAGE = `Choisissez entre 1 et ${ON_DEMAND_MAX_KEYWORDS} mots-clés.`;

const bodySchema = z.object({
  keywordIds: z
    .array(z.string().trim().min(1, KEYWORDS_MESSAGE), { error: KEYWORDS_MESSAGE })
    .min(1, KEYWORDS_MESSAGE)
    .max(ON_DEMAND_MAX_KEYWORDS, KEYWORDS_MESSAGE),
  device: z.enum(["desktop", "mobile"], { error: "L'appareil doit être « desktop » ou « mobile »." }),
  dryRun: z.boolean({ error: "« dryRun » doit être un booléen." }).optional(),
  acceptedUsd: z.number({ error: "« acceptedUsd » doit être un montant." }).nonnegative("« acceptedUsd » doit être un montant.").optional(),
});

const usd = (value: number) => `${value.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} $`;

type Ctx = { params: Promise<{ siteId: string }> };

/** État des relevés de positions d'un site : mots-clés relevables, demandes à la demande récentes, relevé hebdomadaire. */
export const GET = apiHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const state = await loadRelevesState({ siteId });
  return Response.json(state, { headers: { "Cache-Control": "no-store" } });
});

/**
 * Lance un relevé de positions à la demande (10 mots-clés au plus, file standard DataForSEO) ; `dryRun` : estimation sans rien envoyer.
 * `acceptedUsd` (montant confirmé à l'écran) : refus 409, sans rien envoyer, si le devis recalculé est plus élevé.
 */
export const POST = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const parsed = bodySchema.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Données invalides.");
  const { acceptedUsd, ...body } = parsed.data;
  const client = getRankClient();
  if (acceptedUsd !== undefined && !body.dryRun) {
    const quote = await requestOnDemandRanks({ client, siteId, ...body, dryRun: true });
    if (quote.estimatedUsd > acceptedUsd + 1e-9) {
      throw new HttpError(409, `Le devis a changé : ${usd(quote.estimatedUsd)} au lieu de ${usd(acceptedUsd)}. Rien n'a été envoyé ni facturé : demandez un nouveau devis.`);
    }
  }
  const result = await requestOnDemandRanks({ client, siteId, ...body });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
