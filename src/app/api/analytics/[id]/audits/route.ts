import type { NextRequest } from "next/server";
import { z } from "zod";
import { RANGES } from "@/lib/analytics";
import { sharedGscClient } from "@/lib/gsc";
import { apiHandler, HttpError, notFound, readJson } from "@/lib/http";
import { searchRangeOf } from "@/lib/search";
import { createAudit, listAudits } from "@/lib/seo-audits";
import { sharedSerper } from "@/lib/serper";
import { findSite, sharedClient } from "@/lib/umami";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ range: z.enum(RANGES).default("30d") });

/** Les dernières analyses SEO de ce site (confiées à Claude). */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/audits">) => {
  const { id } = await ctx.params;
  return Response.json(await listAudits(id));
});

/**
 * Lance une analyse SEO : le dashboard prépare le dossier (Search Console de la période et de la précédente, pages
 * concernées lues sur le site, robots.txt, sitemap, 1res pages Google des mots-clés objectifs), puis le relais du VPS le confie à Claude. Une seule à la fois par site.
 */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/audits">) => {
  const gsc = sharedGscClient();
  const umami = sharedClient();
  if (!gsc || !umami) throw new HttpError(400, "Search Console et Umami doivent être reliés pour lancer une analyse.");
  const { id } = await ctx.params;
  const raw = await readJson(req).catch(() => ({}));
  const { range } = bodySchema.parse(raw ?? {});
  const site = await findSite(umami, id);
  if (!site) throw notFound("Site");
  return Response.json(await createAudit(gsc, site, searchRangeOf(range), fetch, Date.now(), sharedSerper()), { status: 201 });
});
