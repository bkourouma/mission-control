import type { NextRequest } from "next/server";
import { originalityHandler } from "@/lib/seo/originality/route-kit";
import { runOriginalityRequestSchema } from "@/lib/seo/originality/schemas";
import { getOriginalityOverview, runOriginality } from "@/lib/seo/originality/service";
import { json, readBody } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/** Dernier relevé du texte (null s'il n'y en a pas, `stale` si le texte a changé depuis) et historique des 10 derniers. Aucune dépense. */
export const GET = originalityHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite">) => {
  const { siteId, docId } = await ctx.params;
  return json(await getOriginalityOverview(siteId, docId));
});

/**
 * Lance l'analyse (corps `{ maxCostUsd, withParaphrase? }` : `maxCostUsd` est le coût TOTAL du devis que l'utilisateur a vu, part IA des reformulations comprise ; `withParaphrase` cherche aussi les reformulations par IA, sans jamais bloquer ni perdre l'analyse exacte). Ordre des contrôles : 404 (site, texte),
 * 409 (site archivé, analyse déjà en cours), 400 (corps, texte vide), 503 (rien à comparer), 402 (plafond), 409 `cost_changed`
 * (avec le devis à jour). Réponse : `{ run: OriginalityRun }`.
 */
export const POST = originalityHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite">) => {
  const { siteId, docId } = await ctx.params;
  // Le corps n'est lu qu'après les contrôles 404 et 409 du service : voir `runOriginality` (le lecteur lui est passé).
  const run = await runOriginality(siteId, docId, { readInput: () => readBody(req, runOriginalityRequestSchema) });
  return json({ run });
});
