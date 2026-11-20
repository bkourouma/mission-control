import { z } from "zod";
import { prisma } from "@/lib/db";
import { apiHandler, HttpError } from "@/lib/http";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { enqueueCollection } from "@/lib/seo/operations/queue";
import { collectionSiteUrl } from "@/lib/seo/operations/collectes-indexation";
import { getIndexationCoverage } from "@/lib/seo/operations/indexation-coverage";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ siteId: string }> };

export const POST = apiHandler(async (req: Request, context: Context) => {
  const { siteId } = await context.params;
  const site = await loadKeywordSite(siteId, { write: true });
  const body = z
    .object({ url: z.string().min(1).max(3000) })
    .parse(await readBoundedJson(req, { maxBytes: 4096 }));
  const url = collectionSiteUrl(site.domain, body.url).href;
  const recent = await prisma.seoCollectionJob.count({
    where: {
      siteId,
      kind: "URL_INSPECTION",
      createdAt: { gte: new Date(Date.now() - 86_400_000) },
    },
  });
  if (recent >= 50)
    throw new HttpError(
      429,
      "Le plafond de 50 inspections quotidiennes du site est atteint.",
    );
  const job = await enqueueCollection({
    siteId,
    kind: "URL_INSPECTION",
    payload: { url },
  });
  return Response.json(
    {
      id: job.id,
      stage: job.stage,
      status: job.status,
      version: "GOOGLE_INDEXED_SNAPSHOT",
    },
    { status: 202 },
  );
});

export const GET = apiHandler(async (_req: Request, context: Context) => {
  const { siteId } = await context.params;
  await loadKeywordSite(siteId);
  const [inspections, robots, audit, coverage] = await Promise.all([
    prisma.seoCollectionJob.findMany({
      where: { siteId, kind: "URL_INSPECTION", status: "DONE" },
      select: { id: true, result: true, finishedAt: true },
      orderBy: { finishedAt: "desc" },
      take: 30,
    }),
    prisma.seoCollectionRobotDay.findMany({
      where: { siteId },
      orderBy: { day: "desc" },
      take: 100,
    }),
    prisma.siteAudit.findFirst({
      where: { siteId, status: "SUCCESS" },
      orderBy: { finishedAt: "desc" },
      select: {
        id: true,
        finishedAt: true,
        pagesCrawled: true,
        healthScore: true,
      },
    }),
    getIndexationCoverage(siteId),
  ]);
  return Response.json(
    {
      inspections,
      robots,
      audit,
      coverage,
      inspectionScope: "GOOGLE_INDEXED_SNAPSHOT",
      robotsRetentionDays: 30,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
