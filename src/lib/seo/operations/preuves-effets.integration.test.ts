import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let dir: string;
let db: typeof import("@/lib/db");
let effects: typeof import("./effets");
let evidence: typeof import("./preuves");
const at = new Date("2026-11-01T00:00:00Z");

beforeAll(async () => {
  const parent = resolve(".next/implementation");
  mkdirSync(parent, { recursive: true });
  dir = mkdtempSync(join(parent, "proof-outcome-"));
  const url =
    "file:" + join(dir, "data.db").split(String.fromCharCode(92)).join("/");
  writeFileSync(join(dir, "data.db"), "");
  process.env.DATABASE_URL = url;
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url };
  for (const key of Object.keys(env))
    if (key.startsWith("VITEST") || key === "NODE_OPTIONS") delete env[key];
  execFileSync(
    process.execPath,
    [
      join(process.cwd(), "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    { env, stdio: "inherit" },
  );
  db = await import("@/lib/db");
  effects = await import("./effets");
  evidence = await import("./preuves");
}, 120_000);
afterAll(async () => {
  await db?.prisma.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
describe("dossier et calendrier persistants", () => {
  it("garde la référence immuable et mesure une correction vérifiée à J7", async () => {
    const p = db.prisma;
    const site = await p.site.create({
      data: {
        name: "Site",
        domain: "proof.example",
        scopeValue: "proof.example",
      },
    });
    const rec = await p.seoRecommendation.create({
      data: {
        siteId: site.id,
        fingerprint: "proof",
        title: "Corriger titre",
        source: "AUDIT",
        sourceRef: "missing_title",
        kind: "CODE",
      },
    });
    for (let i = 0; i < 28; i++) {
      const date = new Date(at.getTime() - (i + 3) * 86_400_000)
        .toISOString()
        .slice(0, 10);
      await p.gscPageDay.create({
        data: {
          siteId: site.id,
          date,
          page: "https://proof.example/",
          clicks: 10,
          impressions: 100,
          positionSum: 500,
        },
      });
    }
    const first = await effects.captureOutcomeBaseline(rec.id, at);
    await p.gscPageDay.updateMany({
      where: { siteId: site.id },
      data: { clicks: 99 },
    });
    const second = await effects.captureOutcomeBaseline(
      rec.id,
      new Date("2026-11-02"),
    );
    expect(second.id).toBe(first.id);
    expect(second.snapshot).toBe(first.snapshot);

    expect((await evidence.evidenceApprovalGate(rec.id, at)).ok).toBe(false);
    const audit = await p.siteAudit.create({
      data: {
        siteId: site.id,
        status: "SUCCESS",
        trigger: "MANUAL",
        finishedAt: at,
      },
    });
    await p.auditIssue.create({
      data: { auditId: audit.id, checkId: "missing_title", severity: "ERROR" },
    });
    // A source ID absent from the catalogue is never promoted by its mere presence.
    expect((await evidence.evidenceApprovalGate(rec.id, at)).ok).toBe(false);

    await p.seoRecommendation.update({
      where: { id: rec.id },
      data: { sourceRef: "title-missing" },
    });
    const page = await p.auditPage.create({
      data: {
        auditId: audit.id,
        url: "https://proof.example/",
        statusCode: 200,
      },
    });
    await p.auditIssue.create({
      data: {
        auditId: audit.id,
        checkId: "title-missing",
        severity: "ERROR",
        pageId: page.id,
      },
    });
    expect((await evidence.evidenceApprovalGate(rec.id, at)).ok).toBe(true);

    await effects.scheduleOutcomeMeasurements(rec.id, at);
    expect(
      await p.seoOutcome.count({ where: { recommendationId: rec.id } }),
    ).toBe(4);
    for (let day = 1; day <= 7; day++) {
      await p.gscPageDay.create({
        data: {
          siteId: site.id,
          date: "2026-11-" + String(day).padStart(2, "0"),
          page: "https://proof.example/",
          clicks: 20,
          impressions: 100,
          positionSum: 300,
        },
      });
    }
    await p.seoRecommendation.update({
      where: { id: rec.id },
      data: { status: "DONE", updatedAt: at },
    });
    await effects.runOutcomeMeasurements(new Date("2026-11-11T00:00:00Z"));
    const measured = await p.seoOutcome.findUniqueOrThrow({
      where: {
        recommendationId_horizonDays: {
          recommendationId: rec.id,
          horizonDays: 7,
        },
      },
    });
    expect(measured.state).toBe("BENEFIT");
    expect(JSON.parse(measured.assessment!).causalAttribution).toBe(false);
    expect(
      (
        await p.seoOutcome.findUniqueOrThrow({
          where: {
            recommendationId_horizonDays: {
              recommendationId: rec.id,
              horizonDays: 0,
            },
          },
        })
      ).snapshot,
    ).toBe(first.snapshot);
  });
  it("ne qualifie aucun bénéfice lorsque l'action est appliquée plusieurs semaines après sa référence", async () => {
    const p = db.prisma;
    const site = await p.site.create({
      data: {
        name: "Retentative",
        domain: "retry.example",
        scopeValue: "retry.example",
      },
    });
    const rec = await p.seoRecommendation.create({
      data: {
        siteId: site.id,
        fingerprint: "retry-baseline",
        title: "Correction retentée",
        source: "AUDIT",
      },
    });
    for (let day = 0; day < 28; day++) {
      const date = new Date(at.getTime() - (day + 3) * 86_400_000)
        .toISOString()
        .slice(0, 10);
      await p.gscPageDay.create({
        data: {
          siteId: site.id,
          date,
          page: "https://retry.example/",
          clicks: 10,
          impressions: 100,
          positionSum: 500,
        },
      });
    }
    const baseline = await effects.captureOutcomeBaseline(rec.id, at);
    const appliedAt = new Date("2026-11-20T00:00:00Z");
    await p.seoRecommendation.update({
      where: { id: rec.id },
      data: { status: "FAILED" },
    });
    expect(
      (await effects.captureOutcomeBaseline(rec.id, appliedAt)).snapshot,
    ).toBe(baseline.snapshot);
    await p.seoRecommendation.update({
      where: { id: rec.id },
      data: { status: "DONE", updatedAt: appliedAt },
    });
    await effects.scheduleOutcomeMeasurements(rec.id, appliedAt);
    for (let day = 21; day <= 27; day++) {
      await p.gscPageDay.create({
        data: {
          siteId: site.id,
          date: "2026-11-" + day,
          page: "https://retry.example/",
          clicks: 40,
          impressions: 100,
          positionSum: 300,
        },
      });
    }
    await effects.runOutcomeMeasurements(new Date("2026-12-01T00:00:00Z"));
    const outcome = await p.seoOutcome.findUniqueOrThrow({
      where: {
        recommendationId_horizonDays: {
          recommendationId: rec.id,
          horizonDays: 7,
        },
      },
    });
    expect(outcome.state).toBe("INSUFFICIENT_DATA");
    expect(JSON.parse(outcome.assessment!)).toMatchObject({
      state: "INSUFFICIENT_DATA",
      reason: "BASELINE_TOO_OLD",
      baselineAgeDays: 19,
    });
    expect(
      (await p.seoOutcome.findUniqueOrThrow({ where: { id: baseline.id } }))
        .snapshot,
    ).toBe(baseline.snapshot);
  });

  it("ne reconstruit pas une baseline après une action déjà terminée", async () => {
    const p = db.prisma;
    const site = await p.site.findFirstOrThrow();
    const rec = await p.seoRecommendation.create({
      data: {
        siteId: site.id,
        fingerprint: "legacy",
        title: "Ancienne correction",
        source: "AUDIT",
        status: "DONE",
      },
    });
    expect(await effects.scheduleOutcomeMeasurements(rec.id, at)).toEqual({
      scheduled: 0,
      reason: "BASELINE_MISSING",
    });
    expect(
      await p.seoOutcome.count({ where: { recommendationId: rec.id } }),
    ).toBe(0);
  });
  it("rattache les sources POSITIONS, IDEA et AGENT sans transformer leurs hypothèses en preuves de cause", async () => {
    const p = db.prisma;
    const site = await p.site.create({
      data: {
        name: "Sources",
        domain: "sources.example",
        scopeValue: "sources.example",
      },
    });
    const keyword = await p.seoKeyword.create({
      data: {
        siteId: site.id,
        seoSiteId: site.id,
        siteDomain: site.domain,
        query: "gestion locative",
        status: "TRACKED",
      },
    });
    await p.seoRankCheck.create({
      data: {
        siteId: site.id,
        keywordId: keyword.id,
        device: "mobile",
        locationCode: 2384,
        languageCode: "fr",
        weekStart: "2026-10-26",
        checkedAt: at,
        position: 19,
        url: "https://sources.example/gestion",
        results: '[[1,"competitor.test"]]',
      },
    });
    const rec = await p.seoRecommendation.create({
      data: {
        siteId: site.id,
        fingerprint: "sources",
        title: "Position en baisse : « gestion locative »",
        source: "POSITIONS",
      },
    });
    const rankProof = await evidence.ensureRecommendationEvidence(rec.id, at);
    const fact = JSON.parse(rankProof.facts);
    expect(fact.keywords[0].id).toBe(keyword.id);
    expect(fact.checks[0].checkedAt).toBe(at.toISOString());
    expect(rankProof.eligible).toBe(false);
    const idea = await p.seoIdea.create({
      data: {
        siteId: site.id,
        dedupKey: "proof-idea",
        title: "Améliorer page",
        type: "content",
        source: "ranks",
        rationale: '{"position":19}',
        lastSeenAt: at,
      },
    });
    await p.seoRecommendation.update({
      where: { id: rec.id },
      data: { source: "IDEA", sourceRef: idea.id },
    });
    expect(
      JSON.parse(
        (await evidence.ensureRecommendationEvidence(rec.id, at)).facts,
      ).ideaId,
    ).toBe(idea.id);
    const run = await p.claudeRun.create({
      data: {
        kind: "SEO_AUDIT",
        siteId: site.id,
        title: "Analyse",
        status: "SUCCESS",
        finishedAt: at,
        report: '{"hypothesis":"Enrichir la page"}',
      },
    });
    await p.seoRecommendation.update({
      where: { id: rec.id },
      data: { source: "AGENT", sourceRef: run.id },
    });
    const agentProof = await evidence.ensureRecommendationEvidence(rec.id, at);
    expect(JSON.parse(agentProof.facts).runId).toBe(run.id);
    expect(agentProof.eligible).toBe(false);
  });

  it("fige les objectifs et filtre pays/appareil sans attribuer les conversions globales au segment", async () => {
    const p = db.prisma;
    const site = await p.site.create({
      data: {
        name: "Segments",
        domain: "segments.example",
        scopeValue: "segments.example",
      },
    });
    const goal = await p.seoBusinessGoal.create({
      data: {
        siteId: site.id,
        name: "Conversions mobile CI",
        metric: "ORGANIC_CONVERSIONS",
        country: "ci",
        device: "MOBILE",
      },
    });
    const rec = await p.seoRecommendation.create({
      data: {
        siteId: site.id,
        fingerprint: "segmented",
        title: "Page mobile",
        source: "AUDIT",
      },
    });
    for (const country of ["civ", "fra"])
      for (const device of ["MOBILE", "DESKTOP"]) {
        await p.gscRow.create({
          data: {
            siteId: site.id,
            date: "2026-10-28",
            query: "gestion",
            page: "https://segments.example/",
            country,
            device,
            clicks: country === "civ" && device === "MOBILE" ? 5 : 900,
            impressions: 1000,
            ctr: 0.1,
            position: 5,
          },
        });
      }
    await p.ga4DailyPage.create({
      data: {
        siteId: site.id,
        date: "2026-10-28",
        landingPage: "/",
        sessions: 9000,
        conversions: 1000,
      },
    });
    const baseline = await effects.captureOutcomeBaseline(rec.id, at);
    const stored = JSON.parse(baseline.snapshot);
    expect(stored.gsc).toEqual([]);
    expect(stored.ga4).toEqual([]);
    expect(stored.segments[0].goal.id).toBe(goal.id);
    expect(
      stored.segments[0].data.gsc.map((row: { clicks: number }) => row.clicks),
    ).toEqual([5]);
    expect(stored.segments[0].data.ga4).toEqual([]);
    expect(stored.segments[0].limitations).toContain(
      "BUSINESS_SOURCE_NOT_CONFIGURED",
    );
    await p.seoBusinessGoal.update({
      where: { id: goal.id },
      data: { country: "fr", device: "DESKTOP" },
    });
    expect((await effects.captureOutcomeBaseline(rec.id, at)).snapshot).toBe(
      baseline.snapshot,
    );
    await p.gscRow.create({
      data: {
        siteId: site.id,
        date: "2026-11-07",
        query: "gestion",
        page: "https://segments.example/",
        country: "civ",
        device: "MOBILE",
        clicks: 15,
        impressions: 100,
        ctr: 0.15,
        position: 4,
      },
    });
    await p.gscRow.create({
      data: {
        siteId: site.id,
        date: "2026-11-07",
        query: "gestion",
        page: "https://segments.example/",
        country: "fra",
        device: "DESKTOP",
        clicks: 999,
        impressions: 1000,
        ctr: 0.999,
        position: 1,
      },
    });
    await p.seoRecommendation.update({
      where: { id: rec.id },
      data: { status: "DONE", updatedAt: at },
    });
    await effects.runOutcomeMeasurements(new Date("2026-11-11T00:00:00Z"));
    const measured = await p.seoOutcome.findUniqueOrThrow({
      where: {
        recommendationId_horizonDays: {
          recommendationId: rec.id,
          horizonDays: 7,
        },
      },
    });
    const actual = JSON.parse(measured.snapshot).segments[0];
    expect(actual.goal.country).toBe("ci");
    expect(actual.goal.device).toBe("MOBILE");
    expect(
      actual.data.gsc.map((row: { clicks: number }) => row.clicks),
    ).toEqual([15]);
    expect(measured.state).toBe("INSUFFICIENT_DATA");
  });

  it("planifie une action terminée malgré plus de mille références anciennes non applicables", async () => {
    const p = db.prisma;
    const site = await p.site.findFirstOrThrow();
    await p.seoOutcome.createMany({
      data: Array.from({ length: 1001 }, (_, index) => ({
        recommendationId: "orphan-" + index,
        siteId: site.id,
        horizonDays: 0,
        state: "BASELINE",
        baselineAt: new Date("2020-01-01"),
        snapshot: "{}",
      })),
    });
    const rec = await p.seoRecommendation.create({
      data: {
        siteId: site.id,
        fingerprint: "late-completion",
        title: "Correction terminée",
        source: "AUDIT",
      },
    });
    await effects.captureOutcomeBaseline(rec.id, at);
    await p.seoRecommendation.update({
      where: { id: rec.id },
      data: { status: "DONE", updatedAt: at },
    });
    await effects.runOutcomeMeasurements(at);
    expect(
      await p.seoOutcome.count({ where: { recommendationId: rec.id } }),
    ).toBe(4);
  });
});

describe("site qui a changé de domaine", () => {
  const OLD_PAGE = "https://ancien-proof.example/tarifs";
  const NEW_PAGE = "https://nouveau-proof.example/tarifs";

  /** Un site, une recommandation enregistrée sous l'ancienne adresse, et 56 jours de données sous la nouvelle. */
  async function moved(name: string, formerProperty: string | null) {
    const p = db.prisma;
    const site = await p.site.create({
      data: {
        name,
        domain: "nouveau-proof.example",
        scopeValue: "nouveau-proof.example",
        gscProperty: "https://nouveau-proof.example/",
        gscFormerProperty: formerProperty,
      },
    });
    const rec = await p.seoRecommendation.create({
      data: {
        siteId: site.id,
        fingerprint: `moved-${name}`,
        title: "Réécrire la page des tarifs",
        source: "AUDIT",
        sourceRef: "missing_title",
        kind: "CODE",
        pageUrl: OLD_PAGE,
      },
    });
    for (let i = 0; i < 56; i++) {
      const date = new Date(at.getTime() - (i + 3) * 86_400_000)
        .toISOString()
        .slice(0, 10);
      await p.gscPageDay.createMany({
        data: [
          { siteId: site.id, date, page: NEW_PAGE, clicks: 10, impressions: 100, positionSum: 500 },
          { siteId: site.id, date, page: "https://nouveau-proof.example/", clicks: 1, impressions: 10, positionSum: 30 },
        ],
      });
    }
    return { site, rec };
  }

  it("retrouve sous l'adresse en vigueur les données d'une page enregistrée sous l'ancienne adresse", async () => {
    const { rec } = await moved("Déménagé", "https://ancien-proof.example/");
    const baseline = await effects.captureOutcomeBaseline(rec.id, at);
    const data = JSON.parse(baseline.snapshot) as { pageUrl: string; gsc: { clicks: number }[]; control: { clicks: number }[] };
    expect(data.pageUrl).toBe(OLD_PAGE); // l'adresse enregistrée n'est pas réécrite
    expect(data.gsc).toHaveLength(28);
    expect(data.gsc.every((row) => row.clicks === 10)).toBe(true);
    // Le groupe témoin ne contient que l'autre page, jamais la page mesurée.
    expect(data.control).toHaveLength(28);
    expect(data.control.every((row) => row.clicks === 1)).toBe(true);

    const { getRecommendation } = await import("../superviseur/store");
    const { buildRecommendationPriorities } = await import("./diagnostic");
    const full = await getRecommendation(rec.id);
    if (!full) throw new Error("Recommandation absente");
    const result = (await buildRecommendationPriorities([full], at)).get(rec.id)!;
    expect(result.diagnosis.evidence.map((e) => e.source)).toContain("GSC");
    expect(result.diagnosis.missing).not.toContain("GSC_COMPARABLE_WINDOW_COVERAGE");
  });

  it("sans ancienne propriété, l'adresse est cherchée telle quelle", async () => {
    const { rec } = await moved("Sans ancienne propriété", null);
    const baseline = await effects.captureOutcomeBaseline(rec.id, at);
    const data = JSON.parse(baseline.snapshot) as { gsc: unknown[]; control: unknown[] };
    expect(data.gsc).toEqual([]);
    expect(data.control).toHaveLength(56);

    const { getRecommendation } = await import("../superviseur/store");
    const { buildRecommendationPriorities } = await import("./diagnostic");
    const full = await getRecommendation(rec.id);
    if (!full) throw new Error("Recommandation absente");
    const result = (await buildRecommendationPriorities([full], at)).get(rec.id)!;
    expect(result.diagnosis.evidence.map((e) => e.source)).not.toContain("GSC");
  });
});
