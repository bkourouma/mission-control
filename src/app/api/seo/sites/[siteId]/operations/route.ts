import { z } from "zod";
import { apiHandler } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { loadOperations } from "@/lib/seo/operations/tableau";
import { refreshSiteReadiness } from "@/lib/seo/operations/qualification";
import { saveSiteCapability } from "@/lib/seo/operations/capacites";
import { saveBusinessFact } from "@/lib/seo/operations/connaissances";
import { saveBusinessGoal } from "@/lib/seo/operations/objectifs";

export const dynamic = "force-dynamic";
const command = z.object({
  action: z.enum(["QUALIFY", "CAPABILITY", "FACT", "GOAL", "SCHEDULE"]),
  value: z.unknown().optional(),
});
type Context = { params: Promise<{ siteId: string }> };

export const GET = apiHandler(async (_req: Request, ctx: Context) =>
  Response.json(await loadOperations((await ctx.params).siteId)),
);
export const POST = apiHandler(async (req: Request, ctx: Context) => {
  const { siteId } = await ctx.params;
  await loadOperations(siteId);
  const input = command.parse(await readBoundedJson(req, { maxBytes: 16_384 }));
  if (input.action === "QUALIFY") await refreshSiteReadiness(siteId);
  if (input.action === "CAPABILITY")
    await saveSiteCapability(siteId, input.value);
  if (input.action === "FACT") await saveBusinessFact(siteId, input.value);
  if (input.action === "GOAL") await saveBusinessGoal(siteId, input.value);
  if (input.action === "SCHEDULE") {
    const { configureCollectionSchedule } = await import(
      "@/lib/seo/operations/collectes"
    );
    await configureCollectionSchedule(siteId, input.value);
  }
  return Response.json(await loadOperations(siteId));
});
