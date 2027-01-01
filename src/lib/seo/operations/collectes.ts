import { z } from "zod";
import { prisma } from "@/lib/db";
import type { SeoCollectionJob } from "@/generated/prisma/client";
import { HttpError } from "@/lib/http";
import { hasNewSpeedMeasurements } from "./collection-results";
import {
  COLLECTION_ACTIVE,
  COLLECTION_KINDS,
  claimCollection,
  enqueueCollection,
  failCollection,
  finishCollection,
  renewCollection,
  type CollectionKind,
  type CollectionResult,
} from "./queue";

const HOUR = 3_600_000;
export const collectionScheduleSchema = z.object({
  kind: z.enum(COLLECTION_KINDS),
  enabled: z.boolean(),
  intervalHours: z
    .number()
    .int()
    .min(24)
    .max(24 * 90),
  maxCostUsd: z.number().finite().min(0).max(100),
  payload: z.record(z.string(), z.unknown()).default({}),
});

export async function configureCollectionSchedule(
  siteId: string,
  value: unknown,
) {
  const input = collectionScheduleSchema.parse(value);
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { archivedAt: true },
  });
  if (!site || site.archivedAt)
    throw new HttpError(409, "Le site est absent ou archivé.");
  return prisma.seoCollectionSchedule.upsert({
    where: { siteId_kind: { siteId, kind: input.kind } },
    create: { siteId, ...input, payload: JSON.stringify(input.payload) },
    update: { ...input, payload: JSON.stringify(input.payload) },
  });
}

export async function collectionOverview(siteId: string) {
  const [schedules, jobs] = await Promise.all([
    prisma.seoCollectionSchedule.findMany({
      where: { siteId },
      orderBy: { kind: "asc" },
    }),
    prisma.seoCollectionJob.findMany({
      where: { siteId },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
  ]);
  return {
    schedules,
    jobs: jobs.map((job) => ({
      id: job.id,
      kind: job.kind,
      status: job.status,
      stage: job.stage,
      attempts: job.attempts,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      error: job.error,
      result: job.result,
    })),
  };
}

/** Reuse the existing quote and provider ledger before reserving an automatic position request. */
export async function enqueueAutomaticMeasure(
  input: import("./queue").EnqueueCollection,
) {
  if (input.kind !== "POSITIONS") return enqueueCollection(input);
  const { tryCreateDataForSeoClient } = await import("@/lib/dataforseo/client");
  const { createPrismaSpendLedger } =
    await import("@/lib/dataforseo/spend-prisma");
  const { requestOnDemandRanks } = await import("../rank-on-demand");
  const client = tryCreateDataForSeoClient({
    ledger: createPrismaSpendLedger(),
  });
  if (!client)
    throw new Error(
      "DataForSEO n’est pas configuré pour relever les positions.",
    );
  const rows = await prisma.seoKeyword.findMany({
    where: { seoSiteId: input.siteId, status: "TRACKED" },
    orderBy: { id: "asc" },
    take: 5,
    select: { id: true },
  });
  if (!rows.length) throw new Error("Aucun mot-clé suivi pour le site.");
  const quote = await requestOnDemandRanks({
    siteId: input.siteId,
    keywordIds: rows.map((r) => r.id),
    device: "mobile",
    client,
    dryRun: true,
  });
  const allowed = input.payload?.maxCostUsd;
  if (typeof allowed === "number" && quote.estimatedUsd > allowed)
    throw new Error(
      "Le devis dépasse le coût maximal autorisé pour ce relevé.",
    );
  return enqueueCollection({
    ...input,
    payload: { ...input.payload, maxCostUsd: quote.estimatedUsd },
    reservation: {
      pool: "DATAFORSEO",
      usd: quote.estimatedUsd,
      remainingUsd: quote.budget.remainingUsd,
    },
  });
}

function parsePayload(
  job: Pick<SeoCollectionJob, "payload">,
): Record<string, unknown> {
  const p: unknown = JSON.parse(job.payload);
  if (!p || typeof p !== "object" || Array.isArray(p))
    throw new Error("Demande de collecte illisible.");
  return p as Record<string, unknown>;
}

async function planSchedules(now: Date) {
  const schedules = await prisma.seoCollectionSchedule.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    take: 20,
  });
  for (const schedule of schedules) {
    // A short claim expires after a crash. The normal cadence is committed only after enqueuing.
    const claimed = await prisma.seoCollectionSchedule.updateMany({
      where: { id: schedule.id, enabled: true, nextRunAt: schedule.nextRunAt },
      data: { nextRunAt: new Date(now.getTime() + 5 * 60_000) },
    });
    if (!claimed.count) continue;
    try {
      const site = await prisma.site.findUnique({
        where: { id: schedule.siteId },
      });
      if (!site || site.archivedAt) throw new Error("Site absent ou archivé.");
      const kind = z.enum(COLLECTION_KINDS).parse(schedule.kind);
      const payload = parsePayload(schedule);
      let job: SeoCollectionJob;
      if (kind === "AI_VISIBILITY") {
        const { getQuote, startRun } = await import("../ai-visibility/service");
        const quote = await getQuote(site.id);
        if (quote.block || quote.quote.totalUsd > schedule.maxCostUsd)
          throw new Error("Invites, modèles ou budget IA insuffisants.");
        await startRun(site.id, { maxCostUsd: schedule.maxCostUsd });
        job = await prisma.seoCollectionJob.findUniqueOrThrow({
          where: { activeKey: `${site.id}:AI_VISIBILITY` },
        });
      } else if (kind === "BACKLINKS") {
        const { getOverview } = await import("../backlinks/service");
        const { defaultBacklinksDeps } = await import("../backlinks/deps");
        const overview = await getOverview(defaultBacklinksDeps(), site);
        if (
          !overview.configured ||
          overview.quote.payableUsd > schedule.maxCostUsd
        )
          throw new Error("Connexion ou budget Backlinks insuffisant.");
        job = await enqueueCollection({
          siteId: site.id,
          kind,
          payload,
          reservation: {
            pool: "DATAFORSEO",
            usd: overview.quote.payableUsd,
            remainingUsd: overview.spend.remainingUsd,
          },
        });
      } else if (kind === "POSITIONS") {
        job = await enqueueAutomaticMeasure({
          siteId: site.id,
          kind,
          payload: { ...payload, maxCostUsd: schedule.maxCostUsd },
        });
      } else {
        job = await enqueueCollection({
          siteId: site.id,
          kind,
          payload: { ...payload, maxCostUsd: schedule.maxCostUsd },
        });
      }
      await prisma.seoCollectionSchedule.update({
        where: { id: schedule.id },
        data: {
          lastJobId: job.id,
          lastError: null,
          // PAGE_PROBE is only a bounded wake-up. Its per-URL scheduler commits
          // the real next due date after the batch, including a fair next batch.
          nextRunAt: new Date(now.getTime() + (kind === "PAGE_PROBE" ? 60_000 : schedule.intervalHours * HOUR)),
        },
      });
    } catch {
      await prisma.seoCollectionSchedule.update({
        where: { id: schedule.id },
        data: {
          lastError:
            "Collecte refusée. Vérifiez connexion, paramètres et budget disponibles.",
          nextRunAt: new Date(now.getTime() + 6 * HOUR),
        },
      });
    }
  }
}

export async function runCollection(
  job: SeoCollectionJob,
  signal: AbortSignal,
): Promise<CollectionResult> {
  const payload = parsePayload(job);
  const site = await prisma.site.findUnique({ where: { id: job.siteId } });
  if (!site || site.archivedAt)
    throw new Error("Le site est absent ou archivé.");
  if (Date.now() - job.createdAt.getTime() > 48 * HOUR)
    throw new Error("Délai de collecte dépassé.");
  if (job.kind === "SITE_QUALIFICATION") {
    const { refreshSiteReadiness } = await import("./qualification");
    const readiness = await refreshSiteReadiness(site.id);
    return {
      status: "DONE",
      stage: "MEASURED",
      result: {
        checkedAt: readiness.checkedAt.toISOString(),
        technology: readiness.technology,
        blockers: JSON.parse(readiness.blockers),
      },
    };
  }
  if (job.kind === "BUSINESS_EVENTS") {
    const { syncBusinessSources } = await import("./business");
    const result=await syncBusinessSources(site.id,new Date(),signal);
    if(result.sources.some(s=>s.state==="FAILED")) throw new Error("Une source métier n'a pas fourni un relevé complet. Consultez son état.");
    return {status:"DONE",stage:result.measured?"MEASURED":"UNAVAILABLE",result};
  }
  if (job.kind === "AI_VISIBILITY") {
    const { processDurableVisibilityRun } =
      await import("../ai-visibility/service");
    if (typeof payload.runId !== "string")
      throw new Error("Relevé IA manquant.");
    await processDurableVisibilityRun(site.id, payload.runId, signal, job);
    return {
      status: "DONE",
      stage: "MEASURED",
      result: {
        runId: payload.runId,
        interface: "API",
        comparability: "same-prompts-and-models",
      },
    };
  }
  if (job.kind === "BACKLINKS") {
    const recorded = await prisma.seoBacklinkSnapshot.findFirst({
      where: { siteId: site.id, createdAt: { gte: job.createdAt } },
      orderBy: { createdAt: "desc" },
    });
    if (recorded)
      return {
        status: "DONE",
        stage: "MEASURED",
        result: { snapshotId: recorded.id, costUsd: recorded.costUsd },
      };
    const { defaultBacklinksDeps } = await import("../backlinks/deps");
    const { runSurveyForSite } = await import("../backlinks/service");
    const mark = await prisma.seoCollectionJob.updateMany({
      where: { id: job.id, status: "RUNNING", leaseToken: job.leaseToken },
      data: { stage: "DISPATCHING" },
    });
    if (!mark.count) throw new Error("Bail perdu.");
    const result = await runSurveyForSite(defaultBacklinksDeps(), site, {
      maxCostUsd: job.reservationUsd,
    });
    return {
      status: "DONE",
      stage: "MEASURED",
      result: { snapshotId: result.snapshot.id, costUsd: result.costUsd },
    };
  }
  if (job.kind === "SPEED") {
    const { runSpeedSeries } = await import("../speed/measure");
    const { chooseSpeedPages } = await import("../speed/pages");
    const urls = (await chooseSpeedPages(site.id)).slice(0, 3);
    const startedAt = new Date();
    const summary = await runSpeedSeries(site.id, {
      urls,
      deadlineMs: 4 * 60_000,
    });
    if (
      summary.failed ||
      summary.stoppedBy ||
      summary.planned !== urls.length * 2 ||
      summary.measured + summary.skipped !== summary.planned ||
      summary.planned === 0
    )
      throw new Error("Mesure de vitesse incomplète.");
    // A skipped request is reusable only if every expected URL/device has a real,
    // successful observation from today. A P2002 alone does not prove success.
    const completedAt = new Date();
    const date = startedAt.toISOString().slice(0, 10);
    const rows = await prisma.pageSpeedMeasure.findMany({
      where: { siteId: site.id, date, url: { in: urls }, error: null },
      select: {
        id: true,
        url: true,
        device: true,
        fetchedAt: true,
        error: true,
        labScore: true,
        labLcpMs: true,
        cruxLcpMs: true,
        cruxInpMs: true,
        cruxCls: true,
      },
    });
    const valid = rows.filter(
      (row) =>
        row.error === null &&
        row.fetchedAt.toISOString().slice(0, 10) === date &&
        row.fetchedAt <= completedAt &&
        [
          row.labScore,
          row.labLcpMs,
          row.cruxLcpMs,
          row.cruxInpMs,
          row.cruxCls,
        ].some((n) => typeof n === "number" && Number.isFinite(n)),
    );
    const pairs = new Set(valid.map((row) => `${row.url}|${row.device}`));
    if (
      urls.some((url) =>
        ["MOBILE", "DESKTOP"].some((device) => !pairs.has(`${url}|${device}`)),
      )
    )
      throw new Error("Preuve de mesure de vitesse incomplète.");
    const measured = summary.measured;
    return {
      status: "DONE",
      stage: measured > 0 ? "MEASURED" : "CACHED",
      result: {
        ...summary,
        outcome: measured > 0 ? "NEW_MEASUREMENTS" : "CACHE_REUSED",
        evidence: valid.map((row) => ({
          id: row.id,
          url: row.url,
          device: row.device,
          fetchedAt: row.fetchedAt.toISOString(),
        })),
        message:
          measured > 0
            ? summary.message
            : "Aucune nouvelle mesure : les relevés valides du jour ont été réutilisés.",
      },
    };
  }
  if (job.kind === "AUDIT") {
    let auditId = typeof payload.auditId === "string" ? payload.auditId : null;
    if (!auditId) {
      const { enqueueAudit } = await import("../audit/job-queue");
      const queued = await enqueueAudit(site.id, "MANUAL");
      if (!queued.ok && queued.code !== "AUDIT_ALREADY_RUNNING")
        throw new Error(queued.message);
      const audit = await prisma.siteAudit.findFirst({
        where: { siteId: site.id, status: { in: ["QUEUED", "RUNNING"] } },
        orderBy: { queuedAt: "desc" },
      });
      auditId = queued.ok ? queued.audit.id : (audit?.id ?? null);
      if (!auditId) throw new Error("Audit mis en file introuvable.");
    }
    const audit = await prisma.siteAudit.findFirstOrThrow({
      where: { id: auditId, siteId: site.id },
    });
    if (audit.status === "FAILED" || audit.status === "CANCELED")
      throw new Error("L’audit n’a pas fourni de mesure.");
    const done = audit.status === "SUCCESS";
    return {
      status: done ? "DONE" : "WAITING",
      stage: done ? "MEASURED" : "REQUESTED",
      payload: { auditId },
      result: { auditId, status: audit.status },
    };
  }
  if (job.kind === "POSITIONS") return runPositions(job, payload);
  if (job.kind === "URL_INSPECTION") {
    const { inspectIndexedUrl } = await import("./collectes-indexation");
    const inspection = await inspectIndexedUrl(site, String(payload.url ?? ""));
    return { status: "DONE", stage: "MEASURED", result: inspection };
  }
  if (job.kind === "PAGE_PROBE") {
    const { probeTrackedPages } = await import("./collectes-indexation");
    const result = await probeTrackedPages(site, payload, signal);
    return {
      status: "DONE",
      stage: result.pages.some(page => page.status !== undefined) ? "MEASURED" : "UNAVAILABLE",
      result,
    };
  }
  throw new Error("Type de collecte inconnu.");
}

async function runPositions(
  job: SeoCollectionJob,
  payload: Record<string, unknown>,
): Promise<CollectionResult> {
  const { tryCreateDataForSeoClient } = await import("@/lib/dataforseo/client");
  const { requestOnDemandRanks } = await import("../rank-on-demand");
  const { createPrismaSpendLedger } =
    await import("@/lib/dataforseo/spend-prisma");
  const { PENDING_SERVICE } = await import("../rank-collect");
  const { READABLE_CHECK } = await import("../rank-measure");
  const { ON_DEMAND_MIN_INTERVAL_MS, ON_DEMAND_TAG_SUFFIX } = await import("../rank-releve-types");
  const { parseRankTag } = await import("../rank-collect-logic");
  const { loadOnDemandOutcomes } = await import("../rank-events");
  const client = tryCreateDataForSeoClient({
    ledger: createPrismaSpendLedger(),
  });
  if (!client) throw new Error("DataForSEO non configuré.");
  const rows = await prisma.seoKeyword.findMany({
    where: { seoSiteId: job.siteId, status: "TRACKED" },
    orderBy: { id: "asc" },
    take: 5,
  });
  const keywordIds = rows.map((r) => r.id);
  if (!keywordIds.length) throw new Error("Aucun mot-clé suivi.");
  if (!payload.requestedAt) {
    const preview = await requestOnDemandRanks({
      siteId: job.siteId,
      keywordIds,
      device: "mobile",
      client,
      dryRun: true,
    });
    const max = typeof payload.maxCostUsd === "number" ? payload.maxCostUsd : 0;
    if (preview.estimatedUsd > max)
      throw new Error("Le devis dépasse le budget autorisé.");
    const requestedAt = new Date().toISOString();
    const stored = { ...payload, requestedAt, keywordIds };
    const mark = await prisma.seoCollectionJob.updateMany({
      where: { id: job.id, status: "RUNNING", leaseToken: job.leaseToken },
      data: { payload: JSON.stringify(stored), stage: "DISPATCHING" },
    });
    if (!mark.count) throw new Error("Bail perdu.");
    const request = await requestOnDemandRanks({
      siteId: job.siteId,
      keywordIds,
      device: "mobile",
      client,
    });
    if (
      !request.launched &&
      !request.refused.every(
        (r) => r.reason === "already_pending" || r.reason === "recent",
      )
    )
      throw new Error("Relevé des positions refusé.");
    return { status: "WAITING", stage: "REQUESTED", payload: stored };
  }
  const ids = Array.isArray(payload.keywordIds)
    ? payload.keywordIds.filter((x): x is string => typeof x === "string")
    : keywordIds;
  // Un mot-clé relevé moins d'une heure avant la demande n'est pas relancé (« recent ») : c'est ce relevé qui compte.
  const since = new Date(
    Date.parse(String(payload.requestedAt)) - ON_DEMAND_MIN_INTERVAL_MS,
  );
  const checks = await prisma.seoRankCheck.findMany({
    where: {
      keywordId: { in: ids },
      checkedAt: { gte: since },
      device: "mobile",
      ...READABLE_CHECK,
    },
    select: { keywordId: true, id: true, results: true, position: true },
  });
  const measured = new Set(
    checks
      .filter((c) => c.position !== null || (c.results && c.results !== "[]"))
      .map((c) => c.keywordId),
  );
  // Relevé réussi mais non appliqué (chute à confirmer, position de la semaine conservée) : obtenu. Relevé revenu sans position
  // exploitable (page illisible, tâche perdue) : il ne reviendra pas, inutile de l'attendre 48 h.
  const failed = new Set<string>();
  for (const [tag, outcome] of await loadOnDemandOutcomes(prisma, { siteId: job.siteId, since })) {
    const key = parseRankTag(tag);
    if (!key || key.device !== "mobile" || !ids.includes(key.keywordId)) continue;
    if (outcome.ok) measured.add(key.keywordId);
    else if (!measured.has(key.keywordId)) failed.add(key.keywordId);
  }
  const unfinished = new Set<string>();
  if (failed.size > 0) {
    const markers = await prisma.dataForSeoSpend.findMany({ where: { service: PENDING_SERVICE, taskId: { endsWith: ON_DEMAND_TAG_SUFFIX } }, select: { taskId: true } });
    for (const m of markers) {
      const key = parseRankTag(m.taskId);
      if (key?.device === "mobile") unfinished.add(key.keywordId);
    }
  }
  const done = ids.every((id) => measured.has(id) || (failed.has(id) && !unfinished.has(id)));
  // `requestedAt` est conservé : les reprises de la file ne relancent (et ne repaient) rien.
  if (done && measured.size === 0)
    throw new Error("Aucun relevé de positions exploitable n'est revenu de DataForSEO.");
  return {
    status: done ? "DONE" : "WAITING",
    stage: done ? "MEASURED" : "REQUESTED",
    payload,
    result: { measured: measured.size, expected: ids.length },
  };
}

export async function closeLinkedAction(
  job: SeoCollectionJob,
  succeeded: boolean,
) {
  if (!job.actionRunId || !job.recommendationId) return;
  const { finishActionRun } = await import("../superviseur/journal");
  const { moveRecommendation, markFailed } =
    await import("../superviseur/store");
  const rec = await prisma.seoRecommendation.findUnique({
    where: { id: job.recommendationId },
    select: { status: true },
  });
  if (rec?.status !== "IN_PROGRESS") return;
  // The caller may hold the pre-execution object. Read the persisted terminal
  // result, including legacy MEASURED jobs with measured=0, before closing it.
  const persisted =
    succeeded && job.kind === "SPEED"
      ? await prisma.seoCollectionJob.findUnique({ where: { id: job.id } })
      : job;
  if (
    succeeded &&
    job.kind === "SPEED" &&
    !hasNewSpeedMeasurements(persisted?.result ?? null)
  ) {
    const reason =
      "Contrôle requis : aucune nouvelle mesure de vitesse. Seul le cache du jour est disponible ; la correction n’est pas vérifiée.";
    await finishActionRun(job.actionRunId, {
      status: "CANCELLED",
      log: reason,
    });
    await markFailed(job.recommendationId, reason);
    return;
  }
  await finishActionRun(job.actionRunId, {
    status: succeeded ? "SUCCEEDED" : "FAILED",
    log: succeeded
      ? "La mesure demandée a été obtenue et enregistrée. Ce résultat ne prouve pas une amélioration SEO."
      : "La collecte a épuisé ses tentatives sans résultat exploitable.",
  });
  if (succeeded)
    await moveRecommendation(job.recommendationId, "DONE", { lastError: null });
  else
    await markFailed(
      job.recommendationId,
      "Le relevé automatique n’a pas fourni de résultat.",
    );
}

async function recoverLegacyVisibilityRuns(now: Date) {
  const runs = await prisma.seoAiVisibilityRun.findMany({
    where: {
      state: "RUNNING",
      startedAt: { lt: new Date(now.getTime() - 10 * 60_000) },
    },
    orderBy: { startedAt: "desc" },
    take: 10,
  });
  const { isRunActive } = await import("../ai-visibility/service");
  const { getAiSpend } = await import("../ai/client");
  const { enqueueInTransaction } = await import("./queue");
  for (const run of runs) {
    if (isRunActive(run.id)) continue;
    const existing = await prisma.seoCollectionJob.findFirst({
      where: {
        siteId: run.siteId,
        kind: "AI_VISIBILITY",
        payload: { contains: run.id },
      },
    });
    if (existing) continue;
    try {
      const spend = await getAiSpend();
      await prisma.$transaction(async (tx) => {
        const job = await enqueueInTransaction(tx, {
          siteId: run.siteId,
          kind: "AI_VISIBILITY",
          payload: { runId: run.id },
          reservation: {
            pool: "AI",
            usd: run.estimatedCostUsd,
            remainingUsd: spend.remainingUsd,
          },
        });
        if (!job.payload.includes(run.id))
          throw new Error("Un relevé plus récent est actif.");
        // Old web runs predate the per-pair dispatch journal. An unacknowledged call may have
        // been billed, so retain the known answers and budget hold instead of buying it twice.
        await tx.seoCollectionJob.update({
          where: { id: job.id },
          data: {
            status: "FAILED",
            stage: "AMBIGUOUS",
            activeKey: null,
            finishedAt: now,
            error:
              "Relevé historique interrompu sans journal pré-appel. Vérifiez la facturation avant toute reprise.",
          },
        });
        await tx.seoAiVisibilityRun.update({
          where: { id: run.id },
          data: {
            state: "STOPPED",
            error:
              "Le relevé historique a été interrompu. Ses réponses sont conservées. Vérifiez les appels non confirmés chez le fournisseur.",
          },
        });
      });
    } catch {
      // Keep the historical run visible and resumable rather than silently increasing its budget.
      await prisma.seoAiVisibilityRun.updateMany({
        where: { id: run.id, state: "RUNNING" },
        data: {
          state: "STOPPED",
          error:
            "Le relevé historique a été interrompu. Vérifiez le budget puis reprenez-le.",
        },
      });
    }
  }
}

/** One persisted job per tick, with bounded paid work and lease renewal independent of a request lifetime. */
export async function collectionTick(
  now = new Date(),
  shutdownSignal?: AbortSignal,
) {
  shutdownSignal?.throwIfAborted();
  await prisma.seoCollectionRobotDay.deleteMany({
    where: {
      day: {
        lt: new Date(now.getTime() - 30 * 86_400_000)
          .toISOString()
          .slice(0, 10),
      },
    },
  });
  await recoverLegacyVisibilityRuns(now);
  await planSchedules(now);
  // Reconcile completion after a crash between persisting the result and closing its recommendation.
  const completed = await prisma.seoCollectionJob.findMany({
    where: {
      status: { in: ["DONE", "FAILED"] },
      actionRunId: { not: null },
      recommendationId: { not: null },
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
  for (const job of completed)
    await closeLinkedAction(job, job.status === "DONE");
  const job = await claimCollection();
  if (!job) return { processed: 0 };
  const controller = new AbortController();
  const abort = () => controller.abort();
  shutdownSignal?.addEventListener("abort", abort, { once: true });
  if (shutdownSignal?.aborted) controller.abort();
  let lost = false;
  const timer = setInterval(() => {
    void renewCollection(job)
      .then((ok) => {
        if (!ok) {
          lost = true;
          controller.abort();
        }
      })
      .catch(() => {
        lost = true;
        controller.abort();
      });
  }, 30_000);
  try {
    const result = await runCollection(job, controller.signal);
    if (
      !lost &&
      (await finishCollection(job, result)) &&
      result.status === "DONE"
    )
      await closeLinkedAction(job, true);
  } catch {
    if (!lost) {
      await failCollection(job);
      if (job.attempts >= job.maxAttempts) await closeLinkedAction(job, false);
    }
  } finally {
    clearInterval(timer);
    shutdownSignal?.removeEventListener("abort", abort);
  }
  return { processed: 1 };
}

export { enqueueCollection, COLLECTION_ACTIVE };
export type { CollectionKind };
