import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isoWeekKey } from "@/lib/alerts/rules";
import { buildTrafficBlock } from "@/lib/seo/dashboard-logic";
import type { AutopilotGithub } from "./ports";
import { SITE_REPORTS_DIR } from "./types";

/** État des lieux hebdomadaire contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma) et un faux port GitHub. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

let dir: string;
let db: typeof import("@/lib/db");
let e: typeof import("./etat-des-lieux");
let reco: typeof import("./etat-reco");
let journal: typeof import("./journal");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-etat-des-lieux-"));
  const url = toUrl(join(dir, "etat.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  e = await import("./etat-des-lieux");
  reco = await import("./etat-reco");
  journal = await import("./journal");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.autopilotStatusReport.deleteMany();
  await p.autopilotEvent.deleteMany();
  await p.autopilotRecState.deleteMany();
  await p.autopilotSiteState.deleteMany();
  await p.autopilotSitePolicy.deleteMany();
  await p.autopilotPolicy.deleteMany();
  await p.seoRecommendation.deleteMany();
  await p.seoAlert.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.gscDay.deleteMany();
  await p.ga4DailyPage.deleteMany();
  await p.siteAudit.deleteMany();
  await p.claudeRun.deleteMany();
  await p.dataForSeoSpend.deleteMany();
  await p.projectRepo.deleteMany();
  await p.project.deleteMany();
  await p.site.deleteMany();
});

const NOW = new Date("2026-10-31T10:00:00.000Z");
const days = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const mins = (n: number) => new Date(NOW.getTime() + n * 60_000);
const WEEK_KEY = isoWeekKey(NOW);

const mkSite = (domain: string, extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });

async function linkRepo(siteKey: string, fullName: string) {
  const project = await db.prisma.project.create({ data: { name: `P ${fullName}` } });
  return db.prisma.projectRepo.create({ data: { projectId: project.id, fullName, siteId: siteKey } });
}

let n = 0;
const mkReco = (siteId: string, over: Record<string, unknown> = {}) =>
  db.prisma.seoRecommendation.create({ data: { siteId, source: "AUDIT", fingerprint: `f${++n}`, title: `Reco ${n}`, ...over } });

function fakeGithub(impl?: AutopilotGithub["createFilePullRequest"]) {
  const createFilePullRequest = vi.fn<AutopilotGithub["createFilePullRequest"]>(impl ?? (async (_repo, opts) => ({ number: 7, url: `https://github.com/acme/site/pull/7#${opts.branch.length}` })));
  const github = { createFilePullRequest } as unknown as AutopilotGithub;
  return { github, createFilePullRequest };
}

/** Un site complet : audits, Search Console, GA4, mots-clés suivis et relevés, recommandations, journal, attention, alerte, coûts. */
async function seedRichSite() {
  const site = await mkSite("riche.example", { gscProperty: "sc-domain:riche.example", ga4PropertyId: "123" });
  const p = db.prisma;
  await p.siteAudit.create({ data: { siteId: site.id, status: "SUCCESS", trigger: "SCHEDULED", finishedAt: days(-14), healthScore: 70, errorCount: 9, warningCount: 20, pagesCrawled: 10 } });
  await p.siteAudit.create({ data: { siteId: site.id, status: "SUCCESS", trigger: "SCHEDULED", finishedAt: days(-1), healthScore: 80, errorCount: 3, warningCount: 7, pagesCrawled: 10 } });

  await p.gscDay.createMany({
    data: [
      { siteId: site.id, date: "2026-10-10", device: "ALL", clicks: 100, impressions: 1000, ctr: 0.1, position: 10 },
      { siteId: site.id, date: "2026-10-20", device: "ALL", clicks: 50, impressions: 500, ctr: 0.1, position: 20 },
      { siteId: site.id, date: "2026-09-20", device: "ALL", clicks: 80, impressions: 800, ctr: 0.1, position: 12 },
      // Données à jour : Google a livré jusqu'à la fin théorique (2026-10-29), la période n'est pas décalée.
      { siteId: site.id, date: "2026-10-29", device: "ALL", clicks: 0, impressions: 0, ctr: 0, position: 0 },
    ],
  });
  await p.ga4DailyPage.createMany({
    data: [
      { siteId: site.id, date: "2026-10-12", landingPage: "/", sessions: 40, conversions: 0 },
      { siteId: site.id, date: "2026-09-12", landingPage: "/", sessions: 25, conversions: 0 },
    ],
  });

  const kw = async (query: string) => p.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: site.domain, query, status: "TRACKED" } });
  const [k1, k2, k3] = [await kw("agence seo"), await kw("seo abidjan"), await kw("référencement")];
  const check = (keywordId: string, weekStart: string, position: number | null) =>
    p.seoRankCheck.create({ data: { siteId: site.id, keywordId, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart, position } });
  await check(k1.id, "2026-10-19", 12);
  await check(k1.id, "2026-10-26", 2);
  await check(k2.id, "2026-10-19", 3);
  await check(k2.id, "2026-10-26", 9);
  await check(k3.id, "2026-10-19", null);
  await check(k3.id, "2026-10-26", 50);

  await mkReco(site.id, { status: "PROPOSED" });
  await mkReco(site.id, { status: "PROPOSED" });
  await mkReco(site.id, { status: "MERGED", kind: "CODE" });
  const waiting = await mkReco(site.id, { status: "READY_TO_MERGE", title: `# Titre piégé [x](http://evil.example) <script>alert(1)</script> ${TOKEN}`, prUrl: "https://github.com/acme/riche/pull/21" });
  const manualOpen = await mkReco(site.id, { status: "PROPOSED", kind: "EXTERNAL_MANUAL", title: "Obtenir un lien depuis un annuaire" });
  await mkReco(site.id, { status: "DONE", kind: "EXTERNAL_MANUAL", title: "Action déjà faite" });
  await reco.setAttention(waiting.id, "VERIFIER_REFUSED", days(-1));

  await journal.recordEvent({ type: "MERGED", siteId: site.id, message: "Pull request fusionnée.", prUrl: "https://github.com/acme/riche/pull/20" }, days(-1));
  await journal.recordEvent({ type: "AUTO_APPROVED", siteId: site.id, message: `Approuvée ${TOKEN}` }, days(-2));
  await journal.recordEvent({ type: "MERGED", siteId: site.id, message: "Trop ancienne." }, days(-10));
  await journal.recordEvent({ type: "PASS_TRIGGERED", siteId: site.id, message: "Bruit." }, days(-1));

  await p.seoAlert.create({ data: { siteId: site.id, kind: "traffic_drop", dedupKey: "k1", subject: "global", title: "Baisse de trafic", severity: "warning", status: "OPEN" } });
  await p.seoAlert.create({ data: { siteId: site.id, kind: "page_error", dedupKey: "k2", subject: "/a", title: "Page en erreur", severity: "critical", status: "OPEN" } });
  await p.seoAlert.create({ data: { siteId: site.id, kind: "page_error", dedupKey: "k3", subject: "/b", title: "Résolue", severity: "critical", status: "RESOLVED" } });

  await p.claudeRun.create({ data: { title: "run 1", siteId: site.id, costUsd: 1.25, authMode: "API", createdAt: days(-2) } });
  await p.claudeRun.create({ data: { title: "run 2", siteId: site.id, costUsd: 0.75, authMode: "SUBSCRIPTION", createdAt: days(-3) } });
  await p.claudeRun.create({ data: { title: "run 3", siteId: site.id, costUsd: 2, authMode: "API", createdAt: days(-20) } });
  await p.dataForSeoSpend.create({ data: { month: "2026-10", service: "serp", costUsd: 0.4, createdAt: days(-2) } });
  await p.dataForSeoSpend.create({ data: { month: "2026-10", service: "serp", costUsd: 0.6, createdAt: days(-15) } });
  return { site, manualOpen, waiting };
}

describe("generateStatusReport", () => {
  it("réunit les chiffres du site", async () => {
    const { site, manualOpen, waiting } = await seedRichSite();
    const d = await e.generateStatusReport(site.id, NOW);

    expect(d).toMatchObject({ siteId: site.id, siteName: "riche.example", domain: "riche.example", weekKey: WEEK_KEY, generatedAt: NOW.toISOString() });
    expect(d.health).toEqual({ score: 80, previous: 70, errors: 3, warnings: 7 });
    expect(d.search).toEqual({ clicks28d: 150, clicksPrevious28d: 80, impressions28d: 1500, averagePosition: 13.3 });
    expect(d.period).toEqual({ from: "2026-10-02", to: "2026-10-29" });
    expect(d.searchDataEnd).toEqual({ latest: "2026-10-29", shiftedDays: 0, stale: false });
    expect(d.ga4Sessions28d).toBe(40);
    expect(d.ga4SessionsPrevious28d).toBe(25);
    expect(d.positions).toMatchObject({ tracked: 3, top3: 1, top10: 2, top100: 3 });
    expect(d.positions.visibilityDelta).not.toBeNull();
    expect(d.trackedKeywordMoves.gains).toEqual([{ query: "agence seo", from: 12, to: 2, delta: 10 }]);
    expect(d.trackedKeywordMoves.losses).toEqual([{ query: "seo abidjan", from: 3, to: 9, delta: -6 }]);

    expect(d.recommendations).toMatchObject({ PROPOSED: 3, MERGED: 1, READY_TO_MERGE: 1, DONE: 1, "EXTERNAL_MANUAL:PROPOSED": 1, "EXTERNAL_MANUAL:DONE": 1 });

    expect(d.actionsOfTheWeek.map((a) => a.type)).toEqual(["AUTO_APPROVED", "MERGED"]);
    expect(d.actionsOfTheWeek[1].prUrl).toBe("https://github.com/acme/riche/pull/20");
    expect(JSON.stringify(d)).not.toContain(TOKEN);

    expect(d.waitingForYou).toHaveLength(1);
    expect(d.waitingForYou[0]).toMatchObject({ id: waiting.id, reason: "VERIFIER_REFUSED", prUrl: "https://github.com/acme/riche/pull/21" });
    expect(d.manualActions).toEqual([{ id: manualOpen.id, title: "Obtenir un lien depuis un annuaire" }]);

    expect(d.openAlerts.count).toBe(2);
    expect(d.openAlerts.items.map((a) => a.title)).toEqual(["Page en erreur", "Baisse de trafic"]);

    expect(d.spend).toEqual({ aiUsd: 2, dataForSeoUsd: 0.4 });
    expect(d.spendDetail).toEqual({ aiWeekByMode: { API: 1.25, SUBSCRIPTION: 0.75 }, aiMonthUsd: 4, dataForSeoWeekUsd: 0.4, dataForSeoMonthUsd: 1 });
  });

  it("donne des null et des zéros pour un site sans aucune donnée", async () => {
    const site = await mkSite("vide.example");
    const d = await e.generateStatusReport(site.id, NOW);
    expect(d.health).toEqual({ score: null, previous: null, errors: 0, warnings: 0 });
    expect(d.search).toEqual({ clicks28d: null, clicksPrevious28d: null, impressions28d: null, averagePosition: null });
    expect(d.ga4Sessions28d).toBeNull();
    expect(d.positions).toEqual({ tracked: 0, top3: 0, top10: 0, top100: 0, visibilityDelta: null });
    expect(d.recommendations).toEqual({});
    expect(d.actionsOfTheWeek).toEqual([]);
    expect(d.spend).toEqual({ aiUsd: 0, dataForSeoUsd: 0 });
    expect(e.renderStatusReportMarkdown(d)).toContain("Aucun audit réussi");
  });

  it("lève pour un site inconnu", async () => {
    await expect(e.generateStatusReport("inconnu", NOW)).rejects.toThrow("Site introuvable");
  });

  it("le Markdown du site riche ne contient rien d'actif ni aucun secret", async () => {
    const { site } = await seedRichSite();
    const md = e.renderStatusReportMarkdown(await e.generateStatusReport(site.id, NOW));
    expect(md).not.toContain(TOKEN);
    expect(md).not.toContain("ghp_abc");
    expect(md).not.toContain("evil.example");
    expect(md).not.toMatch(/(?<!\\)</);
    expect(md).toContain("[PR n°20](https://github.com/acme/riche/pull/20)");
    expect(md).toContain("[PR n°21](https://github.com/acme/riche/pull/21)");
    expect(md.split("\n").filter((l) => /^#{1,6}\s/.test(l))).toHaveLength(12);
  });
});

describe("generateStatusReport : période Search Console finie au dernier jour livré par Google", () => {
  // NOW = 2026-10-31 10:00 UTC, soit 03:00 à Los Angeles : fin théorique = 2026-10-29.
  const NOMINAL_TO = "2026-10-29";
  const shift = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  /** Une ligne GscDay (device ALL) par jour, des 90 jours précédant `lastDay` jusqu'à `lastDay` inclus (comme l'import : aucun trou). */
  async function seedGsc(siteId: string, lastDay: string, clicksOf: (date: string) => number) {
    await db.prisma.gscDay.deleteMany({ where: { siteId } });
    await db.prisma.gscDay.createMany({
      data: Array.from({ length: 90 }, (_, i) => shift(lastDay, -i)).map((date) => ({ siteId, date, device: "ALL", clicks: clicksOf(date), impressions: clicksOf(date) * 10, ctr: 0.1, position: 5 })),
    });
  }
  const evolution = (d: { search: { clicks28d: number | null; clicksPrevious28d: number | null } }) =>
    d.search.clicks28d === null || d.search.clicksPrevious28d === null ? null : (d.search.clicks28d - d.search.clicksPrevious28d) / d.search.clicksPrevious28d;
  /** Lecture d'AVANT la correction : fenêtre finie à la fin théorique, jours non livrés absents. */
  async function oldReading(siteId: string) {
    const rows = await db.prisma.gscDay.findMany({ where: { siteId, device: "ALL" }, select: { date: true, clicks: true } });
    return buildTrafficBlock(true, rows, NOMINAL_TO);
  }

  it("trafic stable : 0 % avec 0, 1, 2 ou 3 jours pas encore livrés (l'ancienne lecture concluait à une baisse de 4 à 11 %)", async () => {
    const site = await mkSite("stable.example", { gscProperty: "sc-domain:stable.example", ga4PropertyId: "9" });
    // GA4 à jour jusqu'à hier : ses deux fenêtres restent complètes quand la période recule.
    await db.prisma.ga4DailyPage.createMany({ data: Array.from({ length: 90 }, (_, i) => ({ siteId: site.id, date: shift("2026-10-30", -i), landingPage: "/", sessions: 5, conversions: 0 })) });
    for (const lag of [0, 1, 2, 3]) {
      const latest = shift(NOMINAL_TO, -lag);
      await seedGsc(site.id, latest, () => 10);
      const d = await e.generateStatusReport(site.id, NOW);
      expect(d.search).toMatchObject({ clicks28d: 280, clicksPrevious28d: 280, impressions28d: 2800 });
      expect(evolution(d)).toBe(0);
      expect(d.period).toEqual({ from: shift(latest, -27), to: latest });
      expect(d.searchDataEnd).toEqual({ latest, shiftedDays: lag, stale: false });
      expect(d.ga4Sessions28d).toBe(140);
      expect(d.ga4SessionsPrevious28d).toBe(140);
      const md = e.renderStatusReportMarkdown(d);
      expect(md).toContain("280 clic(s) sur 28 jours (0 % par rapport aux 28 jours d'avant)");
      // Preuve du défaut : l'ancienne lecture comptait 28 - lag jours contre 28.
      const old = await oldReading(site.id);
      expect(old.state === "OK" && old.clicks).toBe(280 - 10 * lag);
      expect(old.state === "OK" && old.previousClicks).toBe(280);
    }
  });

  it("vraie baisse, vraie hausse, stabilité : mêmes conclusions avec ou sans jours manquants en fin de fenêtre", async () => {
    const site = await mkSite("sens.example", { gscProperty: "sc-domain:sens.example" });
    const series: Record<string, (date: string) => number> = {
      baisse: (date) => (date <= "2026-09-20" ? 20 : 10),
      hausse: (date) => (date <= "2026-09-20" ? 10 : 20),
      stable: () => 7,
    };
    const sign = (x: number | null) => (x === null ? null : Math.sign(Math.round(x * 1000)));
    for (const [name, clicksOf] of Object.entries(series)) {
      await seedGsc(site.id, NOMINAL_TO, clicksOf);
      const complete = sign(evolution(await e.generateStatusReport(site.id, NOW)));
      expect(complete, name).toBe(name === "baisse" ? -1 : name === "hausse" ? 1 : 0);
      for (const lag of [1, 2, 3]) {
        // Mêmes données, les `lag` derniers jours pas encore livrés.
        await seedGsc(site.id, shift(NOMINAL_TO, -lag), clicksOf);
        expect(sign(evolution(await e.generateStatusReport(site.id, NOW))), `${name}, retard ${lag}`).toBe(complete);
      }
    }
  });

  it("données arrêtées depuis 10 jours : période théorique gardée, aucune comparaison, aucune baisse conclue", async () => {
    const site = await mkSite("arrete.example", { gscProperty: "sc-domain:arrete.example" });
    const latest = shift(NOMINAL_TO, -10);
    await seedGsc(site.id, latest, () => 10);
    // Preuve du défaut : l'ancienne lecture comparait 18 jours à 28 (baisse fictive de 36 %).
    const old = await oldReading(site.id);
    expect(old.state === "OK" && [old.clicks, old.previousClicks]).toEqual([180, 280]);

    const d = await e.generateStatusReport(site.id, NOW);
    expect(d.search).toMatchObject({ clicks28d: 180, clicksPrevious28d: null });
    expect(evolution(d)).toBeNull();
    expect(d.period).toEqual({ from: "2026-10-02", to: NOMINAL_TO });
    expect(d.searchDataEnd).toEqual({ latest, shiftedDays: 0, stale: true });
    const md = e.renderStatusReportMarkdown(d);
    expect(md).toContain("aucune donnée plus récente n'a été importée");
    expect(md).toContain("aucune comparaison avec les 28 jours d'avant");
    expect(md).not.toMatch(/-\d+ %/);
  });

  it("site sans propriété Search Console : période théorique, aucun dernier jour (non-régression)", async () => {
    const site = await mkSite("sanspropriete.example");
    await seedGsc(site.id, shift(NOMINAL_TO, -2), () => 10);
    const d = await e.generateStatusReport(site.id, NOW);
    expect(d.period).toEqual({ from: "2026-10-02", to: NOMINAL_TO });
    expect(d.searchDataEnd).toEqual({ latest: null, shiftedDays: 0, stale: false });
    expect(d.search.clicks28d).toBeNull();
  });
});

describe("runWeeklyStatusReports", () => {
  it("produit un rapport par site, verse celui du site relié et classe l'autre SKIPPED", async () => {
    const { site: a } = await seedRichSite();
    await linkRepo(a.id, "acme/riche");
    const b = await mkSite("sansdepot.example");
    const { github, createFilePullRequest } = fakeGithub();

    const out = await e.runWeeklyStatusReports({ now: NOW }, { github });
    expect(out.errors).toEqual([]);
    expect(out.processed).toBe(2);

    expect(createFilePullRequest).toHaveBeenCalledTimes(1);
    const [repo, opts] = createFilePullRequest.mock.calls[0];
    expect(repo).toBe("acme/riche");
    expect(opts.branch).toBe("claude/etat-des-lieux-2026-10-31");
    expect(opts.path).toBe(`${SITE_REPORTS_DIR}/2026-10-31-etat-des-lieux.md`);
    expect(opts.path.startsWith("docs/seo/rapports/")).toBe(true);
    expect(opts.path.slice("docs/seo/rapports/".length)).not.toContain("/");
    expect(opts.content).not.toContain(TOKEN);

    const rowA = await db.prisma.autopilotStatusReport.findUniqueOrThrow({ where: { siteId_weekKey: { siteId: a.id, weekKey: WEEK_KEY } } });
    expect(rowA).toMatchObject({ fileName: "2026-10-31-etat-des-lieux.md", publishState: "PR_OPEN", publishError: null });
    expect(rowA.publishPrUrl).toMatch(/^https:\/\/github\.com\/acme\/site\/pull\/7/);
    expect(rowA.markdown).toBe(opts.content);
    expect(JSON.parse(rowA.data)).toMatchObject({ siteId: a.id, weekKey: WEEK_KEY, ga4Sessions28d: 40 });

    const rowB = await db.prisma.autopilotStatusReport.findUniqueOrThrow({ where: { siteId_weekKey: { siteId: b.id, weekKey: WEEK_KEY } } });
    expect(rowB.publishState).toBe("SKIPPED");
    expect(rowB.publishPrUrl).toBeNull();

    const generated = await journal.listEvents({ types: ["REPORT_GENERATED"] });
    const published = await journal.listEvents({ types: ["REPORT_PUBLISHED"] });
    expect(generated.total).toBe(2);
    expect(published.items).toHaveLength(1);
    expect(published.items[0]).toMatchObject({ siteId: a.id, prUrl: rowA.publishPrUrl });

    const state = await db.prisma.autopilotSiteState.findUniqueOrThrow({ where: { siteId: a.id } });
    expect(state.lastWeeklyReportWeek).toBe(WEEK_KEY);
    for (const row of [rowA, rowB]) expect(row.markdown).not.toContain(TOKEN);
  });

  it("une seule fois par site et par semaine, une nouvelle semaine donne un nouveau rapport", async () => {
    const { site } = await seedRichSite();
    await linkRepo(site.id, "acme/riche");
    const { github, createFilePullRequest } = fakeGithub();

    expect((await e.runWeeklyStatusReports({ now: NOW }, { github })).processed).toBe(1);
    const again = await e.runWeeklyStatusReports({ now: days(1) }, { github });
    expect(again).toEqual({ processed: 0, notes: [], errors: [] });
    expect(await db.prisma.autopilotStatusReport.count()).toBe(1);
    expect(createFilePullRequest).toHaveBeenCalledTimes(1);

    const next = await e.runWeeklyStatusReports({ now: days(7) }, { github });
    expect(next.processed).toBe(1);
    expect(await db.prisma.autopilotStatusReport.count()).toBe(2);
    expect(createFilePullRequest).toHaveBeenCalledTimes(2);
    expect(createFilePullRequest.mock.calls[1][1].branch).toBe("claude/etat-des-lieux-2026-11-07");
    const state = await db.prisma.autopilotSiteState.findUniqueOrThrow({ where: { siteId: site.id } });
    expect(state.lastWeeklyReportWeek).toBe(isoWeekKey(days(7)));
  });

  it("deux cycles en parallèle ne produisent qu'un rapport par site", async () => {
    const a = await mkSite("a.example");
    const b = await mkSite("b.example");
    const { github } = fakeGithub();
    const results = await Promise.all([e.runWeeklyStatusReports({ now: NOW }, { github }), e.runWeeklyStatusReports({ now: NOW }, { github })]);
    expect(results.flatMap((r) => r.errors)).toEqual([]);
    expect(await db.prisma.autopilotStatusReport.count({ where: { siteId: { in: [a.id, b.id] } } })).toBe(2);
  });

  it("un port qui échoue donne FAILED sans exception, avec une erreur masquée, un événement WARNING, et n'est pas retenté avant le délai", async () => {
    const { site } = await seedRichSite();
    await linkRepo(site.id, "acme/riche");
    const { github, createFilePullRequest } = fakeGithub(async () => {
      throw new Error(`GitHub a refusé (jeton ${TOKEN}) ${"x".repeat(600)}`);
    });

    const out = await e.runWeeklyStatusReports({ now: NOW }, { github });
    expect(out.processed).toBe(1);
    expect(out.errors).toHaveLength(1);
    expect(out.errors.join(" ")).not.toContain(TOKEN);

    const row = await db.prisma.autopilotStatusReport.findUniqueOrThrow({ where: { siteId_weekKey: { siteId: site.id, weekKey: WEEK_KEY } } });
    expect(row.publishState).toBe("FAILED");
    expect(row.publishError).toContain("Tentative 1/3");
    expect(row.publishError).not.toContain(TOKEN);
    expect(row.publishError!.length).toBeLessThanOrEqual(300);
    expect(row.publishPrUrl).toBeNull();
    expect(row.markdown.length).toBeGreaterThan(100);
    const events = (await journal.listEvents({ types: ["REPORT_PUBLISHED"] })).items;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ severity: "WARNING", siteId: site.id, message: "Versement de l'état des lieux échoué (tentative 1/3)." });
    expect(JSON.parse(events[0].detail!)).toEqual({ weekKey: WEEK_KEY, attempt: 1 });

    // Délai (15 min) non écoulé : le port n'est pas rappelé.
    const early = await e.runWeeklyStatusReports({ now: mins(14) }, { github });
    expect(early).toEqual({ processed: 0, notes: [], errors: [] });
    expect(createFilePullRequest).toHaveBeenCalledTimes(1);
  });

  describe("reprise des versements en échec", () => {
    async function failingSite() {
      const { site } = await seedRichSite();
      await linkRepo(site.id, "acme/riche");
      return site;
    }
    const failing = () =>
      fakeGithub(async () => {
        throw new Error(`refus ${TOKEN}`);
      });
    const row = (siteId: string) => db.prisma.autopilotStatusReport.findUniqueOrThrow({ where: { siteId_weekKey: { siteId, weekKey: WEEK_KEY } } });
    const events = async (like: string) => (await journal.listEvents({ types: ["REPORT_PUBLISHED"], severities: ["WARNING"] })).items.filter((x) => x.message.startsWith(like));

    it("constantes : 3 tentatives, délais croissants", () => {
      expect(e.MAX_PUBLISH_ATTEMPTS).toBe(3);
      expect(e.PUBLISH_RETRY_DELAYS_MS).toEqual([15 * 60_000, 60 * 60_000]);
    });

    it("échec au 2e essai après le délai, délai plus long avant le 3e", async () => {
      const site = await failingSite();
      const { github, createFilePullRequest } = failing();
      await e.runWeeklyStatusReports({ now: NOW }, { github });
      const second = await e.runWeeklyStatusReports({ now: mins(15) }, { github });
      expect(createFilePullRequest).toHaveBeenCalledTimes(2);
      expect(second.errors).toHaveLength(1);
      expect(second.errors.join(" ")).not.toContain(TOKEN);
      expect((await row(site.id)).publishError).toContain("Tentative 2/3");

      // 3e : pas avant 60 min après le 2e échec.
      await e.runWeeklyStatusReports({ now: mins(15 + 59) }, { github });
      expect(createFilePullRequest).toHaveBeenCalledTimes(2);
      expect((await events("Versement de l'état des lieux échoué")).map((x) => x.message).sort()).toEqual([
        "Versement de l'état des lieux échoué (tentative 1/3).",
        "Versement de l'état des lieux échoué (tentative 2/3).",
      ]);
      expect(await events("Versement de l'état des lieux abandonné")).toHaveLength(0);
    });

    it("réussit au 3e essai : PR_OPEN, URL, erreur effacée, événement INFO", async () => {
      const site = await failingSite();
      let calls = 0;
      const { github, createFilePullRequest } = fakeGithub(async () => {
        if (++calls < 3) throw new Error("panne");
        return { number: 9, url: "https://github.com/acme/riche/pull/9" };
      });
      await e.runWeeklyStatusReports({ now: NOW }, { github });
      await e.runWeeklyStatusReports({ now: mins(15) }, { github });
      const ok = await e.runWeeklyStatusReports({ now: mins(75) }, { github });
      expect(createFilePullRequest).toHaveBeenCalledTimes(3);
      expect(ok.errors).toEqual([]);
      const r = await row(site.id);
      expect(r.publishState).toBe("PR_OPEN");
      expect(r.publishPrUrl).toBe("https://github.com/acme/riche/pull/9");
      expect(r.publishError).toBeNull();
      const info = (await journal.listEvents({ types: ["REPORT_PUBLISHED"], severities: ["INFO"] })).items;
      expect(info).toHaveLength(1);
      expect(info[0].prUrl).toBe("https://github.com/acme/riche/pull/9");
      expect(await events("Versement de l'état des lieux abandonné")).toHaveLength(0);

      await e.runWeeklyStatusReports({ now: mins(500) }, { github });
      expect(createFilePullRequest).toHaveBeenCalledTimes(3);
    });

    it("abandonne au 3e échec : reste FAILED, un seul événement d'abandon sur plusieurs cycles, aucun appel de plus", async () => {
      const site = await failingSite();
      const attentionBefore = await db.prisma.autopilotRecState.count({ where: { attentionReason: { not: null } } });
      const { github, createFilePullRequest } = failing();
      await e.runWeeklyStatusReports({ now: NOW }, { github });
      await e.runWeeklyStatusReports({ now: mins(15) }, { github });
      const third = await e.runWeeklyStatusReports({ now: mins(75) }, { github });
      expect(third.errors).toHaveLength(1);
      expect(createFilePullRequest).toHaveBeenCalledTimes(3);

      for (const m of [100, 400, 2000]) {
        const out = await e.runWeeklyStatusReports({ now: mins(m) }, { github });
        expect(out).toEqual({ processed: 0, notes: [], errors: [] });
      }
      expect(createFilePullRequest).toHaveBeenCalledTimes(3);

      const r = await row(site.id);
      expect(r.publishState).toBe("FAILED");
      expect(r.publishError).toContain("Tentative 3/3");
      expect(r.publishError).not.toContain(TOKEN);
      const abandoned = await events("Versement de l'état des lieux abandonné");
      expect(abandoned).toHaveLength(1);
      expect(abandoned[0].message).toContain("après 3 tentatives");
      expect(abandoned[0].message).not.toContain(TOKEN);
      expect(await events("Versement de l'état des lieux échoué")).toHaveLength(3);
      expect(await db.prisma.autopilotRecState.count({ where: { attentionReason: { not: null } } })).toBe(attentionBefore);
      for (const ev of (await journal.listEvents({})).items) expect(`${ev.message} ${ev.detail ?? ""}`).not.toContain(TOKEN);
    });

    it("un FAILED sans trace dans le journal (ancien) compte pour la 1re tentative et est retenté", async () => {
      const site = await failingSite();
      await db.prisma.autopilotStatusReport.create({
        data: { siteId: site.id, weekKey: WEEK_KEY, generatedAt: NOW, data: "{}", markdown: "# x\n".repeat(50), fileName: "2026-10-31-etat-des-lieux.md", publishState: "FAILED", publishError: "ancienne panne" },
      });
      await db.prisma.autopilotSiteState.create({ data: { siteId: site.id, lastWeeklyReportWeek: WEEK_KEY } });
      const { github, createFilePullRequest } = fakeGithub();
      await e.runWeeklyStatusReports({ now: mins(10) }, { github });
      expect(createFilePullRequest).not.toHaveBeenCalled();
      await e.runWeeklyStatusReports({ now: mins(20) }, { github });
      expect(createFilePullRequest).toHaveBeenCalledTimes(1);
      expect((await row(site.id)).publishState).toBe("PR_OPEN");
    });

    it("deux cycles simultanés ne comptent qu'une tentative en échec", async () => {
      const site = await failingSite();
      const { github } = failing();
      await e.runWeeklyStatusReports({ now: NOW }, { github });
      await Promise.all([e.runWeeklyStatusReports({ now: mins(15) }, { github }), e.runWeeklyStatusReports({ now: mins(15) }, { github })]);
      expect((await row(site.id)).publishError).toContain("Tentative 2/3");
      expect(await events("Versement de l'état des lieux échoué")).toHaveLength(2);
    });
  });

  it("le port réel pas encore branché ne fait pas lever l'étape", async () => {
    const { site } = await seedRichSite();
    await linkRepo(site.id, "acme/riche");
    const out = await e.runWeeklyStatusReports({ now: NOW });
    expect(out.processed).toBe(1);
    const row = await db.prisma.autopilotStatusReport.findFirstOrThrow({ where: { siteId: site.id } });
    expect(row.publishState).toBe("FAILED");
  });

  it("un rapport resté NONE (arrêt avant le versement) est versé au cycle suivant, sans être régénéré", async () => {
    const { site } = await seedRichSite();
    await linkRepo(site.id, "acme/riche");
    await db.prisma.autopilotStatusReport.create({
      data: { siteId: site.id, weekKey: WEEK_KEY, generatedAt: NOW, data: "{}", markdown: "# Déjà produit\n", fileName: "2026-10-31-etat-des-lieux.md" },
    });
    await db.prisma.autopilotSiteState.create({ data: { siteId: site.id, lastWeeklyReportWeek: WEEK_KEY } });
    const { github, createFilePullRequest } = fakeGithub();
    const generate = vi.fn();

    const out = await e.runWeeklyStatusReports({ now: days(1) }, { github, generate });
    expect(generate).not.toHaveBeenCalled();
    expect(out.processed).toBe(0);
    expect(createFilePullRequest).toHaveBeenCalledTimes(1);
    expect(createFilePullRequest.mock.calls[0][1]).toMatchObject({ content: "# Déjà produit\n", branch: "claude/etat-des-lieux-2026-10-31" });
    const row = await db.prisma.autopilotStatusReport.findFirstOrThrow({ where: { siteId: site.id } });
    expect(row.publishState).toBe("PR_OPEN");
  });

  it("ne reverse pas un rapport déjà PR_OPEN, MERGED ou SKIPPED", async () => {
    const { site } = await seedRichSite();
    await linkRepo(site.id, "acme/riche");
    for (const [i, state] of (["PR_OPEN", "MERGED", "SKIPPED"] as const).entries()) {
      await db.prisma.autopilotStatusReport.create({ data: { siteId: site.id, weekKey: `2026-W0${i + 1}`, generatedAt: days(-30 + i), data: "{}", markdown: "x", fileName: `2026-0${i + 1}-01-etat-des-lieux.md`, publishState: state } });
    }
    const { github, createFilePullRequest } = fakeGithub();
    await e.runWeeklyStatusReports({ now: NOW }, { github });
    expect(createFilePullRequest).toHaveBeenCalledTimes(1); // seul le rapport de la semaine courante
  });

  it("ignore les sites archivés, désactivés ou couverts par le coupe-circuit ; une erreur sur un site n'arrête pas les autres", async () => {
    const ok = await mkSite("ok.example");
    const bad = await mkSite("bad.example");
    await mkSite("archive.example", { archivedAt: days(-1) });
    const off = await mkSite("off.example");
    await db.prisma.autopilotSitePolicy.create({ data: { siteId: off.id, enabled: false } });
    const generate = vi.fn(async (siteId: string, now?: Date) => {
      if (siteId === bad.id) throw new Error(`panne ${TOKEN}`);
      return e.generateStatusReport(siteId, now);
    });

    const out = await e.runWeeklyStatusReports({ now: NOW }, { github: fakeGithub().github, generate });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(out.processed).toBe(1);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).not.toContain(TOKEN);
    expect(await db.prisma.autopilotStatusReport.findMany({ select: { siteId: true } })).toEqual([{ siteId: ok.id }]);

    await db.prisma.autopilotStatusReport.deleteMany();
    await db.prisma.autopilotSiteState.deleteMany();
    await db.prisma.autopilotPolicy.create({ data: { id: "default", enabled: false } });
    generate.mockClear();
    expect((await e.runWeeklyStatusReports({ now: NOW }, { github: fakeGithub().github, generate })).processed).toBe(0);
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("markStatusReportMerged", () => {
  it("passe PR_OPEN à MERGED une seule fois", async () => {
    const site = await mkSite("fusion.example");
    const mk = (weekKey: string, publishState: string) =>
      db.prisma.autopilotStatusReport.create({ data: { siteId: site.id, weekKey, generatedAt: NOW, data: "{}", markdown: "x", fileName: "f.md", publishState } });
    await mk("2026-W44", "PR_OPEN");
    await mk("2026-W43", "NONE");

    expect(await e.markStatusReportMerged(site.id, "2026-W43", NOW)).toBe(false);
    expect(await e.markStatusReportMerged(site.id, "2026-W44", NOW)).toBe(true);
    expect(await e.markStatusReportMerged(site.id, "2026-W44", NOW)).toBe(false);
    const row = await db.prisma.autopilotStatusReport.findUniqueOrThrow({ where: { siteId_weekKey: { siteId: site.id, weekKey: "2026-W44" } } });
    expect(row).toMatchObject({ publishState: "MERGED", publishedAt: NOW });
    expect((await db.prisma.autopilotStatusReport.findUniqueOrThrow({ where: { siteId_weekKey: { siteId: site.id, weekKey: "2026-W43" } } })).publishState).toBe("NONE");
  });
});
