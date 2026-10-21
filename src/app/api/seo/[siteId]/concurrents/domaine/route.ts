import { apiHandler, HttpError, readJson } from "@/lib/http";
import { defaultLabsDeps, getDomainView, loadLabsSite } from "@/lib/seo/competitors-labs";
import { domainParamsFromSearch, parseDomainViewRequest } from "@/lib/seo/competitors-schemas";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Vue d'un domaine (Labs) : `?domaine=exemple.com`. Lit le cache et l'estimation, ne lance JAMAIS d'appel facturé.
 * Réponse : enveloppe `LabsEnvelope<DomainViewData>` (voir competitors-types.ts).
 */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/domaine">) => {
  const { siteId } = await ctx.params;
  const site = await loadLabsSite(siteId);
  const { domaine } = parseDomainViewRequest(domainParamsFromSearch(new URL(req.url).searchParams));
  const envelope = await getDomainView(defaultLabsDeps(), { site, domain: domaine, execute: false, refresh: false });
  return Response.json(envelope, { headers: NO_STORE });
});

/**
 * Lance l'analyse d'un domaine (corps `{ domaine, actualiser? }`) : n'appelle Labs que si le cache n'est pas valide,
 * ou si `actualiser` est vrai. Un site archivé est refusé.
 */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/domaine">) => {
  const { siteId } = await ctx.params;
  const site = await loadLabsSite(siteId);
  if (site.archivedAt) throw new HttpError(400, "Ce site est archivé : plus aucun appel payant n'est lancé. Désarchivez-le pour analyser un domaine.");
  const body = parseDomainViewRequest(await readJson(req));
  const envelope = await getDomainView(defaultLabsDeps(), { site, domain: body.domaine, execute: true, refresh: body.actualiser === true });
  return Response.json(envelope, { headers: NO_STORE });
});
