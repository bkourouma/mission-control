import type { NextRequest } from "next/server";
import { runRewrite } from "@/lib/seo/originality/rewrite/service";
import { rewriteHandler } from "@/lib/seo/originality/rewrite/route-kit";
import { rewriteBodySchema } from "@/lib/seo/originality/rewrite/schemas";
import { json, readBody } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Propose une réécriture IA des passages repris du dernier relevé (corps `{ runId, passageIndexes, maxCostUsd }` : le coût du devis
 * que l'utilisateur a vu). Ne modifie rien : le texte du document et les relevés restent intacts, l'utilisateur applique les
 * propositions lui-même. Ordre des contrôles : 404 (site, texte, relevé), 409 (site archivé, `run_stale`), 400 (indices invalides,
 * plus de 10, `maxCostUsd`), 503 (IA non configurée), 402 (plafond IA), 409 `cost_changed` (avec `quote` à jour).
 * Le corps n'est lu qu'à l'intérieur du service, après les 404 site et document, et avant le 404 relevé et le 409 site archivé. Réponse : `{ proposals, costUsd }` (sans enveloppe).
 */
export const POST = rewriteHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite/reecriture">) => {
  const { siteId, docId } = await ctx.params;
  return json(await runRewrite(siteId, docId, () => readBody(req, rewriteBodySchema)));
});
