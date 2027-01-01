import { READABLE_CHECK, isAwaitingConfirmation, isWeakCheck, measureCheck } from "@/lib/seo/rank-measure";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { getAuditIssues, listIssuePages } from "@/lib/seo/audit/score-issues";
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { maskSecrets } from "@/lib/seo/superviseur/masque";

const DAY = 86_400_000;
function boundedFact(value: unknown, depth = 0): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return maskSecrets(value).slice(0, 1000);
  if (value === null || typeof value === "number" || typeof value === "boolean")
    return value;
  if (depth >= 4) return "Détail consultable dans la source";
  if (Array.isArray(value))
    return value.slice(0, 30).map((item) => boundedFact(item, depth + 1));
  if (typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 30)
        .map(([key, item]) => [key, boundedFact(item, depth + 1)]),
    );
  return null;
}
export interface EvidenceObservation {
  source: string;
  sourceRef: string | null;
  observedAt: Date;
  facts: Record<string, unknown>;
  confidence: number;
  blockers: string[];
}
export function assessEvidence(
  observation: EvidenceObservation,
  now: Date,
  maxAgeDays = 7,
) {
  const age = now.getTime() - observation.observedAt.getTime();
  const blockers = [...observation.blockers];
  if (!Number.isFinite(age) || age < -60_000 || age > maxAgeDays * DAY)
    blockers.push("SOURCE_STALE");
  if (Object.keys(observation.facts).length === 0)
    blockers.push("FACTS_MISSING");
  if (observation.confidence < 0.75) blockers.push("CONFIDENCE_LOW");
  return { eligible: blockers.length === 0, blockers: [...new Set(blockers)] };
}

export async function ensureRecommendationEvidence(
  recommendationId: string,
  now = new Date(),
) {
  const rec = await prisma.seoRecommendation.findUniqueOrThrow({
    where: { id: recommendationId },
  });
  let observation: EvidenceObservation = {
    source: rec.source,
    sourceRef: rec.sourceRef,
    observedAt: rec.lastSeenAt,
    facts: {},
    confidence: 0,
    blockers: ["SOURCE_NOT_REPRODUCED"],
  };
  if (rec.source === "SUPERVISOR" && rec.sourceRef?.startsWith("blog-plan-")) {
    const plan = await prisma.seoEditorialPlan.findFirst({where:{siteId:rec.siteId,id:rec.sourceRef.slice("blog-plan-".length)}});
    if (plan) {
      const { editorialPlanStateProblem, isGuaranteedPlan } = await import("./editorial-plan");
      const { getEditorialDecision } = await import("./editorial");
      const problem = await editorialPlanStateProblem(rec,now);
      if (!problem && isGuaranteedPlan(plan)) {
        // Cadence garantie : une page existante peut couvrir le thème (la décision courante dirait ENRICH), le plan CREATE reste valable.
        // La preuve est celle consignée dans le plan : cadence constatée à sa création et faits métier validés (revérifiés ci-dessus).
        const recorded = JSON.parse(plan.evidence) as { observedAt?: string; sourceEvidence?: unknown; reason?: string };
        const at = new Date(recorded.observedAt ?? "");
        if (Number.isFinite(at.getTime())) observation={
          source:"SUPERVISOR",sourceRef:plan.id,observedAt:at,confidence:0.8,blockers:[],
          facts:{editorialPlanId:plan.id,action:plan.action,targetUrl:plan.targetUrl,guaranteedCadence:true,sourceEvidence:recorded.sourceEvidence,reason:recorded.reason},
        };
      } else {
      const decision = await getEditorialDecision(rec.siteId,plan.keyword,now,{blogCreation:true});
      const same = decision.action === plan.action && (plan.action === "CREATE" || decision.targetUrl === plan.targetUrl);
      if (!problem && same && decision.source && decision.observedAt) observation={
        source:"SUPERVISOR",sourceRef:plan.id,observedAt:new Date(decision.observedAt),confidence:0.8,blockers:[],
        facts:{editorialPlanId:plan.id,action:plan.action,targetUrl:plan.targetUrl,sourceUrls:JSON.parse(plan.sourceUrls),observationSource:decision.source,sourceEvidence:decision.evidence,observedImpressions:decision.observedImpressions,reason:decision.reason},
      };
      }
    }
  } else if (rec.source === "AUDIT" && rec.sourceRef) {
    const audit = await getAuditIssues(rec.siteId);
    const issue = audit.issues.find((row) => row.checkId === rec.sourceRef);
    if (audit.audit && issue && (issue.isCustom || getCheck(issue.checkId))) {
      const pages = await listIssuePages(rec.siteId, {
        auditId: audit.audit.id,
        checkId: issue.checkId,
        pageSize: 5,
      });
      observation = {
        source: "AUDIT",
        sourceRef: audit.audit.id,
        observedAt:
          audit.audit.finishedAt ?? audit.audit.startedAt ?? new Date(0),
        facts: {
          auditId: audit.audit.id,
          checkId: issue.checkId,
          count: issue.count,
          pageCount: issue.pageCount,
          pages: pages.rows.map((row) => ({
            url: row.url,
            statusCode: row.statusCode,
            detail: row.detail,
          })),
        },
        confidence: 0.95,
        blockers: [
          ...(audit.recalculating ? ["AUDIT_RECALCULATING"] : []),
          ...(issue.scope === "page" && pages.rows.length === 0
            ? ["PAGES_MISSING"]
            : []),
        ],
      };
    }
  } else if (rec.source === "ALERT" && rec.sourceRef) {
    const alert = await prisma.seoAlert.findFirst({
      where: {
        id: rec.sourceRef,
        siteId: rec.siteId,
        status: { in: ["OPEN", "SEEN"] },
      },
    });
    if (alert)
      observation = {
        source: "ALERT",
        sourceRef: alert.id,
        observedAt: alert.lastSeenAt,
        facts: {
          kind: alert.kind,
          subject: alert.subject,
          detail: alert.detail,
        },
        confidence: ["page_error", "new_blocking_issue"].includes(alert.kind)
          ? 0.9
          : 0.6,
        blockers: [],
      };
  } else if (rec.source === "SEARCH_CONSOLE") {
    const latest = await prisma.gscDay.findFirst({
      where: { siteId: rec.siteId, device: "ALL" },
      orderBy: { date: "desc" },
    });
    if (latest)
      observation = {
        source: "SEARCH_CONSOLE",
        sourceRef: String(latest.id),
        observedAt: new Date(latest.date + "T00:00:00Z"),
        facts: {
          date: latest.date,
          clicks: latest.clicks,
          impressions: latest.impressions,
          position: latest.position,
        },
        confidence: 0.6,
        blockers: ["CAUSAL_DIAGNOSIS_REQUIRED"],
      };
  } else if (rec.source === "IDEA" && rec.sourceRef) {
    const idea = await prisma.seoIdea.findFirst({
      where: { id: rec.sourceRef, siteId: rec.siteId },
    });
    if (idea)
      observation = {
        source: "IDEA",
        sourceRef: idea.id,
        observedAt: idea.lastSeenAt,
        facts: {
          ideaId: idea.id,
          origin: idea.source,
          type: idea.type,
          page: idea.page,
          keyword: idea.keyword,
          rationale: idea.rationale,
          status: idea.status,
        },
        confidence: 0.6,
        blockers: ["IDEA_REQUIRES_SOURCE_CONFIRMATION"],
      };
  } else if (rec.source === "AGENT" && rec.sourceRef) {
    const site = await prisma.site.findUniqueOrThrow({
      where: { id: rec.siteId },
      select: { umamiWebsiteId: true },
    });
    const run = await prisma.claudeRun.findFirst({
      where: {
        id: rec.sourceRef,
        siteId: {
          in: [
            rec.siteId,
            ...(site.umamiWebsiteId ? [site.umamiWebsiteId] : []),
          ],
        },
        kind: "SEO_AUDIT",
        status: "SUCCESS",
      },
    });
    if (run)
      observation = {
        source: "AGENT",
        sourceRef: run.id,
        observedAt: run.finishedAt ?? run.updatedAt,
        facts: {
          runId: run.id,
          report: run.report,
          costUsd: run.costUsd,
          reportIsUntrusted: true,
        },
        confidence: 0.5,
        blockers: ["AGENT_HYPOTHESIS_REQUIRES_MEASURED_PROOF"],
      };
  } else if (rec.source === "POSITIONS") {
    const site = await prisma.site.findUniqueOrThrow({
      where: { id: rec.siteId },
      select: { umamiWebsiteId: true },
    });
    const quoted = /«\s*([^»]+?)\s*»/
      .exec(rec.title)?.[1]
      ?.toLocaleLowerCase()
      .replace(/\s+/g, " ")
      .trim();
    const keywords = quoted
      ? await prisma.seoKeyword.findMany({
          where: {
            query: quoted,
            OR: [
              { seoSiteId: rec.siteId },
              { seoSiteId: null, siteId: site.umamiWebsiteId ?? rec.siteId },
            ],
          },
          take: 2,
          select: { id: true, query: true, page: true },
        })
      : [];
    const checks = await prisma.seoRankCheck.findMany({
      where: {
        siteId: rec.siteId,
        ...(keywords.length
          ? { keywordId: { in: keywords.map((keyword) => keyword.id) } }
          : {}),
        checkedAt: { lte: now },
        ...READABLE_CHECK,
      },
      orderBy: { checkedAt: "desc" },
      take: keywords.length ? 12 : 1,
      select: {
        id: true,
        keywordId: true,
        checkedAt: true,
        weekStart: true,
        position: true,
        url: true,
        results: true,
        source: true,
        device: true,
        locationCode: true,
        languageCode: true,
        status: true,
        confirmStatus: true,
        depthRead: true,
      },
    });
    const uncertain = checks.length > 0 && (measureCheck(checks[0]) === "unknown" || isWeakCheck(checks[0], now) || isAwaitingConfirmation(checks[0], now));
    if (checks.length)
      observation = {
        source: "POSITIONS",
        sourceRef: String(checks[0].id),
        observedAt: checks[0].checkedAt,
        facts: {
          matching: keywords.length
            ? "EXACT_KEYWORD_FROM_RECOMMENDATION_TITLE"
            : "SITE_LATEST_MEASUREMENT_ONLY",
          keywords,
          checks,
          requestedPage: rec.pageUrl,
        },
        confidence: keywords.length === 1 && checks.length >= 2 && !uncertain ? 0.85 : 0.5,
        blockers: [
          "POSITION_CHANGE_REQUIRES_QUALIFIED_DIAGNOSIS",
          ...(uncertain ? ["LATEST_POSITION_CHECK_UNCONFIRMED"] : []),
          ...(keywords.length === 1
            ? []
            : ["EXACT_RECOMMENDATION_MEASUREMENT_LINK_MISSING"]),
        ],
      };
  } else if (rec.source === "BACKLINKS" && rec.sourceRef) {
    const report = await prisma.seoBacklinkSnapshot.findFirst({
      where: { id: rec.sourceRef, siteId: rec.siteId },
    });
    if (report)
      observation = {
        source: "BACKLINKS",
        sourceRef: report.id,
        observedAt: report.createdAt,
        facts: {
          date: report.date,
          observationType: "SNAPSHOT_CAPTURED_NOT_PROVIDER_FETCH_TIME",
          providerFetchAt: null,
          cacheMayApply: true,
          totalBacklinks: report.totalBacklinks,
          referringDomains: report.referringDomains,
          domainRank: report.domainRank,
        },
        confidence: 0.9,
        blockers: [
          "EXTERNAL_RELATIONSHIP_REQUIRES_REVIEW",
          "UPSTREAM_FRESHNESS_NOT_ATTESTED",
        ],
      };
  } else if (rec.source === "AI_VISIBILITY" && rec.sourceRef) {
    const run = await prisma.seoAiVisibilityRun.findFirst({
      where: { id: rec.sourceRef, siteId: rec.siteId, state: "DONE" },
      include: {
        results: {
          where: { state: "OK" },
          select: {
            model: true,
            promptText: true,
            cited: true,
            mentioned: true,
            createdAt: true,
          },
        },
      },
    });
    if (run)
      observation = {
        source: "AI_VISIBILITY",
        sourceRef: run.id,
        observedAt: run.results.length
          ? new Date(
              Math.min(
                ...run.results.map((result) => result.createdAt.getTime()),
              ),
            )
          : run.startedAt,
        facts: {
          apiOnly: true,
          runFinishedAt: run.finishedAt,
          providerModelVersionAttested: false,
          models: run.models,
          results: run.results,
          costUsd: run.costUsd,
        },
        confidence: 0.5,
        blockers: [
          "API_OBSERVATION_NOT_PUBLIC_INTERFACE",
          "REPEATED_COMPARABLE_OBSERVATIONS_REQUIRED",
        ],
      };
  }
  const assessed = assessEvidence(observation, now);
  const facts = JSON.stringify(boundedFact(observation.facts));
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        source: observation.source,
        ref: observation.sourceRef,
        date: observation.observedAt.toISOString(),
        capturedDay: now.toISOString().slice(0, 10),
        facts,
        blockers: assessed.blockers,
      }),
    )
    .digest("hex");
  return prisma.seoEvidence.upsert({
    where: { recommendationId_fingerprint: { recommendationId, fingerprint } },
    update: {},
    create: {
      recommendationId,
      siteId: rec.siteId,
      fingerprint,
      source: observation.source,
      sourceRef: observation.sourceRef,
      observedAt: observation.observedAt,
      expiresAt: new Date(observation.observedAt.getTime() + 7 * DAY),
      capturedAt: now,
      facts,
      hypothesis: maskSecrets(rec.rationale).slice(0, 2000),
      confidence: observation.confidence,
      risk:
        rec.kind === "EXTERNAL_MANUAL" || rec.effort === "LARGE"
          ? "HIGH"
          : rec.effort === "SMALL"
            ? "LOW"
            : "MEDIUM",
      expectedImpact:
        "Correction du constat documenté. Impact sur les clics ou conversions à mesurer.",
      successCriterion:
        rec.source === "AUDIT"
          ? "Le contrôle ne détecte plus le problème sur les pages concernées, puis suivi des métriques."
          : "La mesure source confirme la correction, puis suivi des métriques.",
      eligible: assessed.eligible,
      blockers: JSON.stringify(assessed.blockers),
    },
  });
}

export async function evidenceApprovalGate(
  recommendationId: string,
  now = new Date(),
) {
  const evidence = await ensureRecommendationEvidence(recommendationId, now);
  return {
    ok: evidence.eligible && evidence.expiresAt.getTime() >= now.getTime(),
    evidenceId: evidence.id,
    message: evidence.eligible
      ? ""
      : "Preuves insuffisantes ou périmées pour une approbation autonome.",
    blockers: JSON.parse(evidence.blockers) as string[],
  };
}

/** Limité à 30 dossiers par passage. Les observations antérieures restent consultables. */
export async function runEvidenceRefresh(now = new Date()) {
  const recent = await prisma.seoEvidence.findMany({
    where: { capturedAt: { gte: new Date(now.getTime() - DAY) } },
    distinct: ["recommendationId"],
    select: { recommendationId: true },
    take: 10_000,
  });
  const recs = await prisma.seoRecommendation.findMany({
    where: {
      status: "PROPOSED",
      site: { archivedAt: null },
      id: { notIn: recent.map((row) => row.recommendationId) },
    },
    orderBy: { lastSeenAt: "desc" },
    take: 30,
    select: { id: true },
  });
  let refreshed = 0;
  for (const rec of recs) {
    await ensureRecommendationEvidence(rec.id, now);
    refreshed++;
  }
  return { refreshed };
}
