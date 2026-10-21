import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiHandler, readJson } from "@/lib/http";
import { assertSiteWritable, setKeywordStatus } from "@/lib/seo-keywords";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ status: z.enum(["TRACKED", "REJECTED", "PROPOSED"]) });

/**
 * Décision sur un mot-clé : {"status":"TRACKED"} le suit (500 au plus, relevé au prochain passage du worker), {"status":"REJECTED"}
 * l'écarte (Claude ne le repropose plus ; son historique est gardé), {"status":"PROPOSED"} le remet en attente. Refusé (400) pour un site archivé.
 */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/keywords/[keywordId]">) => {
  const { id, keywordId } = await ctx.params;
  const { status } = bodySchema.parse(await readJson(req));
  await assertSiteWritable(id); // site archivé : 400
  const kw = await setKeywordStatus(id, keywordId, status);
  return Response.json({ id: kw.id, status: kw.status });
});
