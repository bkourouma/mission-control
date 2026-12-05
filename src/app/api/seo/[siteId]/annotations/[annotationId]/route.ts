/**
 * Une annotation de courbe, vue depuis un site.
 *  - PATCH  `{ date?, type?, label?, url?, scope? }` → l'annotation modifiée.
 *  - DELETE → `{ id }`.
 * 404 : site inconnu ou annotation d'un autre site (une annotation « tous les sites » est accessible depuis n'importe quel site) ;
 * 403 : annotation non manuelle (autopilote, événement automatique) ; 400 : saisie invalide.
 */
import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { apiHandler, notFound, readJson } from "@/lib/http";
import { annotationPatchSchema, deleteAnnotation, updateAnnotation } from "@/lib/seo/annotations";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

async function requireSite(siteId: string): Promise<string> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
  return site.id;
}

export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/annotations/[annotationId]">) => {
  const { siteId, annotationId } = await ctx.params;
  const id = await requireSite(siteId);
  const patch = annotationPatchSchema.parse(await readJson(req));
  return Response.json(await updateAnnotation(id, annotationId, patch), { headers: NO_STORE });
});

export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/annotations/[annotationId]">) => {
  const { siteId, annotationId } = await ctx.params;
  const id = await requireSite(siteId);
  return Response.json(await deleteAnnotation(id, annotationId), { headers: NO_STORE });
});
