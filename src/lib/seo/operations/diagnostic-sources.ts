import { READABLE_CHECK, isAwaitingConfirmation, isWeakCheck, measureCheck } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import {
  getIndexationCoverage,
  type IndexationCoverageRow,
} from "./indexation-coverage";
import type { DiagnosticMetrics } from "./diagnostic";

const DAY = 86_400_000;
export interface DiagnosticEvidence {
  source: string;
  ref: string;
  observedAt: string;
  fresh: boolean;
  fact: string;
}
export interface CompetitionSignal {
  ref: string;
  observedAt: Date;
  previousAt: Date;
  ownBefore: number | null;
  ownAfter: number | null;
  overtakingDomains: string[];
  serpChanged: boolean;
}
export interface MultiSourceDiagnosis {
  hypotheses: string[];
  status: "UNKNOWN" | "SINGLE_HYPOTHESIS" | "MULTIPLE_HYPOTHESES";
  confidence: number;
  evidence: DiagnosticEvidence[];
  missing: string[];
  causalAttribution: false;
  caveat: string;
}
export function diagnoseSources(input: {
  before: DiagnosticMetrics;
  after: DiagnosticMetrics;
  coverage: IndexationCoverageRow[];
  competition: CompetitionSignal[];
  now: Date;
  pagePath: string | null;
}): MultiSourceDiagnosis {
  const { before, after, now } = input;
  const evidence: DiagnosticEvidence[] = [];
  const hypotheses: string[] = [],
    missing: string[] = [];
  const coverage = input.pagePath
    ? input.coverage.filter((p) => p.path === input.pagePath)
    : input.coverage;
  // This input has no denominator for all indexable site URLs. A sampled PASS cannot
  // establish indexation health for site-level traffic aggregates, even if all sampled rows pass.
  const pageScoped = Boolean(input.pagePath);
  if (!pageScoped)
    missing.push(
      "INDEXATION_SCOPE_INCOMPLETE",
      "COMPLETE_SITE_INDEXATION_COVERAGE",
    );
  let indexHealthy = false,
    indexProblem = false,
    botObserved = false;
  for (const row of coverage) {
    if (row.inspectionAt) {
      const fresh =
        Date.parse(row.inspectionAt) <= now.getTime() &&
        now.getTime() - Date.parse(row.inspectionAt) <= 7 * DAY;
      evidence.push({
        source: "URL_INSPECTION",
        ref: row.url,
        observedAt: row.inspectionAt,
        fresh,
        fact: `Indexed snapshot verdict: ${row.indexedVerdict ?? "UNKNOWN"}`,
      });
      if (pageScoped && fresh && row.indexedVerdict === "PASS")
        indexHealthy = true;
      if (fresh && ["FAIL", "NEUTRAL"].includes(row.indexedVerdict ?? ""))
        indexProblem = true;
    }
    if (row.auditAt) {
      const fresh =
        Date.parse(row.auditAt) <= now.getTime() &&
        now.getTime() - Date.parse(row.auditAt) <= 7 * DAY;
      evidence.push({
        source: "AUDIT",
        ref: row.url,
        observedAt: row.auditAt,
        fresh,
        fact: `HTTP ${row.auditStatus ?? "unknown"}; noindex=${row.auditNoindex ?? "unknown"}`,
      });
      if (
        fresh &&
        (row.auditNoindex === true ||
          (row.auditStatus !== null && row.auditStatus >= 400))
      )
        indexProblem = true;
    }
    if (row.botLastAt) {
      const fresh =
        Date.parse(row.botLastAt) <= now.getTime() &&
        now.getTime() - Date.parse(row.botLastAt) <= 7 * DAY;
      evidence.push({
        source: "VERIFIED_GOOGLEBOT",
        ref: row.url,
        observedAt: row.botLastAt,
        fresh,
        fact: `${row.botCount} verified visits. A visit alone does not prove indexation.`,
      });
      if (fresh) botObserved = true;
    }
  }
  if (!evidence.some((e) => e.source === "URL_INSPECTION" && e.fresh))
    missing.push("FRESH_INDEXED_SNAPSHOT");
  if (!botObserved) missing.push("RECENT_VERIFIED_BOT_VISIT");
  const competition = input.competition.filter(
    (c) =>
      c.observedAt <= now &&
      now.getTime() - c.observedAt.getTime() <= 14 * DAY &&
      c.previousAt < c.observedAt &&
      now.getTime() - c.previousAt.getTime() <= 35 * DAY,
  );
  for (const c of input.competition)
    evidence.push({
      source: "SERP_COMPARISON",
      ref: c.ref,
      observedAt: c.observedAt.toISOString(),
      fresh: competition.includes(c),
      fact: `Own rank ${c.ownBefore ?? "absent"} → ${c.ownAfter ?? "absent"}; overtaking: ${c.overtakingDomains.join(", ") || "none observed"}; SERP features changed=${c.serpChanged}`,
    });
  if (!competition.length) missing.push("COMPARABLE_FRESH_SERP_CHECKS");
  const impressionDrop =
    before.impressions !== null &&
    after.impressions !== null &&
    before.impressions > 0 &&
    after.impressions < before.impressions * 0.8;
  const rankDrop =
    before.position !== null &&
    after.position !== null &&
    after.position > before.position + 2;
  const stableRank =
    before.position !== null &&
    after.position !== null &&
    Math.abs(after.position - before.position) <= 1;
  const overtake = competition.some(
    (c) =>
      c.overtakingDomains.length > 0 &&
      c.ownBefore !== null &&
      (c.ownAfter === null || c.ownAfter > c.ownBefore),
  );
  if (pageScoped && impressionDrop && indexProblem)
    hypotheses.push("INDEXATION");
  if (rankDrop) hypotheses.push(overtake ? "COMPETITION" : "RANKING");
  if (impressionDrop && (!indexProblem || !pageScoped) && !rankDrop) {
    // Demand remains a hypothesis even with a healthy indexed snapshot and comparable rankings.
    hypotheses.push(
      indexHealthy && stableRank && competition.length > 0
        ? "DEMAND"
        : "DEMAND_OR_INDEXATION",
    );
  }
  if (
    before.ctr !== null &&
    after.ctr !== null &&
    before.ctr > 0 &&
    after.ctr < before.ctr * 0.8
  )
    hypotheses.push(
      stableRank && competition.some((c) => c.serpChanged)
        ? "CTR_SERP_LAYOUT"
        : "CTR",
    );
  if (
    before.sessions !== null &&
    after.sessions !== null &&
    before.sessions > 0 &&
    after.sessions > 0 &&
    before.conversions !== null &&
    after.conversions !== null &&
    after.conversions / after.sessions <
      (before.conversions / before.sessions) * 0.8
  )
    hypotheses.push("CONVERSION");
  const distinct = [...new Set(hypotheses)];
  const freshSources = new Set(
    evidence.filter((e) => e.fresh).map((e) => e.source),
  ).size;
  return {
    hypotheses: distinct,
    status:
      distinct.length > 1
        ? "MULTIPLE_HYPOTHESES"
        : distinct.length
          ? "SINGLE_HYPOTHESIS"
          : "UNKNOWN",
    confidence: distinct.length
      ? Math.min(0.85, 0.35 + freshSources * 0.12)
      : 0,
    evidence,
    missing,
    causalAttribution: false,
    caveat:
      "Hypothèses observationnelles croisées ; les sources ont des dates distinctes. Aucune attribution causale. Les absences de collecte ne valent pas zéro." +
      (!pageScoped
        ? " Les inspections sont un échantillon sans dénominateur de couverture complète du site ; elles n'attestent pas son état global d'indexation."
        : ""),
  };
}

function ranks(raw: string): Map<string, number> {
  const out = new Map<string, number>();
  try {
    const rows: unknown = JSON.parse(raw);
    if (Array.isArray(rows))
      for (const item of rows) {
        if (
          !Array.isArray(item) ||
          typeof item[0] !== "number" ||
          typeof item[1] !== "string" ||
          item[0] < 1 ||
          item[0] > 100
        )
          continue;
        const d = item[1].toLowerCase().replace(/^www\./, "");
        out.set(d, Math.min(out.get(d) ?? 101, item[0]));
      }
  } catch {}
  return out;
}
export async function loadDiagnosticSources(
  siteId: string,
  pagePath: string | null,
  now = new Date(),
) {
  const [coverage, checks] = await Promise.all([
    getIndexationCoverage(siteId, now),
    prisma.seoRankCheck.findMany({
      where: { siteId, checkedAt: { gte: new Date(now.getTime() - 35 * DAY) }, ...READABLE_CHECK },
      orderBy: { checkedAt: "desc" },
      take: 80,
      select: {
        id: true,
        keywordId: true,
        device: true,
        locationCode: true,
        languageCode: true,
        checkedAt: true,
        position: true,
        url: true,
        results: true,
        features: true,
        status: true,
        confirmStatus: true,
        depthRead: true,
        keyword: { select: { page: true } },
      },
    }),
  ]);
  const groups = new Map<string, typeof checks>();
  for (const check of checks) {
    // Une comparaison de concurrence ne part jamais d'un relevé incertain.
    if (measureCheck(check) === "unknown" || isWeakCheck(check, now) || isAwaitingConfirmation(check, now)) continue;
    if (pagePath) {
      try {
        if (
          new URL(
            check.url ?? check.keyword.page ?? "",
            "https://placeholder.invalid",
          ).pathname !== pagePath
        )
          continue;
      } catch {
        continue;
      }
    }
    const key = [
      check.keywordId,
      check.device,
      check.locationCode,
      check.languageCode,
    ].join(":");
    const group = groups.get(key) ?? [];
    if (group.length < 2) group.push(check);
    groups.set(key, group);
  }
  const competition: CompetitionSignal[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [latest, previous] = group;
    const before = ranks(previous.results),
      after = ranks(latest.results);
    const overtakingDomains = [...after]
      .filter(
        ([domain, pos]) =>
          latest.position !== null &&
          previous.position !== null &&
          pos < latest.position &&
          (before.get(domain) ?? 101) > previous.position,
      )
      .map(([d]) => d);
    competition.push({
      ref: `${previous.id}:${latest.id}`,
      observedAt: latest.checkedAt,
      previousAt: previous.checkedAt,
      ownBefore: previous.position,
      ownAfter: latest.position,
      overtakingDomains,
      serpChanged: latest.features !== previous.features,
    });
  }
  return { coverage, competition };
}
