import { prisma } from "@/lib/db";
import { apiHandler, HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { loadSiteOverride, saveSiteOverride } from "@/lib/seo/autopilote/politique";
import { sitePolicyPatchSchema } from "@/lib/seo/autopilote/schemas";
import { AUCUN_REGLAGE, parsePatch, traduireErreurs } from "@/app/api/seo/autopilote/politique/erreurs";
import { diffFields, logPolicyChange } from "@/app/api/seo/autopilote/politique/journalisation";
import { SITE_ARCHIVE } from "@/app/api/seo/autopilote/politique/erreurs";
import { buildSiteResponse } from "@/app/api/seo/autopilote/politique/reponse";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;

/** Surcharge du site, politique effective et politique globale héritée. 404 si le site n'existe pas. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/autopilote/politique">) => {
  const { siteId } = await ctx.params;
  return Response.json(await traduireErreurs(() => buildSiteResponse(siteId)), { headers: NO_STORE });
});

/** Modifie la surcharge du site (corps partiel ; `null` = hérite de la politique globale). La suspension a sa propre route. */
export const PUT = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/autopilote/politique">) => {
  const { siteId } = await ctx.params;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { name: true, archivedAt: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");
  if (site.archivedAt) throw new HttpError(409, SITE_ARCHIVE);
  const patch = parsePatch(sitePolicyPatchSchema, await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  const keys = Object.keys(patch);
  if (keys.length === 0) throw new HttpError(400, AUCUN_REGLAGE);
  const body = await traduireErreurs(async () => {
    const before = (await loadSiteOverride(siteId)) as unknown as Record<string, unknown> | null;
    const after = await saveSiteOverride(siteId, patch, "USER");
    await logPolicyChange(diffFields(before ?? {}, after as unknown as Record<string, unknown>, keys), { siteId, siteName: site.name });
    return buildSiteResponse(siteId);
  });
  return Response.json(body, { headers: NO_STORE });
});
