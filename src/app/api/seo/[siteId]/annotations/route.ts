/**
 * Annotations des courbes d'un site.
 *  - GET  `?du=AAAA-MM-JJ&au=AAAA-MM-JJ` (facultatifs ; par défaut les 365 derniers jours) → `{ annotations }` : celles du site, celles de
 *    « tous les sites » et les événements automatiques (publications réussies, déploiements vérifiés), chacune avec `editable`.
 *  - POST `{ date, type, label, url?, scope }` → 201, l'annotation créée (toujours `source = "manual"`).
 * 404 site inconnu ; 409 site archivé (écriture) ; 400 saisie invalide (message français).
 */
import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { apiHandler, HttpError, notFound, readJson } from "@/lib/http";
import { annotationCreateSchema, annotationRangeSchema, createAnnotation, loadAnnotations } from "@/lib/seo/annotations";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Site de la route ; `write: true` (écriture) le refuse en 409 s'il est archivé, comme les routes de mots-clés. */
async function requireSite(siteId: string, write = false): Promise<string> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  if (write && site.archivedAt) throw new HttpError(409, "Ce site est archivé : réactivez-le pour modifier ses annotations.");
  return site.id;
}

export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/annotations">) => {
  const { siteId } = await ctx.params;
  const id = await requireSite(siteId);
  const params = req.nextUrl.searchParams;
  const range = annotationRangeSchema.parse({ du: params.get("du") ?? undefined, au: params.get("au") ?? undefined });
  return Response.json({ annotations: await loadAnnotations(id, { from: range.du, to: range.au }) }, { headers: NO_STORE });
});

export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/annotations">) => {
  const { siteId } = await ctx.params;
  const id = await requireSite(siteId, true);
  const input = annotationCreateSchema.parse(await readJson(req));
  return Response.json(await createAnnotation(id, input), { status: 201, headers: NO_STORE });
});
