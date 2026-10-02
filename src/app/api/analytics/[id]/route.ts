import type { NextRequest } from "next/server";
import { z } from "zod";
import { DEFAULT_RANGE, RANGES, type NotConfiguredDto } from "@/lib/analytics";
import { apiHandler, notFound } from "@/lib/http";
import { getDetail, sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

const querySchema = z.object({ range: z.enum(RANGES).default(DEFAULT_RANGE) });

/** Détail d'un site : courbe, pages les plus vues, origines, pays, appareils, navigateurs. */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]">) => {
  const client = sharedClient();
  if (!client) return Response.json({ configured: false } satisfies NotConfiguredDto);
  const { id } = await ctx.params;
  const { range } = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  // L'identifiant n'est jamais recopié dans une URL Umami sans avoir été reconnu dans la liste des sites d'Umami.
  const detail = await getDetail(client, id, range);
  if (!detail) throw notFound("Site");
  return Response.json(detail);
});
