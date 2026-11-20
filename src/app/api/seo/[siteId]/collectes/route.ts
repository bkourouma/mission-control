import { apiHandler, readJson } from "@/lib/http";
import { loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import {
  collectionOverview,
  configureCollectionSchedule,
} from "@/lib/seo/operations/collectes";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ siteId: string }> };

export const GET = apiHandler(async (_req: Request, context: Context) => {
  const { siteId } = await context.params;
  await loadKeywordSite(siteId);
  return Response.json(await collectionOverview(siteId), {
    headers: { "Cache-Control": "no-store" },
  });
});

export const PUT = apiHandler(async (req: Request, context: Context) => {
  const { siteId } = await context.params;
  await loadKeywordSite(siteId, { write: true });
  return Response.json(
    await configureCollectionSchedule(siteId, await readJson(req)),
  );
});
