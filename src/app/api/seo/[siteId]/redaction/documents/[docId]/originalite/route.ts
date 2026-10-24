import type { NextRequest } from "next/server";
import { HttpError } from "@/lib/http";
import { runOriginalityRequestSchema, type OriginalityOverview } from "@/lib/seo/originality/schemas";
import { getDocument } from "@/lib/seo/writing/documents";
import { assertSiteActive, json, loadSite, readBody, writingHandler } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

// SQUELETTE du lot 0 : le lot 2 remplace les corps de ces gestionnaires par le service d'originalité. Le contrat de réponse
// (src/lib/seo/originality/schemas.ts) et l'ordre des contrôles (404, 409, 400, puis 503 et plafond) sont déjà ceux de la cible.

/** Dernier relevé du texte (null s'il n'y en a pas) et historique des 10 derniers. */
export const GET = writingHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite">) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  await getDocument(site.id, docId);
  const overview: OriginalityOverview = { latest: null, history: [] };
  return json(overview);
});

/** Lance l'analyse (corps `{ maxCostUsd }`). Pas encore disponible : 501 propre après les contrôles d'usage. */
export const POST = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite">) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  assertSiteActive(site);
  await getDocument(site.id, docId);
  await readBody(req, runOriginalityRequestSchema);
  throw new HttpError(501, "L'analyse d'originalité n'est pas encore disponible.");
});
