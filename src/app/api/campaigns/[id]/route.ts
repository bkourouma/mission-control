import type { NextRequest } from "next/server";
import { deleteCampaign, getCampaignDetail, updateCampaign } from "@/lib/crm/events";
import { campaignPatchSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/campaigns/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await getCampaignDetail(id));
});

export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/campaigns/[id]">) => {
  const { id } = await ctx.params;
  return Response.json(await updateCampaign(id, campaignPatchSchema.parse(await readJson(req))));
});

export const DELETE = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/campaigns/[id]">) => {
  const { id } = await ctx.params;
  await deleteCampaign(id);
  return new Response(null, { status: 204 });
});
