import type { NextRequest } from "next/server";
import { previewAudience } from "@/lib/crm/events";
import { audienceQuerySchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Aperçu du ciblage : combien de prospects correspondent aux critères, avant de les ajouter. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/events/[id]/audience">) => {
  const { id } = await ctx.params;
  return Response.json(await previewAudience(id, audienceQuerySchema.parse(await readJson(req)).target));
});
