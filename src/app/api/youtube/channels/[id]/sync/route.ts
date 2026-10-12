import type { NextRequest } from "next/server";
import { apiHandler } from "@/lib/http";
import { resetYoutubeCache } from "@/lib/youtube/queries";
import { syncChannel } from "@/lib/youtube/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Bouton « Actualiser » : relit tout de suite la chaîne (chiffres, vidéos, statistiques détaillées, impressions). */
export const POST = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/youtube/channels/[id]/sync">) => {
  const { id } = await ctx.params;
  const result = await syncChannel(id, { force: true });
  resetYoutubeCache();
  return Response.json(result);
});
