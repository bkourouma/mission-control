import type { NextRequest } from "next/server";
import { originalityHandler } from "@/lib/seo/originality/route-kit";
import { getOriginalityQuote } from "@/lib/seo/originality/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Devis de l'analyse : pages à lire, relevé Google en cache ou non, coût estimé, textes du site comparés. Aucun effet de bord, aucune
 * dépense. Réponse : `{ quote }` où `quote` ajoute au contrat `mode`, `message` et `block` (`mode` « site_only » = sans concurrents ; `block` dit pourquoi l'analyse ne peut pas partir).
 */
export const GET = originalityHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite/devis">) => {
  const { siteId, docId } = await ctx.params;
  return json({ quote: await getOriginalityQuote(siteId, docId) });
});
