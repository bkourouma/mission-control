import type { NextRequest } from "next/server";
import { HttpError } from "@/lib/http";
import { getDocument } from "@/lib/seo/writing/documents";
import { loadSite, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

// SQUELETTE du lot 0 : le lot 2 renvoie ici `{ quote: OriginalityQuote }` (sans aucun effet de bord).

/** Devis de l'analyse : pages à lire, SERP en cache ou non, coût estimé. Pas encore disponible : 501 propre. */
export const GET = writingHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite/devis">) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  await getDocument(site.id, docId);
  throw new HttpError(501, "L'analyse d'originalité n'est pas encore disponible.");
});
