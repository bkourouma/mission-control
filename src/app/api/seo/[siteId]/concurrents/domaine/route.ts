import { apiHandler, HttpError, readJson } from "@/lib/http";
import { recordCompetitorSnapshot } from "@/lib/seo/competitors-history";
import { defaultLabsDeps, getDomainView, loadLabsSite } from "@/lib/seo/competitors-labs";
import type { DomainViewEnvelope } from "@/lib/seo/competitors-types";
import { domainParamsFromSearch, parseDomainViewRequest } from "@/lib/seo/competitors-schemas";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Historique mensuel : une lecture réussie (données et date de collecte connues) alimente l'instantané du mois de collecte.
 * Attendu, mais jamais bloquant : `recordCompetitorSnapshot` ne lève pas, et une panne est avalée ici aussi.
 */
async function recordHistory(siteId: string, domain: string, envelope: DomainViewEnvelope): Promise<void> {
  if (!envelope.data || !envelope.collectedAt) return;
  try {
    await recordCompetitorSnapshot({ siteId, domain, data: envelope.data, collectedAt: envelope.collectedAt });
  } catch {
    // L'historique est un plus : la lecture de la vue ne doit jamais échouer à cause de lui.
  }
}

/**
 * Vue d'un domaine (Labs) : `?domaine=exemple.com`. Lit le cache et l'estimation, ne lance JAMAIS d'appel facturé.
 * Réponse : enveloppe `LabsEnvelope<DomainViewData>` (voir competitors-types.ts).
 */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/domaine">) => {
  const { siteId } = await ctx.params;
  const site = await loadLabsSite(siteId);
  const { domaine } = parseDomainViewRequest(domainParamsFromSearch(new URL(req.url).searchParams));
  const envelope = await getDomainView(defaultLabsDeps(), { site, domain: domaine, execute: false, refresh: false });
  // Site archivé : lecture seule, aucun instantané n'est écrit pendant un GET.
  if (!site.archivedAt) await recordHistory(siteId, domaine, envelope);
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
  await recordHistory(siteId, body.domaine, envelope);
  return Response.json(envelope, { headers: NO_STORE });
});
