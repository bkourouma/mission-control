import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { currentGscPage, GSC_PAGE_SITE_FIELDS } from "@/lib/seo/gsc-former-property";
import { diagnoseChange, type DiagnosticMetrics } from "./diagnostic";
import { businessGoalSeries } from "./business";

const DAY = 86_400_000;
/** Au-delà d'une semaine entre référence et application, la comparaison ne qualifie aucun effet. */
export const MAX_BASELINE_ACTION_GAP_DAYS = 7;
type GscPoint = {
  date: string;
  clicks: number;
  impressions: number;
  positionSum: number;
};
type GaPoint = { date: string; sessions: number; conversions: number };
export interface OutcomeGoal {
  id: string;
  name: string;
  metric: string;
  country: string | null;
  device: string | null;
  language: string | null;
  pagePath: string | null;
  sourceId?: string | null;
}
interface OutcomeSegment {
  goal: OutcomeGoal;
  data: OutcomeSnapshot;
  limitations: string[];
  businessState?: string;
  measuredValue?: number | null;
  measuredCurrency?: string | null;
}
export interface OutcomeSnapshot {
  from: string;
  to: string;
  pageUrl: string | null;
  gsc: GscPoint[];
  ga4: GaPoint[];
  control: GscPoint[];
  segments?: OutcomeSegment[];
}
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const shift = (date: Date, days: number) =>
  new Date(date.getTime() + days * DAY);
const sum = <T>(rows: T[], value: (row: T) => number) =>
  rows.reduce((total, row) => total + value(row), 0);

/** Search Console stores ISO alpha-3. An unrecognised alpha-2 is never treated as an unfiltered country. */
export function gscCountry(country: string | null): string | null {
  if (!country) return null;
  if (/^[a-z]{3}$/.test(country)) return country;
  const codes: Record<string, string> = {
    ci: "civ",
    sn: "sen",
    ml: "mli",
    bf: "bfa",
    tg: "tgo",
    bj: "ben",
    gn: "gin",
    cm: "cmr",
    ga: "gab",
    cd: "cod",
    cg: "cog",
    gh: "gha",
    ng: "nga",
    ke: "ken",
    za: "zaf",
    mg: "mdg",
    ma: "mar",
    dz: "dza",
    tn: "tun",
    fr: "fra",
    be: "bel",
    ch: "che",
    ca: "can",
    us: "usa",
    gb: "gbr",
    de: "deu",
    es: "esp",
    it: "ita",
  };
  return codes[country] ?? null;
}

async function segmentSnapshot(
  siteId: string,
  pageUrl: string | null,
  from: string,
  to: string,
  goal: OutcomeGoal,
): Promise<OutcomeSegment> {
  const limitations: string[] = [];
  limitations.push("GSC_FINE_ROWS_EXCLUDE_ANONYMISED_QUERIES");
  const country = gscCountry(goal.country);
  if (goal.country && !country) limitations.push("COUNTRY_ALPHA3_REQUIRED");
  if (goal.language) limitations.push("LANGUAGE_DIMENSION_NOT_STORED");
  const site = await prisma.site.findUniqueOrThrow({
    where: { id: siteId },
    select: GSC_PAGE_SITE_FIELDS,
  });
  // Une adresse enregistrée avant un changement de domaine est cherchée sous l'adresse en vigueur, comme les données.
  const target = goal.pagePath
    ? new URL(goal.pagePath, `https://${site.domain}`).href
    : pageUrl
      ? currentGscPage(pageUrl, site)
      : null;
  const where = {
    siteId,
    date: { gte: from, lte: to },
    ...(country ? { country } : {}),
    ...(goal.device && goal.device !== "ALL" ? { device: goal.device } : {}),
  };
  const unavailable = Boolean(goal.language || (goal.country && !country));
  const rows = unavailable
    ? []
    : await prisma.gscRow.findMany({
        where: { ...where, ...(target ? { page: target } : {}) },
        select: { date: true, clicks: true, impressions: true, position: true },
      });
  const controls =
    unavailable || !target
      ? []
      : await prisma.gscRow.findMany({
          where: { ...where, page: { not: target } },
          select: {
            date: true,
            clicks: true,
            impressions: true,
            position: true,
          },
        });
  const segmented = Boolean(
    goal.country || (goal.device && goal.device !== "ALL") || goal.language,
  );
  const qualified = goal.metric !== "ORGANIC_CONVERSIONS";
  const business=await businessGoalSeries(siteId,goal,from,to,target?new URL(target).pathname:null);
  const measured=business.state==="OBSERVED"||business.state==="ZERO_OBSERVED";
  const ga4 = measured ? business.points :
    qualified || segmented || goal.sourceId
      ? [] : await prisma.ga4DailyPage.findMany({
          where: {
            siteId,
            date: { gte: from, lte: to },
            ...(target ? { landingPage: new URL(target).pathname } : {}),
          },
          select: { date: true, sessions: true, conversions: true },
        });
  const points = (values: typeof rows) =>
    values.map((row) => ({
      date: row.date,
      clicks: row.clicks,
      impressions: row.impressions,
      positionSum: row.position * row.impressions,
    }));
  if(!measured && (qualified||segmented||goal.sourceId)) limitations.push(...business.limitations);
  if(measured) limitations.push(...business.limitations);
  return {
    goal,
    limitations,
    businessState:business.state,
    measuredValue:business.value,
    measuredCurrency:business.currency??null,
    data: {
      from,
      to,
      pageUrl: target,
      gsc: points(rows),
      ga4,
      control: points(controls),
    },
  };
}

async function snapshot(
  siteId: string,
  pageUrl: string | null,
  end: Date,
  days: number,
  goals: OutcomeGoal[] = [],
): Promise<OutcomeSnapshot> {
  const to = isoDay(end);
  const from = isoDay(shift(end, -(days - 1)));
  const where = { siteId, date: { gte: from, lte: to } };
  if (goals.length) {
    const segments: OutcomeSegment[] = [];
    for (const goal of goals)
      segments.push(await segmentSnapshot(siteId, pageUrl, from, to, goal));
    return { from, to, pageUrl, gsc: [], ga4: [], control: [], segments };
  }
  // Une référence prise avant un changement de domaine porte l'ancienne adresse ; les données sont sous l'adresse en vigueur.
  const site = pageUrl
    ? await prisma.site.findUnique({
        where: { id: siteId },
        select: GSC_PAGE_SITE_FIELDS,
      })
    : null;
  const gscPage = pageUrl && site ? currentGscPage(pageUrl, site) : pageUrl;
  const gsc = await prisma.gscPageDay.findMany({
    where: { ...where, ...(gscPage ? { page: gscPage } : {}) },
    select: { date: true, clicks: true, impressions: true, positionSum: true },
  });
  const ga4 = await prisma.ga4DailyPage.findMany({
    where: {
      ...where,
      ...(pageUrl ? { landingPage: new URL(pageUrl).pathname } : {}),
    },
    select: { date: true, sessions: true, conversions: true },
  });
  const control = gscPage
    ? await prisma.gscPageDay.findMany({
        where: { ...where, page: { not: gscPage } },
        select: {
          date: true,
          clicks: true,
          impressions: true,
          positionSum: true,
        },
      })
    : [];
  return { from, to, pageUrl, gsc, ga4, control };
}

function metrics(
  data: OutcomeSnapshot,
  windowDays: number,
): DiagnosticMetrics & { gscDays: number; gaDays: number } {
  const from = isoDay(
    shift(new Date(data.to + "T00:00:00Z"), -(windowDays - 1)),
  );
  const gsc = data.gsc.filter((row) => row.date >= from);
  const ga = data.ga4.filter((row) => row.date >= from);
  const impressions = sum(gsc, (row) => row.impressions);
  const clicks = sum(gsc, (row) => row.clicks);
  return {
    clicks: gsc.length ? clicks : null,
    impressions: gsc.length ? impressions : null,
    ctr: impressions ? clicks / impressions : null,
    position: impressions
      ? sum(gsc, (row) => row.positionSum) / impressions
      : null,
    sessions: ga.length ? sum(ga, (row) => row.sessions) : null,
    conversions: ga.length ? sum(ga, (row) => row.conversions) : null,
    gscDays: new Set(gsc.map((row) => row.date)).size,
    gaDays: new Set(ga.map((row) => row.date)).size,
  };
}

function assessSingleOutcome(
  before: OutcomeSnapshot,
  after: OutcomeSnapshot,
  windowDays: number,
) {
  const baseline = metrics(before, windowDays);
  const observed = metrics(after, windowDays);
  const coverage = Math.ceil(windowDays * 0.7);
  const gscComparable =
    baseline.gscDays >= coverage && observed.gscDays >= coverage;
  const gaComparable =
    baseline.gaDays >= coverage && observed.gaDays >= coverage;
  const clickChange =
    gscComparable &&
    baseline.clicks !== null &&
    observed.clicks !== null &&
    baseline.clicks >= 10
      ? (observed.clicks - baseline.clicks) / baseline.clicks
      : null;
  const conversionChange =
    gaComparable &&
    baseline.conversions !== null &&
    observed.conversions !== null &&
    baseline.conversions >= 3
      ? (observed.conversions - baseline.conversions) / baseline.conversions
      : null;
  const changes = [clickChange, conversionChange].filter(
    (value): value is number => value !== null,
  );
  const state =
    changes.length === 0
      ? "INSUFFICIENT_DATA"
      : changes.some((value) => value <= -0.2)
        ? "DEGRADATION"
        : changes.some((value) => value >= 0.2)
          ? "BENEFIT"
          : "NO_OBSERVED_EFFECT";
  const controlWindow = (data: OutcomeSnapshot) =>
    data.control.filter(
      (row) =>
        row.date >=
        isoDay(shift(new Date(data.to + "T00:00:00Z"), -(windowDays - 1))),
    );
  const beforeControl = controlWindow(before);
  const afterControl = controlWindow(after);
  const controlBefore = sum(beforeControl, (row) => row.clicks);
  const controlAfter = sum(afterControl, (row) => row.clicks);
  return {
    state,
    baseline,
    observed,
    clickChange,
    conversionChange,
    controlClickChange:
      controlBefore >= 10 &&
      new Set(beforeControl.map((row) => row.date)).size >= coverage &&
      new Set(afterControl.map((row) => row.date)).size >= coverage
        ? (controlAfter - controlBefore) / controlBefore
        : null,
    ...diagnoseChange(baseline, observed),
    seasonality:
      "Fenêtres de 7 ou 28 jours pour conserver la composition des jours de semaine. Saisonnalité annuelle non corrigée.",
  };
}

export function assessOutcome(
  before: OutcomeSnapshot,
  after: OutcomeSnapshot,
  windowDays: number,
) {
  const overall = assessSingleOutcome(before, after, windowDays);
  if (!before.segments?.length) return overall;
  const segments = before.segments.map((baseline) => {
    const measured = after.segments?.find(
      (segment) => segment.goal.id === baseline.goal.id,
    );
    const comparison = assessSingleOutcome(
      baseline.data,
      measured?.data ?? { ...baseline.data, gsc: [], ga4: [], control: [] },
      windowDays,
    );
    const limitations = [
      ...new Set([
        ...baseline.limitations,
        ...(measured?.limitations ?? ["SEGMENT_NOT_MEASURED"]),
      ]),
    ];
    return {
      goal: baseline.goal,
      businessState:measured?.businessState??"MISSING",
      measuredValue:measured?.measuredValue??null,
      measuredCurrency:measured?.measuredCurrency??null,
      ...comparison,
      state: limitations.includes("QUALIFIED_EVENT_NOT_STORED")
        || (baseline.goal.metric !== "ORGANIC_CONVERSIONS" && !["OBSERVED","ZERO_OBSERVED"].includes(measured?.businessState??"MISSING"))
        ? "INSUFFICIENT_DATA"
        : comparison.state,
      seoState: comparison.state,
      limitations,
    };
  });
  const states = segments.map((segment) => segment.state);
  const state = states.includes("DEGRADATION")
    ? "DEGRADATION"
    : states.includes("BENEFIT")
      ? "BENEFIT"
      : states.every((value) => value === "NO_OBSERVED_EFFECT")
        ? "NO_OBSERVED_EFFECT"
        : "INSUFFICIENT_DATA";
  return { ...overall, state, segments };
}

/** Appelé AVANT l'exécution. Aucun rattrapage de baseline n'est permis après l'action. */
export async function captureOutcomeBaseline(
  recommendationId: string,
  now = new Date(),
) {
  const existing = await prisma.seoOutcome.findUnique({
    where: {
      recommendationId_horizonDays: { recommendationId, horizonDays: 0 },
    },
  });
  if (existing) return existing;
  const rec = await prisma.seoRecommendation.findUniqueOrThrow({
    where: { id: recommendationId },
  });
  if (!["PROPOSED", "APPROVED", "FAILED", "IN_PROGRESS"].includes(rec.status))
    throw new Error(
      "Baseline absente : la correction a déjà commencé ou est terminée.",
    );
  const site = await prisma.site.findUniqueOrThrow({
    where: { id: rec.siteId },
    select: { domain: true },
  });
  const pageUrl = rec.pageUrl
    ? new URL(rec.pageUrl, `https://${site.domain}`).toString()
    : null;
  const goals = await prisma.seoBusinessGoal.findMany({
    where: { siteId: rec.siteId, enabled: true },
    select: {
      id: true,
      name: true,
      metric: true,
      country: true,
      device: true,
      language: true,
      pagePath: true,
      sourceId: true,
    },
    take: 20,
    orderBy: { createdAt: "asc" },
  });
  const selectedGoals = goals.filter(
    (goal) =>
      !pageUrl || !goal.pagePath || new URL(pageUrl).pathname === goal.pagePath,
  );
  const data = await snapshot(
    rec.siteId,
    pageUrl,
    shift(now, -3),
    28,
    selectedGoals,
  );
  return prisma.seoOutcome.upsert({
    where: {
      recommendationId_horizonDays: { recommendationId, horizonDays: 0 },
    },
    update: {},
    create: {
      recommendationId,
      siteId: rec.siteId,
      horizonDays: 0,
      state: "BASELINE",
      baselineAt: now,
      snapshot: JSON.stringify(data),
      createdAt: now,
    },
  });
}

export async function scheduleOutcomeMeasurements(
  recommendationId: string,
  appliedAt = new Date(),
) {
  const baseline = await prisma.seoOutcome.findUnique({
    where: {
      recommendationId_horizonDays: { recommendationId, horizonDays: 0 },
    },
  });
  if (!baseline) return { scheduled: 0, reason: "BASELINE_MISSING" };
  for (const horizonDays of [7, 28, 56]) {
    await prisma.seoOutcome.upsert({
      where: {
        recommendationId_horizonDays: { recommendationId, horizonDays },
      },
      update: {},
      create: {
        recommendationId,
        siteId: baseline.siteId,
        horizonDays,
        baselineAt: baseline.baselineAt,
        appliedAt,
        dueAt: shift(appliedAt, horizonDays + 3),
        snapshot: "{}",
        createdAt: appliedAt,
      },
    });
  }
  await prisma.seoOutcome.updateMany({
    where: { id: baseline.id, appliedAt: null },
    data: { appliedAt },
  });
  return { scheduled: 3 };
}

/** Baux atomiques et reprise après arrêt. Une fenêtre mesurée ne consomme aucun appel fournisseur. */
export async function runOutcomeMeasurements(now = new Date()) {
  const unscheduled = await prisma.$queryRaw<{ recommendationId: string }[]>`
    SELECT o.recommendationId FROM SeoOutcome o
    INNER JOIN SeoRecommendation r ON r.id = o.recommendationId
    INNER JOIN Site s ON s.id = r.siteId
    WHERE o.horizonDays = 0 AND o.appliedAt IS NULL AND r.status = 'DONE' AND s.archivedAt IS NULL
    ORDER BY o.baselineAt ASC LIMIT 100
  `;
  const completed = await prisma.seoRecommendation.findMany({
    where: {
      status: "DONE",
      site: { archivedAt: null },
      id: { in: unscheduled.map((row) => row.recommendationId) },
    },
    orderBy: { updatedAt: "asc" },
    take: 100,
    select: {
      id: true,
      updatedAt: true,
      autopilotState: { select: { postDeployAt: true } },
    },
  });
  for (const rec of completed)
    await scheduleOutcomeMeasurements(
      rec.id,
      rec.autopilotState?.postDeployAt ?? rec.updatedAt,
    );

  const due = await prisma.seoOutcome.findMany({
    where: {
      horizonDays: { gt: 0 },
      dueAt: { lte: now },
      OR: [
        { state: "WAITING" },
        { state: "MEASURING", leaseUntil: { lt: now } },
      ],
    },
    orderBy: { dueAt: "asc" },
    take: 25,
  });
  let measured = 0;
  for (const item of due) {
    const lease = shift(now, 1 / 144); // dix minutes
    // Jeton de bail encodé dans assessment, empêchant un ancien propriétaire d'écraser un résultat.
    const token = randomUUID();
    const claimed = await prisma.seoOutcome.updateMany({
      where: {
        id: item.id,
        OR: [
          { state: "WAITING" },
          { state: "MEASURING", leaseUntil: { lt: now } },
        ],
      },
      data: { state: "MEASURING", leaseUntil: lease, assessment: token },
    });
    if (!claimed.count) continue;
    try {
      const baseline = await prisma.seoOutcome.findUniqueOrThrow({
        where: {
          recommendationId_horizonDays: {
            recommendationId: item.recommendationId,
            horizonDays: 0,
          },
        },
      });
      const rec = await prisma.seoRecommendation.findUniqueOrThrow({
        where: { id: item.recommendationId },
      });
      const windowDays = Math.min(28, item.horizonDays);
      const endpoint = shift(item.appliedAt!, item.horizonDays);
      const before = JSON.parse(baseline.snapshot) as OutcomeSnapshot;
      const after = await snapshot(
        item.siteId,
        before.pageUrl,
        endpoint,
        windowDays,
        before.segments?.map((segment) => segment.goal),
      );
      const comparison = assessOutcome(before, after, windowDays);
      const baselineAgeDays =
        (item.appliedAt!.getTime() - baseline.baselineAt.getTime()) / DAY;
      const timingReason =
        baselineAgeDays > MAX_BASELINE_ACTION_GAP_DAYS
          ? "BASELINE_TOO_OLD"
          : baselineAgeDays < -1 / 1440
            ? "BASELINE_AFTER_ACTION"
            : null;
      const assessment = {
        ...comparison,
        baselineAgeDays,
        ...(timingReason
          ? {
              state: "INSUFFICIENT_DATA",
              reason: timingReason,
              ...("segments" in comparison
                ? {
                    segments: comparison.segments.map((segment) => ({
                      ...segment,
                      state: "INSUFFICIENT_DATA",
                      seoState: "INSUFFICIENT_DATA",
                      reason: timingReason,
                    })),
                  }
                : {}),
            }
          : {}),
      };
      const actions = await prisma.seoActionRun.aggregate({
        where: { recommendationId: rec.id },
        _sum: { costUsd: true },
      });
      const updated = await prisma.seoOutcome.updateMany({
        where: { id: item.id, state: "MEASURING", assessment: token },
        data: {
          state: assessment.state,
          snapshot: JSON.stringify(after),
          assessment: JSON.stringify(assessment),
          measuredAt: now,
          leaseUntil: null,
          costUsd: actions._sum.costUsd,
        },
      });
      measured += updated.count;
    } catch (error) {
      await prisma.seoOutcome.updateMany({
        where: { id: item.id, state: "MEASURING", assessment: token },
        data: {
          state: "WAITING",
          leaseUntil: null,
          dueAt: shift(now, 1),
          assessment: JSON.stringify({
            error: error instanceof Error ? error.name : "Error",
          }),
        },
      });
    }
  }
  return { measured };
}

export async function getSiteOperationsEvidence(siteId: string) {
  const [evidence, outcomes, goals] = await Promise.all([
    prisma.seoEvidence.findMany({
      where: { siteId },
      orderBy: { capturedAt: "desc" },
      take: 100,
    }),
    prisma.seoOutcome.findMany({
      where: { siteId },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.seoBusinessGoal.findMany({
      where: { siteId },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  return { evidence, outcomes, goals };
}
