import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { patchVideo, videoPatchSchema } from "@/lib/youtube/actions";
import { getVideoDetail } from "@/lib/youtube/queries";

export const dynamic = "force-dynamic";

/** Fiche d'une vidéo : lancement, rétention reliée aux paroles, impressions, diagnostic, provenance des vues. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/youtube/videos/[videoId]">) => {
  const { videoId } = await ctx.params;
  return Response.json(await getVideoDetail(videoId));
});

/** Transcription (SRT de Descript) et langues doublées. */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/youtube/videos/[videoId]">) => {
  const { videoId } = await ctx.params;
  await patchVideo(videoId, videoPatchSchema.parse(await readJson(req)));
  return new Response(null, { status: 204 });
});
