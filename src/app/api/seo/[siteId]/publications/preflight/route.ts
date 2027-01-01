import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiHandler, HttpError, notFound } from "@/lib/http";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";
import { evaluatePublicationBlockers } from "@/lib/seo/publication/blockers";
import { runPagePreflight, validatePreflightTargetUrl } from "@/lib/seo/publication/preflight";

export const dynamic = "force-dynamic";

const URL_REQUIRED = "L'adresse de la page (url) est obligatoire.";

const preflightBodySchema = z
  .object({
    url: z.string({ error: URL_REQUIRED }).trim().min(1, URL_REQUIRED).max(2048, "L'adresse de la page est trop longue."),
    includeBlockers: z.boolean().optional().default(true),
    fixesCheckIds: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    allowNewPageNotYetInSitemap: z.boolean().optional(),
    recommendationSource: z.string().trim().min(1).max(60).optional(),
  })
  .strict();

/**
 * Exécute le moteur Preflight technique unifié sur une page web du site (et, par défaut, agrège les blocages ouverts
 * avant mise en ligne). L'authentification de session + CSRF est assurée par `src/proxy.ts`.
 * Lecture seule : aucune écriture en base, aucun appel DataForSEO, aucun code WordPress.
 * Refus : 404 site inconnu, 400 corps invalide ou URL hors du domaine du site et de ses alias.
 */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/publications/preflight">) => {
  const { siteId } = await ctx.params;
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, domain: true, scope: true, scopeValue: true },
  });
  if (!site) throw notFound("Site");

  const body = preflightBodySchema.parse(await readBoundedJson(req));
  const target = validatePreflightTargetUrl(site, body.url);
  if (!target.ok) throw new HttpError(400, target.reason);

  const preflight = await runPagePreflight(site, target.url, {
    allowNewPageNotYetInSitemap: body.allowNewPageNotYetInSitemap,
  });

  const blockers = body.includeBlockers
    ? await evaluatePublicationBlockers(site.id, target.url, {
        preflight,
        fixesCheckIds: body.fixesCheckIds,
        recommendationSource: body.recommendationSource,
      })
    : null;

  return jsonNoStore({ preflight, blockers });
});
