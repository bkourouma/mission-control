import type { NextRequest } from "next/server";
import { z } from "zod";
import { RANGES } from "@/lib/analytics";
import { sharedGscClient } from "@/lib/gsc";
import { apiHandler, readJson } from "@/lib/http";
import { searchRangeOf } from "@/lib/search";
import { createAudit, listAudits } from "@/lib/seo-audits";
import { resolveLegacySite } from "@/lib/seo-keywords";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ range: z.enum(RANGES).default("30d") });

/** Les dernières analyses SEO de ce site (confiées à Claude). */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/audits">) => {
  const { id } = await ctx.params;
  return Response.json(await listAudits(id));
});

/**
 * Lance une analyse SEO : le dashboard prépare le dossier (Search Console si disponible, pages
 * concernées lues sur le site, robots.txt, sitemap, dernières 1res pages Google relevées des mots-clés suivis), puis le relais du VPS le confie à Claude. Une seule à la fois par site.
 * Le domaine vient du site du module SEO (Umami en repli) ; un site archivé est refusé (400).
 */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/analytics/[id]/audits">) => {
  const gsc = sharedGscClient();
  const { id } = await ctx.params;
  const raw = await readJson(req).catch(() => ({}));
  const { range } = bodySchema.parse(raw ?? {});
  const site = await resolveLegacySite(id, { write: true, what: "lancer une analyse" });
  return Response.json(await createAudit(gsc, site, searchRangeOf(range), fetch, Date.now()), { status: 201 });
});
