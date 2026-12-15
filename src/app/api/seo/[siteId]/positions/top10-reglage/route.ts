import { apiHandler, HttpError, notFound } from "@/lib/http";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";
import { ecrireReglageTop10, lireReglageTop10 } from "@/lib/seo/serp-historique/reglage";

export const dynamic = "force-dynamic";

const BODY_MAX_BYTES = 4 * 1024;

type Ctx = { params: Promise<{ siteId: string }> };

/** Réglage de l'enregistrement du top 10 d'un site. Lecture seule : ne crée aucune ligne. */
export const GET = apiHandler(async (_req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  return jsonNoStore({ reglage: await lireReglageTop10(siteId) });
});

/** Change le mode (`{ mode }`, corps strict). Site archivé : seule la désactivation est acceptée (409 sinon). */
export const PUT = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES });
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  const onlyDisabling = typeof body === "object" && body !== null && (body as { mode?: unknown }).mode === "desactive";
  if (site.archivedAt && !onlyDisabling) throw new HttpError(409, "Ce site est archivé : l'enregistrement du top 10 ne peut plus être modifié (seule la désactivation reste possible).");
  return jsonNoStore({ reglage: await ecrireReglageTop10(siteId, body) });
});
