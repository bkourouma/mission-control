import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { localizationsSchema, publishLocalizations } from "@/lib/youtube/actions";

export const dynamic = "force-dynamic";

/** Publie sur YouTube les titres et descriptions traduits (EN / ES / HI). Action volontaire, jamais automatique. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/youtube/videos/[videoId]/localizations">) => {
  const { videoId } = await ctx.params;
  await publishLocalizations(videoId, localizationsSchema.parse(await readJson(req)));
  return new Response(null, { status: 204 });
});
