import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { ideaPatchSchema, setIdeaStatus } from "@/lib/youtube/actions";

export const dynamic = "force-dynamic";

/** Garder / écarter une idée (une idée écartée ne revient pas). */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/youtube/ideas/[id]">) => {
  const { id } = await ctx.params;
  await setIdeaStatus(id, ideaPatchSchema.parse(await readJson(req)).status);
  return new Response(null, { status: 204 });
});
