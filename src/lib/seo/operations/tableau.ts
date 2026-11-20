import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { getIndexationCoverage } from "./indexation-coverage";
import { collectionMeasurementCounts } from "./collection-results";

/** Le tableau affiche les observations persistées, jamais une valeur extrapolée comme un résultat mesuré. */
export async function loadOperations(siteId: string) {
  const site = await prisma.site.findFirst({
    where: { id: siteId, archivedAt: null },
    select: { id: true, name: true, domain: true },
  });
  if (!site) throw notFound("Site");
  const [
    readiness,
    capabilities,
    facts,
    goals,
    collections,
    schedules,
    evidence,
    outcomes,
    deployments,
    sources,
    actions,
    recommendations,
  ] = await Promise.all([
    prisma.seoSiteReadiness.findUnique({ where: { siteId } }),
    prisma.seoCapability.findMany({ where: { siteId } }),
    prisma.seoBusinessFact.findMany({
      where: { siteId },
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
    prisma.seoBusinessGoal.findMany({ where: { siteId } }),
    prisma.seoCollectionJob.findMany({
      where: { siteId },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.seoCollectionSchedule.findMany({ where: { siteId } }),
    prisma.seoEvidence.findMany({
      where: { siteId },
      orderBy: { capturedAt: "desc" },
      take: 40,
    }),
    prisma.seoOutcome.findMany({
      where: { siteId },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.seoDeploymentObservation.findMany({
      where: { siteId },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.seoSyncRun.findMany({
      where: { siteId },
      orderBy: { startedAt: "desc" },
      take: 20,
    }),
    prisma.seoActionRun.findMany({
      where: { recommendation: { siteId } },
      select: { recommendationId: true, costUsd: true },
    }),
    prisma.seoRecommendation.findMany({
      where: { siteId },
      select: {
        id: true,
        status: true,
        kind: true,
        decidedAt: true,
        createdAt: true,
        updatedAt: true,
        autopilotState: {
          select: { mergedBy: true, postDeployState: true, postDeployAt: true },
        },
      },
    }),
  ]);
  const verified = recommendations.filter(
    (r) =>
      r.kind === "CODE" &&
      r.status === "DONE" &&
      r.autopilotState?.postDeployState === "PASSED",
  );
  const totalCost = actions.reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
  const verifiedIds = new Set(verified.map((rec) => rec.id));
  const verifiedCost = actions
    .filter((run) => verifiedIds.has(run.recommendationId))
    .reduce((sum, run) => sum + (run.costUsd ?? 0), 0);
  const [documents, publications, measuredJobs, robots, indexationCoverage] =
    await Promise.all([
      prisma.seoWritingDocument.findMany({
        where: { siteId, status: "VALIDATED", wpPostId: { not: null } },
        select: { id: true, title: true, wpStatus: true },
        take: 30,
      }),
      prisma.seoPublication.findMany({
        where: { siteId },
        take: 30,
        orderBy: { updatedAt: "desc" },
      }),
      prisma.seoCollectionJob.findMany({
        where: {
          siteId,
          stage: { in: ["MEASURED", "CACHED"] },
          status: "DONE",
          kind: { not: "SITE_QUALIFICATION" },
        },
        select: { kind: true, stage: true, result: true },
      }),
      prisma.seoCollectionRobotDay.findMany({
        where: { siteId },
        orderBy: { day: "desc" },
        take: 30,
      }),
      getIndexationCoverage(siteId),
    ]);
  return {
    site,
    readiness,
    capabilities,
    facts,
    goals,
    documents,
    publications,
    robots,
    indexationCoverage,
    collections: collections.map((job) => ({
      id: job.id,
      kind: job.kind,
      status: job.status,
      stage: job.stage,
      error: job.error,
      result: job.result,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
    })),
    schedules,
    evidence,
    outcomes,
    deployments: deployments.map((row) => ({
      id: row.id,
      repo: row.repo,
      commitSha: row.commitSha,
      state: row.state,
      report: row.report,
    })),
    sources,
    metrics: {
      recommendations: recommendations.length,
      verified: verified.length,
      autonomousVerified: verified.filter(
        (rec) => rec.autopilotState?.mergedBy === "AUTOPILOT",
      ).length,
      reopenedByUser: recommendations.filter(
        (rec) => rec.status === "PROPOSED" && rec.decidedAt !== null,
      ).length,
      ...collectionMeasurementCounts(measuredJobs),
      failed: recommendations.filter((r) => r.status === "FAILED").length,
      rolledBack: recommendations.filter((r) => r.status === "ROLLED_BACK")
        .length,
      meanTimeToVerifiedHours: verified.length
        ? verified.reduce(
            (n, r) =>
              n +
              ((r.autopilotState?.postDeployAt ?? r.updatedAt).getTime() -
                r.createdAt.getTime()) /
                3_600_000,
            0,
          ) / verified.length
        : null,
      totalCostUsd: totalCost,
      costPerVerifiedActionUsd: verified.length
        ? verifiedCost / verified.length
        : null,
      // Le délai inclut la vie entière d'une recommandation rouverte, pas une nouvelle origine inventée.
      measurementNote:
        "Durée depuis la première détection. Coût issu des exécutions journalisées. Une correction vérifiée ne prouve pas un bénéfice SEO.",
    },
  };
}
export type OperationsData = Awaited<ReturnType<typeof loadOperations>>;
