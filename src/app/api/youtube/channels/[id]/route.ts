import type { NextRequest } from "next/server";
import { apiHandler } from "@/lib/http";
import { deleteChannel } from "@/lib/youtube/actions";
import { parseYtRange } from "@/lib/youtube/core";
import { getChannelDetail } from "@/lib/youtube/queries";

export const dynamic = "force-dynamic";

/** Fiche d'une chaîne : chiffres de la période, courbe, formats, impressions, projections, monétisation, vidéos, comparaison. */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/youtube/channels/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await getChannelDetail(id, parseYtRange(req.nextUrl.searchParams.get("range") ?? undefined)));
});

/** Retire la chaîne du dashboard (ses relevés sont effacés ; rien n'est modifié sur YouTube). */
export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/youtube/channels/[id]">) => {
  const { id } = await ctx.params;
  await deleteChannel(id);
  return new Response(null, { status: 204 });
});
