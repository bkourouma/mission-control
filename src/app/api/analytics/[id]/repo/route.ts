import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiHandler, readJson } from "@/lib/http";
import { getSiteRepo, setSiteRepo } from "@/lib/seo-audits";

export const dynamic = "force-dynamic";

/** Le dépôt GitHub qui contient le code de ce site (et la liste des dépôts des projets pour en choisir un). */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/repo">) => {
  const { id } = await ctx.params;
  return Response.json(await getSiteRepo(id));
});

const bodySchema = z.object({ repoId: z.string().min(1).max(100).nullable() });

/** Relie le site à un dépôt ({"repoId":"…"}) ou le délie ({"repoId":null}). */
export const PUT = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/repo">) => {
  const { id } = await ctx.params;
  const { repoId } = bodySchema.parse(await readJson(req));
  return Response.json(await setSiteRepo(id, repoId));
});
