import type { NextRequest } from "next/server";
import { originalityHandler } from "@/lib/seo/originality/route-kit";
import { getOriginalityQuote } from "@/lib/seo/originality/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Devis de l'analyse : pages à lire, relevé Google en cache ou non, coût estimé, textes du site comparés. Aucun effet de bord, aucune
 * dépense. `?paraphrase=1` (ou `true`) ajoute la part IA des reformulations (`aiCostUsd`, incluse dans `estimatedCostUsd`) ; si l'IA est indisponible, `message` le dit sans rien bloquer. Réponse : `{ quote }` où `quote` ajoute au contrat `mode`, `message` et `block` (`mode` « site_only » = sans concurrents ; `block` dit pourquoi l'analyse ne peut pas partir).
 */
export const GET = originalityHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite/devis">) => {
  const { siteId, docId } = await ctx.params;
  const flag = new URL(req.url).searchParams.get("paraphrase");
  const withParaphrase = flag === "1" || flag === "true";
  return json({ quote: await getOriginalityQuote(siteId, docId, {}, { withParaphrase }) });
});
