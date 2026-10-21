import { apiHandler, HttpError, readJson } from "@/lib/http";
import { defaultLabsDeps, getKeywordGap, loadLabsSite } from "@/lib/seo/competitors-labs";
import { gapParamsFromSearch, parseGapRequest } from "@/lib/seo/competitors-schemas";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Écart de mots-clés (Labs) : `?concurrents=a.com,b.com&limite=500`. Lit le cache et l'estimation, ne lance JAMAIS
 * d'appel facturé. Réponse : enveloppe `LabsEnvelope<GapData>` (voir competitors-types.ts).
 */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/ecart">) => {
  const { siteId } = await ctx.params;
  const site = await loadLabsSite(siteId);
  const request = parseGapRequest(gapParamsFromSearch(new URL(req.url).searchParams), site.domain);
  const envelope = await getKeywordGap(defaultLabsDeps(), { site, request: { ...request, actualiser: false }, execute: false });
  return Response.json(envelope, { headers: NO_STORE });
});

/**
 * Lance l'écart (corps `{ concurrents, limite, actualiser? }`) : n'appelle Labs que si le cache n'est pas valide pour
 * cette limite, ou si `actualiser` est vrai. Un site archivé est refusé.
 */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/ecart">) => {
  const { siteId } = await ctx.params;
  const site = await loadLabsSite(siteId);
  if (site.archivedAt) throw new HttpError(400, "Ce site est archivé : plus aucun appel payant n'est lancé. Désarchivez-le pour comparer des mots-clés.");
  const request = parseGapRequest(await readJson(req), site.domain);
  const envelope = await getKeywordGap(defaultLabsDeps(), { site, request, execute: true });
  return Response.json(envelope, { headers: NO_STORE });
});
