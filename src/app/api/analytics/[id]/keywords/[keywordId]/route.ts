import type { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiHandler, readJson } from "@/lib/http";
import { assertSiteWritable, checkKeyword, setKeywordStatus } from "@/lib/seo-keywords";
import { sharedSerper } from "@/lib/serper";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ status: z.enum(["TRACKED", "REJECTED", "PROPOSED"]) });

/**
 * Décision sur un mot-clé : {"status":"TRACKED"} le suit (10 au plus), {"status":"REJECTED"} l'écarte (Claude ne le
 * repropose plus ; son historique est gardé), {"status":"PROPOSED"} le remet en attente. Refusé (400) pour un site archivé.
 */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/keywords/[keywordId]">) => {
  const { id, keywordId } = await ctx.params;
  const { status } = bodySchema.parse(await readJson(req));
  await assertSiteWritable(id); // site archivé : 400
  const before = await prisma.seoKeyword.findFirst({ where: { id: keywordId, siteId: id }, select: { status: true } });
  const kw = await setKeywordStatus(id, keywordId, status);
  const serp = sharedSerper();
  // Un objectif tout juste validé est relevé tout de suite (sinon : au prochain passage du worker).
  if (serp && status === "TRACKED" && before?.status !== "TRACKED") await checkKeyword(serp, kw).catch((err) => console.error("[keywords]", (err as Error).message));
  return Response.json({ id: kw.id, status: kw.status });
});
