import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { apiHandler, HttpError, notFound, readJson } from "@/lib/http";
import { autopilotInputSchema, getAutopilot, saveAutopilot } from "@/lib/seo-autopilot";
import type { SiteInfo } from "@/lib/analytics";
import { findSite, sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

/**
 * Le site de la table `Site` désigné par `id` : soit son identifiant, soit son UUID Umami. La clé des réglages du pilote est
 * `umamiWebsiteId ?? Site.id` (même convention que les mots-clés et le pilote automatique du worker).
 */
async function tableSite(id: string) {
  return prisma.site.findFirst({ where: { OR: [{ id }, { umamiWebsiteId: id }] }, select: { id: true, name: true, domain: true, umamiWebsiteId: true, archivedAt: true } });
}

/** Réglages et état du pilote automatique SEO de ce site. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/autopilot">) => {
  const { id } = await ctx.params;
  const row = await tableSite(id);
  return Response.json(await getAutopilot(row ? (row.umamiWebsiteId ?? row.id) : id));
});

/**
 * Active, met en pause ou règle le pilote (délai entre analyses, issues par analyse, PR ouvertes, budget du mois).
 * Un site connu d'Umami garde son comportement d'avant ; un site SANS Umami (identifiant du `Site`) est retrouvé dans la table `Site`.
 */
export const PUT = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/autopilot">) => {
  const { id } = await ctx.params;
  const input = autopilotInputSchema.parse(await readJson(req));

  const umami = sharedClient();
  let site: SiteInfo | null = null;
  let umamiError: unknown = null;
  if (umami) {
    try {
      site = await findSite(umami, id);
    } catch (err) {
      umamiError = err; // Umami injoignable : la table Site peut suffire, sinon l'erreur d'origine est renvoyée
    }
  }
  if (!site) {
    const row = await tableSite(id);
    if (row?.archivedAt) throw new HttpError(400, "Ce site est archivé : réactivez-le pour régler son pilote automatique.");
    if (row) site = { id: row.umamiWebsiteId ?? row.id, name: row.name, domain: row.domain };
  }
  if (!site) {
    if (umamiError) throw umamiError;
    if (!umami) throw new HttpError(400, "Umami doit être relié pour retrouver le site.");
    throw notFound("Site");
  }
  return Response.json(await saveAutopilot(site, input));
});
