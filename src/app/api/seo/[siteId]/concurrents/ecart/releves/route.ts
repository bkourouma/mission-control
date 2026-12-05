import { z } from "zod";
import { apiHandler, notFound } from "@/lib/http";
import { loadSerpGap } from "@/lib/seo/competitors-data";
import { MAX_GAP_DOMAINS } from "@/lib/seo/competitors-types";
import { normalizeDomain } from "@/lib/seo/sites-schemas";
import { isRankDevice } from "@/lib/seo/rank-types";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_COMPETITORS = MAX_GAP_DOMAINS - 1;
const LIST_ERROR = `Indiquez 1 à ${MAX_COMPETITORS} concurrents (ex. concurrent.com).`;

const competitorsSchema = z
  .string({ error: LIST_ERROR })
  .transform((value, ctx) => {
    const raw = value.split(",").map((s) => s.trim()).filter(Boolean);
    const domains = raw.map((d) => normalizeDomain(d));
    if (raw.length < 1 || raw.length > MAX_COMPETITORS || domains.some((d) => !d)) {
      ctx.addIssue({ code: "custom", message: LIST_ERROR });
      return z.NEVER;
    }
    return [...new Set(domains as string[])];
  });

/**
 * Écart de mots-clés GRATUIT, calculé sur les pages de résultats déjà relevées pour les mots-clés suivis (dernière
 * semaine) : `?concurrents=a.com,b.com&appareil=mobile`. Repli explicite de l'écart Labs (payant) : aucun appel
 * DataForSEO, aucun coût. Réponse : `SerpGapReport` (voir competitors-types.ts) ; 404 si le site est inconnu ; 400 si
 * aucun concurrent ne reste une fois le site et ses sous-domaines retirés.
 */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/ecart/releves">) => {
  const { siteId } = await ctx.params;
  const params = new URL(req.url).searchParams;
  const competitors = competitorsSchema.parse(params.get("concurrents") ?? "");
  const appareil = params.get("appareil");
  const report = await loadSerpGap(siteId, { competitors, device: isRankDevice(appareil) ? appareil : null });
  if (!report) throw notFound("Site");
  return Response.json(report, { headers: NO_STORE });
});
