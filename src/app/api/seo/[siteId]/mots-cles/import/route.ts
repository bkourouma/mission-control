import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { importKeywords, keywordImportSchema } from "@/lib/seo/site-keywords";

export const dynamic = "force-dynamic";

/** Importe un fichier CSV ou TXT de mots-clés (`{ content, filename?, tags? }`). */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/mots-cles/import">) => {
  const { siteId } = await ctx.params;
  const body = keywordImportSchema.parse(await readJson(req));
  return Response.json(await importKeywords(siteId, body.content, body.filename, { tags: body.tags }), { status: 201 });
});
