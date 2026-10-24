import type { NextRequest } from "next/server";
import { pageScanHandler } from "@/lib/seo/page-originality/errors";
import { getPageOriginality, parsePageListQuery, startPageScan } from "@/lib/seo/page-originality/service";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * Dernière analyse d'originalité des pages du site (null s'il n'y en a pas), ses éléments et l'historique des 5 dernières.
 * Paramètres : sort (score|words|url), order (asc|desc), level (good|watch|low|error), limit (1-100), offset (>= 0).
 * Ordre des contrôles : 404 (site), puis 400 (paramètres). Aucune dépense.
 */
export const GET = pageScanHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/originalite-pages">) => {
  const { siteId } = await ctx.params;
  const params = new URL(req.url).searchParams;
  return json(await getPageOriginality(siteId, { readQuery: () => parsePageListQuery(params) }));
});

/**
 * Lance l'analyse en arrière-plan (le corps est ignoré). Ordre des contrôles : 404 (site), 409 (site archivé, analyse déjà
 * en cours, aucune page à analyser). Réponse 202 : `{ scan }` ; le suivi se fait par GET.
 */
export const POST = pageScanHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/originalite-pages">) => {
  const { siteId } = await ctx.params;
  const { scan } = await startPageScan(siteId);
  return json({ scan }, 202);
});
