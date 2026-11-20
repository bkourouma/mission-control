import { z } from "zod";
import { apiHandler } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import {
  discoverBusinessSources,
  listBusinessSources,
  saveBusinessSource,
  updateBusinessSourceState,
} from "@/lib/seo/operations/business";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ siteId: string }> };
export const GET = apiHandler(async (_req: Request, ctx: Context) => {
  const { siteId } = await ctx.params;
  return Response.json({
    sources: await listBusinessSources(siteId),
    discovery: await discoverBusinessSources(siteId),
  });
});
export const POST = apiHandler(async (req: Request, ctx: Context) => {
  const input = z
    .object({ value: z.unknown() })
    .strict()
    .parse(await readBoundedJson(req, { maxBytes: 16_384 }));
  return Response.json(
    await saveBusinessSource((await ctx.params).siteId, input.value),
  );
});
export const PATCH = apiHandler(async (req: Request, ctx: Context) =>
  Response.json(
    await updateBusinessSourceState(
      (await ctx.params).siteId,
      await readBoundedJson(req, { maxBytes: 8192 }),
    ),
  ),
);
