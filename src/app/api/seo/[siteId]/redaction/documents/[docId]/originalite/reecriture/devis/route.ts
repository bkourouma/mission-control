import type { NextRequest } from "next/server";
import { quoteRewrite } from "@/lib/seo/originality/rewrite/service";
import { rewriteHandler } from "@/lib/seo/originality/rewrite/route-kit";
import { rewriteBodySchema } from "@/lib/seo/originality/rewrite/schemas";
import { json, readBody } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Devis de la réécriture anti-reprise (corps `{ runId, passageIndexes }`). Aucun appel IA, aucune dépense, rien d'écrit.
 * Ordre des contrôles : 404 (site, texte, relevé), 409 (site archivé, `run_stale`), 400 (indices invalides, plus de 10),
 * 503 (IA non configurée), 402 (plafond IA). Le corps n'est lu qu'à l'intérieur du service, après les 404 site et document, et avant le 404 relevé et le 409 site archivé.
 * Réponse : `{ passages, estimatedCostUsd }` (sans enveloppe).
 */
export const POST = rewriteHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite/reecriture/devis">) => {
  const { siteId, docId } = await ctx.params;
  return json(await quoteRewrite(siteId, docId, () => readBody(req, rewriteBodySchema)));
});
