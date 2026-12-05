import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { addSiteKeyword, addSiteKeywords, keywordAddSchema, keywordListQuerySchema, listSiteKeywords } from "@/lib/seo/site-keywords";

export const dynamic = "force-dynamic";

/** Les mots-clés d'un site, avec métriques, dernière position et compteurs (`?status=&tag=&q=`). */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles">) => {
  const { siteId } = await ctx.params;
  const params = req.nextUrl.searchParams;
  const query = keywordListQuerySchema.parse({
    status: params.get("status") || undefined,
    tag: params.get("tag") || undefined,
    q: params.get("q") || undefined,
  });
  return Response.json(await listSiteKeywords(siteId, { status: query.status, tag: query.tag, search: query.q }), { headers: { "Cache-Control": "no-store" } });
});

/** Ajoute un mot-clé (`{ query, city?, … }`) ou plusieurs (`{ items: [...] }`) au suivi ; répond avec le rapport d'ajout. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles">) => {
  const { siteId } = await ctx.params;
  const body = keywordAddSchema.parse(await readJson(req));
  const report = "items" in body ? await addSiteKeywords(siteId, body.items, { source: "manual" }) : await addSiteKeyword(siteId, body, { source: "manual" });
  return Response.json(report, { status: 201 });
});
