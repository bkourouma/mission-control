/** Les diagnostics décrivent des hypothèses. Une variation isolée n'attribue jamais une cause. */
export interface DiagnosticMetrics {
  clicks: number | null;
  impressions: number | null;
  ctr: number | null;
  position: number | null;
  sessions: number | null;
  conversions: number | null;
}
export function diagnoseChange(
  before: DiagnosticMetrics,
  after: DiagnosticMetrics,
) {
  const hypotheses: string[] = [];
  if (
    before.impressions !== null &&
    after.impressions !== null &&
    before.impressions > 0 &&
    after.impressions < before.impressions * 0.8
  ) {
    hypotheses.push("DEMAND_OR_INDEXATION");
  }
  if (
    before.position !== null &&
    after.position !== null &&
    after.position > before.position + 2
  )
    hypotheses.push("RANKING_OR_COMPETITION");
  if (before.ctr !== null && after.ctr !== null && after.ctr < before.ctr * 0.8)
    hypotheses.push("CTR_OR_SERP_LAYOUT");
  if (
    before.sessions &&
    after.sessions &&
    before.conversions !== null &&
    after.conversions !== null &&
    after.conversions / after.sessions <
      (before.conversions / before.sessions) * 0.8
  )
    hypotheses.push("CONVERSION_PATH");
  return {
    hypotheses,
    causalAttribution: false,
    caveat:
      "Comparaison observationnelle. Demande, saisonnalité, concurrence et autres changements peuvent expliquer les écarts.",
  };
}

export interface PriorityInput {
  businessValue: number;
  confidence: number;
  affectedPages: number;
  effortHours: number;
  costUsd: number;
  risk: "LOW" | "MEDIUM" | "HIGH";
  unresolvedDependencies: number;
  conflicts: number;
}
export function priorityScore(input: PriorityInput) {
  if (input.unresolvedDependencies > 0 || input.conflicts > 0)
    return { score: 0, blocked: true };
  const riskWeight = { LOW: 1, MEDIUM: 0.5, HIGH: 0.15 }[input.risk];
  const score =
    (Math.max(0, input.businessValue) *
      Math.min(1, Math.max(0, input.confidence)) *
      Math.log2(2 + Math.max(0, input.affectedPages)) *
      riskWeight) /
    (1 + Math.max(0, input.effortHours) + Math.max(0, input.costUsd) / 10);
  return { score: Math.round(score * 100) / 100, blocked: false };
}
import { prisma } from "@/lib/db";
import { currentGscPage, GSC_PAGE_SITE_FIELDS } from "@/lib/seo/gsc-former-property";
import type { Recommendation } from "../superviseur/types";
import {
  diagnoseSources,
  loadDiagnosticSources,
  type MultiSourceDiagnosis,
} from "./diagnostic-sources";
import { businessGoalSeries } from "./business";

export async function buildRecommendationPriorities(
  recommendations: Recommendation[],
  now = new Date(),
) {
  const result = new Map<
    string,
    {
      score: number;
      blocked: boolean;
      conflicts: string[];
      hypotheses: string[];
      diagnosis: MultiSourceDiagnosis;
      business: {
        goalId: string;
        metric: string;
        country: string | null;
        language: string | null;
        device: string | null;
        state: string;
        observedCount: number | null;
        measuredValue: number | null;
        measuredCurrency: string | null;
      }[];
    }
  >();
  if (!recommendations.length) return result;
  const siteId = recommendations[0].siteId;
  const [goals, running] = await Promise.all([
    prisma.seoBusinessGoal.findMany({ where: { siteId, enabled: true } }),
    prisma.seoRecommendation.findMany({
      where: {
        siteId,
        status: {
          in: [
            "IN_PROGRESS",
            "PR_OPEN",
            "INTEGRATED",
            "READY_TO_MERGE",
            "VERIFYING",
            "MERGED",
            "DEPLOYING",
          ],
        },
      },
      select: { id: true, pageUrl: true },
    }),
  ]);
  // Une recommandation née avant un changement de domaine porte l'ancienne adresse ; les données sont sous l'adresse en vigueur.
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: GSC_PAGE_SITE_FIELDS,
  });
  const gscPage = (url: string) => (site ? currentGscPage(url, site) : url);
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const boundary = new Date(now.getTime() - 31 * 86_400_000);
  const end = new Date(now.getTime() - 3 * 86_400_000);
  const start = new Date(now.getTime() - 59 * 86_400_000);
  for (const rec of recommendations) {
    const latest = await prisma.seoEvidence.findFirst({
      where: { recommendationId: rec.id },
      orderBy: { capturedAt: "desc" },
    });
    const path = rec.pageUrl
      ? new URL(rec.pageUrl, "https://placeholder.invalid").pathname
      : null;
    const matchedGoals = goals.filter(
      (goal) => !goal.pagePath || goal.pagePath === path,
    );
    let businessValue = Math.max(
      1,
      ...matchedGoals.map((goal) => goal.valuePerResult ?? 1),
    );
    const conflicts = rec.pageUrl
      ? running
          .filter(
            (other) => other.id !== rec.id && other.pageUrl === rec.pageUrl,
          )
          .map((other) => other.id)
      : [];
    const [rows, ga4, cost] = await Promise.all([
      prisma.gscPageDay.findMany({
        where: {
          siteId,
          date: { gte: day(start), lte: day(end) },
          ...(rec.pageUrl ? { page: gscPage(rec.pageUrl) } : {}),
        },
        select: {
          date: true,
          clicks: true,
          impressions: true,
          positionSum: true,
        },
      }),
      prisma.ga4DailyPage.findMany({
        where: {
          siteId,
          date: { gte: day(start), lte: day(end) },
          ...(path ? { landingPage: path } : {}),
        },
        select: { date: true, sessions: true, conversions: true },
      }),
      prisma.seoActionRun.aggregate({
        where: { recommendationId: rec.id },
        _sum: { costUsd: true },
      }),
    ]);
    const totals = (after: boolean): DiagnosticMetrics => {
      const selected = rows.filter((row) => row.date > day(boundary) === after);
      const selectedGa = ga4.filter(
        (row) => row.date > day(boundary) === after,
      );
      const clicks = selected.reduce((value, row) => value + row.clicks, 0);
      const impressions = selected.reduce(
        (value, row) => value + row.impressions,
        0,
      );
      const gscComparable = new Set(selected.map((row) => row.date)).size >= 20;
      const gaComparable =
        new Set(selectedGa.map((row) => row.date)).size >= 20;
      return {
        clicks: gscComparable ? clicks : null,
        impressions: gscComparable ? impressions : null,
        ctr: gscComparable && impressions ? clicks / impressions : null,
        position:
          gscComparable && impressions
            ? selected.reduce((value, row) => value + row.positionSum, 0) /
              impressions
            : null,
        sessions: gaComparable
          ? selectedGa.reduce((value, row) => value + row.sessions, 0)
          : null,
        conversions: gaComparable
          ? selectedGa.reduce((value, row) => value + row.conversions, 0)
          : null,
      };
    };
    const extraSources = await loadDiagnosticSources(siteId, path, now);
    const diagnosis = diagnoseSources({
      before: totals(false),
      after: totals(true),
      ...extraSources,
      now,
      pagePath: path,
    });
    for (const [source, records] of [
      ["GSC", rows],
      ["GA4", ga4],
    ] as const) {
      const last = [...records].sort((a, b) => b.date.localeCompare(a.date))[0]
        ?.date;
      if (last)
        diagnosis.evidence.push({
          source,
          ref: `${siteId}:${path ?? "*"}:${day(start)}:${day(end)}`,
          observedAt: last + "T00:00:00.000Z",
          fresh:
            Date.parse(last) <= now.getTime() &&
            now.getTime() - Date.parse(last) <= 7 * 86_400_000,
          fact: `${new Set(records.filter((r) => r.date <= day(boundary)).map((r) => r.date)).size} baseline days; ${new Set(records.filter((r) => r.date > day(boundary)).map((r) => r.date)).size} current days. At least 20/28 days required per window.`,
        });
      if (
        !last ||
        !Object.values(
          source === "GSC"
            ? {
                impressions: totals(false).impressions,
                after: totals(true).impressions,
              }
            : {
                conversions: totals(false).conversions,
                after: totals(true).conversions,
              },
        ).every((v) => v !== null)
      )
        diagnosis.missing.push(`${source}_COMPARABLE_WINDOW_COVERAGE`);
    }
    const business = [];
    for (const goal of matchedGoals.slice(0, 10)) {
      const measured = await businessGoalSeries(
        siteId,
        goal,
        day(boundary),
        day(end),
        path,
      );
      const observedCount = ["OBSERVED", "ZERO_OBSERVED"].includes(
        measured.state,
      )
        ? measured.points.reduce((n, r) => n + r.conversions, 0)
        : null;
      business.push({
        goalId: goal.id,
        metric: goal.metric,
        country: goal.country,
        language: goal.language,
        device: goal.device,
        state: measured.state,
        observedCount,
        measuredValue: measured.value,
        measuredCurrency: measured.currency ?? null,
      });
      // Configured value is never called measured revenue. Actual volume or measured value can lift a supported opportunity.
      if (observedCount !== null)
        businessValue = Math.max(
          businessValue,
          measured.value !== null &&
            measured.currency &&
            measured.currency === goal.currency
            ? measured.value
            : observedCount * (goal.valuePerResult ?? 1),
        );
    }
    const ranked = priorityScore({
      businessValue,
      confidence: Math.min(
        latest?.confidence ?? 0.5,
        diagnosis.confidence || 0.5,
      ),
      affectedPages: rec.pageUrl ? 1 : 5,
      effortHours: { SMALL: 1, MEDIUM: 4, LARGE: 12 }[rec.effort],
      costUsd: cost._sum.costUsd ?? 0,
      risk:
        latest?.risk === "HIGH"
          ? "HIGH"
          : latest?.risk === "LOW"
            ? "LOW"
            : "MEDIUM",
      unresolvedDependencies: latest && !latest.eligible ? 1 : 0,
      conflicts: conflicts.length,
    });
    result.set(rec.id, {
      ...ranked,
      conflicts,
      hypotheses: diagnosis.hypotheses,
      diagnosis,
      business,
    });
  }
  return result;
}
