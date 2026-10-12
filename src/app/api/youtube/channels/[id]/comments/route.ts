import type { NextRequest } from "next/server";
import { apiHandler } from "@/lib/http";
import { getComments } from "@/lib/youtube/queries";

export const dynamic = "force-dynamic";

/** Derniers commentaires de la chaîne (lecture seule : rien n'est publié depuis le dashboard). */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/youtube/channels/[id]/comments">) => {
  const { id } = await ctx.params;
  return Response.json({ comments: await getComments(id) });
});
