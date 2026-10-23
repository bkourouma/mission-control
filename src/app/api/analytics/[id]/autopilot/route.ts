import type { NextRequest } from "next/server";
import { apiHandler, HttpError, notFound, readJson } from "@/lib/http";
import { autopilotInputSchema, getAutopilot, saveAutopilot } from "@/lib/seo-autopilot";
import { findSite, sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

/** Réglages et état du pilote automatique SEO de ce site. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/autopilot">) => {
  const { id } = await ctx.params;
  return Response.json(await getAutopilot(id));
});

/** Active, met en pause ou règle le pilote (délai entre analyses, issues par analyse, PR ouvertes, budget du mois). */
export const PUT = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/autopilot">) => {
  const umami = sharedClient();
  if (!umami) throw new HttpError(400, "Umami doit être relié pour retrouver le site.");
  const { id } = await ctx.params;
  const input = autopilotInputSchema.parse(await readJson(req));
  const site = await findSite(umami, id);
  if (!site) throw notFound("Site");
  return Response.json(await saveAutopilot(site, input));
});
