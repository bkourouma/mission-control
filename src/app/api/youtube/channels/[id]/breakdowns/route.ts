import type { NextRequest } from "next/server";
import { apiHandler } from "@/lib/http";
import { parseYtRange } from "@/lib/youtube/core";
import { getBreakdowns } from "@/lib/youtube/queries";

export const dynamic = "force-dynamic";

/** D'où viennent les vues (sources, recherches, vidéos qui te suggèrent, pays, appareils, âge) — lu dans YouTube Analytics, gardé 30 min. */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/youtube/channels/[id]/breakdowns">) => {
  const { id } = await ctx.params;
  return Response.json({ breakdowns: await getBreakdowns(id, parseYtRange(req.nextUrl.searchParams.get("range") ?? undefined)) });
});
