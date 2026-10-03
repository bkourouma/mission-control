import type { NextRequest } from "next/server";
import { getSession } from "@/lib/claude-sessions";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Une session et ses événements : `?after=N` ne rend que ceux dont le numéro dépasse N (suivi en direct). */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/sessions/[id]">) => {
  const { id } = await ctx.params;
  const after = Number(req.nextUrl.searchParams.get("after") ?? 0);
  return Response.json(await getSession(id, Number.isInteger(after) && after > 0 ? after : 0));
});
