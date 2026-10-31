import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PassResult } from "../superviseur/passage";
import type { EventTriggerDeps } from "./declencheurs";

/** Déclenchement sur événement contre une VRAIE base SQLite temporaire ; passages simulés (aucune IA, aucun réseau). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let d: typeof import("./declencheurs");
let pol: typeof import("./politique");
let tag: typeof import("@/lib/seo/rank-collect-logic");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-declencheurs-"));
  const url = toUrl(join(dir, "declencheurs.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  d = await import("./declencheurs");
  pol = await import("./politique");
  tag = await import("@/lib/seo/rank-collect-logic");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.autopilotEvent.deleteMany();
  await p.autopilotPolicy.deleteMany();
  await p.autopilotSitePolicy.deleteMany();
  await p.dataForSeoSpend.deleteMany();
  await p.claudeRun.deleteMany();
  await p.projectRepo.deleteMany();
  await p.project.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

const T0 = new Date("2026-10-31T10:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const WEEK = "2026-10-26";
const OLD_WEEK = "2026-10-19";

// ── Fixtures ─────────────────────────────────────────────────

const mkSite = (domain: string, umamiWebsiteId?: string) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...(umamiWebsiteId ? { umamiWebsiteId } : {}) } });
type SiteRow = Awaited<ReturnType<typeof mkSite>>;
const keyOf = (s: SiteRow) => s.umamiWebsiteId ?? s.id;

async function linkRepo(s: SiteRow) {
  const project = await db.prisma.project.create({ data: { name: `P ${s.domain}` } });
  await db.prisma.projectRepo.create({ data: { projectId: project.id, fullName: `acme/${s.domain}`, siteId: keyOf(s) } });
}

/** Site relié à un dépôt (donc actif par défaut). */
async function mkActiveSite(domain: string, umami?: string): Promise<SiteRow> {
  const s = await mkSite(domain, umami);
  await linkRepo(s);
  return s;
}

const mkKeyword = (s: SiteRow, query: string) => db.prisma.seoKeyword.create({ data: { siteId: keyOf(s), siteDomain: s.domain, query, seoSiteId: s.id } });
const mkRank = (s: SiteRow, keywordId: string, weekStart: string, checkedAt: Date, device = "desktop") =>
  db.prisma.seoRankCheck.create({ data: { siteId: s.id, keywordId, device, locationCode: 0, languageCode: "fr", weekStart, checkedAt, position: 5 } });
const mkMarker = (keywordId: string, weekStart: string, createdAt: Date) =>
  db.prisma.dataForSeoSpend.create({
    data: { month: "2026-10", service: "serp_pending", costUsd: 0, createdAt, taskId: tag.buildRankTag({ keywordId, device: "desktop", locationCode: 0, weekStart }) },
  });
const mkAudit = (s: SiteRow, finishedAt: Date, status: "SUCCESS" | "FAILED" = "SUCCESS") =>
  db.prisma.siteAudit.create({ data: { siteId: s.id, status, trigger: "SCHEDULED", finishedAt } });
const mkGsc = (s: SiteRow, date: string, clicks: number, impressions: number, position = 5, device = "ALL") =>
  db.prisma.gscDay.create({ data: { siteId: s.id, date, device, clicks, impressions, ctr: 0.1, position } });
let n = 0;
const mkAlert = (s: SiteRow, firstSeenAt: Date, over: { severity?: string; status?: string; title?: string } = {}) =>
  db.prisma.seoAlert.create({
    data: { siteId: s.id, kind: "custom", dedupKey: `k${++n}`, subject: "x", title: over.title ?? `Alerte ${n}`, severity: over.severity ?? "critical", status: over.status ?? "OPEN", firstSeenAt },
  });
const mkRun = (s: SiteRow, over: { status?: "SUCCESS" | "FAILED"; report?: string | null; siteId?: string; kind?: "SEO_AUDIT" | "ISSUE" } = {}) =>
  db.prisma.claudeRun.create({
    data: {
      kind: over.kind ?? "SEO_AUDIT",
      title: "Analyse",
      status: over.status ?? "SUCCESS",
      siteId: over.siteId ?? keyOf(s),
      report: over.report === undefined ? "{}" : over.report,
      finishedAt: T0,
    },
  });

/** 14 jours plats (10 clics, 100 impressions, position 5) se terminant le 2026-10-18 : la fenêtre n'a pas bougé. */
async function mkFlatGsc(s: SiteRow) {
  for (let day = 5; day <= 18; day++) await mkGsc(s, `2026-10-${String(day).padStart(2, "0")}`, 10, 100);
}

const state = (s: SiteRow) => db.prisma.autopilotSiteState.findUnique({ where: { siteId: s.id } });
const journal = (type?: string) => db.prisma.autopilotEvent.findMany({ where: type ? { type } : {}, orderBy: { id: "asc" } });

// ── Passage simulé ───────────────────────────────────────────

const passResult = (over: Partial<PassResult> = {}): PassResult => ({
  passId: "pass-1",
  trigger: "EVENT",
  sitesChecked: 1,
  newRecommendations: 2,
  updatedRecommendations: 1,
  errors: [],
  auditsQueued: 0,
  sourcesRead: 5,
  sourcesUnchanged: 0,
  capped: 0,
  vanished: [],
  resolved: 0,
  ...over,
});

function fakePass(impl: (siteIds: string[]) => PassResult | Promise<PassResult> = () => passResult()) {
  return vi.fn(async (o: { siteIds: string[]; now: Date }) => impl(o.siteIds));
}

const run = (now: Date, runPass: EventTriggerDeps["runPass"], over: EventTriggerDeps = {}) => d.runEventTriggers({ now }, { isEnabled: () => true, runPass, ...over });

// ── Détection ────────────────────────────────────────────────

describe("detectSiteEvents", () => {
  it("site inconnu : aucun événement, tous les curseurs à null", async () => {
    const r = await d.detectSiteEvents("inconnu", T0);
    expect(r).toEqual({ events: [], cursors: { lastRankWeek: null, lastAuditId: null, lastGscDate: null, lastAgentRunId: null, lastCriticalAlertAt: null } });
  });

  it("sans ligne d'état, tout l'existant est nouveau ; événements dans l'ordre du contrat ; aucune écriture", async () => {
    const s = await mkSite("a.test", "umami-a");
    const kw = await mkKeyword(s, "mot");
    await mkRank(s, kw.id, WEEK, at(-60));
    const audit = await mkAudit(s, at(-120));
    await mkFlatGsc(s);
    await mkGsc(s, "2026-10-19", 500, 100); // fenêtre courante très au-dessus de la précédente
    const alert = await mkAlert(s, at(-30));
    const agent = await mkRun(s);
    const r = await d.detectSiteEvents(s.id, T0);
    expect(r.events.map((e) => [e.type, e.ref])).toEqual([
      ["RANK_WEEK", WEEK],
      ["AUDIT_DONE", audit.id],
      ["GSC_SIGNIFICANT", "2026-10-19"],
      ["CRITICAL_ALERT", alert.id],
      ["AGENT_REPORT", agent.id],
    ]);
    expect(r.events.every((e) => e.siteId === s.id && e.message.length > 0)).toBe(true);
    expect(r.cursors).toEqual({ lastRankWeek: WEEK, lastAuditId: audit.id, lastGscDate: "2026-10-19", lastAgentRunId: agent.id, lastCriticalAlertAt: alert.firstSeenAt });
    expect(await db.prisma.autopilotSiteState.count()).toBe(0);
    expect(await db.prisma.autopilotEvent.count()).toBe(0);
  });

  it("rapport d'agent : ignore un run sans rapport, en échec, d'un autre site ou d'un autre type ; utilise l'identifiant Umami", async () => {
    const s = await mkSite("a.test", "umami-a");
    await mkRun(s, { report: null });
    await mkRun(s, { status: "FAILED" });
    await mkRun(s, { siteId: s.id }); // rangé sous l'identifiant Site alors que le site a un identifiant Umami
    await mkRun(s, { kind: "ISSUE" });
    expect((await d.detectSiteEvents(s.id, T0)).events).toEqual([]);
    const ok = await mkRun(s);
    expect((await d.detectSiteEvents(s.id, T0)).events.map((e) => e.ref)).toEqual([ok.id]);
  });

  it("alerte critique : une alerte résolue, non critique ou déjà prise en compte est ignorée ; le message compte les alertes", async () => {
    const s = await mkSite("a.test");
    await mkAlert(s, at(-50), { status: "RESOLVED" });
    await mkAlert(s, at(-50), { severity: "warning" });
    const first = await mkAlert(s, at(-40), { status: "SEEN", title: "Page 500" });
    const second = await mkAlert(s, at(-30), { title: "Site inaccessible" });
    const r = await d.detectSiteEvents(s.id, T0);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ type: "CRITICAL_ALERT", ref: second.id });
    expect(r.events[0]!.message).toContain("2 alertes critiques");
    expect(r.events[0]!.message).toContain("Site inaccessible");
    expect(r.cursors.lastCriticalAlertAt).toEqual(second.firstSeenAt);
    // Curseur au niveau de la première : seule la seconde est nouvelle.
    await db.prisma.autopilotSiteState.create({ data: { siteId: s.id, lastCriticalAlertAt: first.firstSeenAt } });
    const again = await d.detectSiteEvents(s.id, T0);
    expect(again.events[0]).toMatchObject({ ref: second.id });
    expect(again.events[0]!.message).toContain("1 alerte critique");
  });

  it("semaine de relevé : un marqueur de tâche en attente la rend incomplète, sans retomber sur une semaine plus ancienne", async () => {
    const s = await mkSite("a.test");
    const kw = await mkKeyword(s, "mot");
    await mkRank(s, kw.id, OLD_WEEK, at(-600));
    await mkRank(s, kw.id, WEEK, at(-60), "mobile");
    const marker = await mkMarker(kw.id, WEEK, at(-120));
    expect((await d.detectSiteEvents(s.id, T0)).events).toEqual([]);
    await db.prisma.dataForSeoSpend.delete({ where: { id: marker.id } });
    const r = await d.detectSiteEvents(s.id, T0);
    expect(r.events).toMatchObject([{ type: "RANK_WEEK", ref: WEEK }]);
  });

  it("semaine de relevé : un marqueur d'un autre site, d'une autre semaine ou trop ancien ne bloque pas", async () => {
    const s = await mkSite("a.test");
    const other = await mkSite("b.test");
    const kw = await mkKeyword(s, "mot");
    const kwOther = await mkKeyword(other, "mot");
    await mkRank(s, kw.id, WEEK, at(-60));
    await mkMarker(kwOther.id, WEEK, at(-120));
    await mkMarker(kw.id, OLD_WEEK, at(-120));
    await mkMarker(kw.id, WEEK, new Date(T0.getTime() - 25 * 3_600_000));
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", service: "serp_pending", costUsd: 0, createdAt: at(-5), taskId: "pas-une-etiquette" } });
    expect((await d.detectSiteEvents(s.id, T0)).events.map((e) => e.type)).toEqual(["RANK_WEEK"]);
  });

  it("semaine de relevé : trop récente (moins de 10 minutes) puis détectée une fois le calme revenu", async () => {
    const s = await mkSite("a.test");
    const kw = await mkKeyword(s, "mot");
    await mkRank(s, kw.id, WEEK, at(-9));
    expect(d.RANK_SETTLE_MINUTES).toBe(10);
    expect((await d.detectSiteEvents(s.id, T0)).events).toEqual([]);
    expect((await d.detectSiteEvents(s.id, at(1))).events.map((e) => e.type)).toEqual(["RANK_WEEK"]);
  });

  it("semaine de relevé : déjà prise en compte (curseur égal ou postérieur) = rien", async () => {
    const s = await mkSite("a.test");
    const kw = await mkKeyword(s, "mot");
    await mkRank(s, kw.id, WEEK, at(-60));
    await db.prisma.autopilotSiteState.create({ data: { siteId: s.id, lastRankWeek: WEEK } });
    const r = await d.detectSiteEvents(s.id, T0);
    expect(r.events).toEqual([]);
    expect(r.cursors.lastRankWeek).toBe(WEEK);
  });

  it("Search Console : un jour non significatif avance le curseur sans événement ; un jour significatif déclenche ; seul l'appareil ALL compte", async () => {
    const s = await mkSite("a.test");
    await mkFlatGsc(s);
    await mkGsc(s, "2026-10-30", 9999, 99999, 1, "MOBILE");
    const flat = await d.detectSiteEvents(s.id, T0);
    expect(flat.events).toEqual([]);
    expect(flat.cursors.lastGscDate).toBe("2026-10-18");
    await db.prisma.autopilotSiteState.create({ data: { siteId: s.id, lastGscDate: "2026-10-18" } });
    expect((await d.detectSiteEvents(s.id, T0)).events).toEqual([]);
    await mkGsc(s, "2026-10-19", 100, 100);
    const r = await d.detectSiteEvents(s.id, T0);
    expect(r.events).toMatchObject([{ type: "GSC_SIGNIFICANT", ref: "2026-10-19" }]);
    expect(r.cursors.lastGscDate).toBe("2026-10-19");
  });

  describe("Search Console : pas de redéclenchement quotidien d'un même changement", () => {
    const setup = async () => {
      const s = await mkSite("a.test");
      await mkFlatGsc(s);
      await mkGsc(s, "2026-10-19", 100, 100);
      await db.prisma.autopilotSiteState.create({ data: { siteId: s.id, lastGscDate: "2026-10-18" } });
      const first = await d.detectSiteEvents(s.id, T0);
      const magnitude = (first.events[0] as { detail?: { magnitude?: number } }).detail?.magnitude as number;
      expect(first.events.map((e) => e.type)).toEqual(["GSC_SIGNIFICANT"]);
      expect(magnitude).toBeGreaterThan(1);
      await db.prisma.autopilotSiteState.update({ where: { siteId: s.id }, data: { lastGscDate: "2026-10-19" } });
      return { s, magnitude };
    };
    const journaled = (s: SiteRow, magnitude: number, createdAt: Date) =>
      db.prisma.autopilotEvent.create({
        data: { siteId: s.id, type: "EVENT_DETECTED", message: "x", createdAt, detail: JSON.stringify({ type: "GSC_SIGNIFICANT", ref: "2026-10-19", magnitude }) },
      });

    it("l'événement porte son ampleur dans ses précisions", async () => {
      const { magnitude } = await setup();
      expect(magnitude).toBeGreaterThan(1);
    });

    it("même changement le lendemain, dans les 7 jours : aucun nouvel événement, le curseur avance quand même", async () => {
      const { s, magnitude } = await setup();
      await journaled(s, magnitude, at(-24 * 60));
      await mkGsc(s, "2026-10-20", 10, 100);
      const r = await d.detectSiteEvents(s.id, T0);
      expect(r.events.map((e) => e.type)).not.toContain("GSC_SIGNIFICANT");
      expect(r.cursors.lastGscDate).toBe("2026-10-20");
    });

    it("aggravation (au moins 1,5 fois l'ampleur du dernier événement) : nouvel événement", async () => {
      const { s, magnitude } = await setup();
      await journaled(s, magnitude / 2, at(-24 * 60));
      await mkGsc(s, "2026-10-20", 10, 100);
      const r = await d.detectSiteEvents(s.id, T0);
      expect(r.events.map((e) => e.type)).toContain("GSC_SIGNIFICANT");
    });

    it("dernier événement vieux de plus de 7 jours : nouvel événement", async () => {
      const { s, magnitude } = await setup();
      await journaled(s, magnitude, at(-8 * 24 * 60));
      await mkGsc(s, "2026-10-20", 10, 100);
      const r = await d.detectSiteEvents(s.id, T0);
      expect(r.events.map((e) => e.type)).toContain("GSC_SIGNIFICANT");
    });

    it("l'événement d'un autre site ne compte pas", async () => {
      const { s, magnitude } = await setup();
      const other = await mkSite("b.test");
      await journaled(other, magnitude, at(-24 * 60));
      await mkGsc(s, "2026-10-20", 10, 100);
      expect((await d.detectSiteEvents(s.id, T0)).events.map((e) => e.type)).toContain("GSC_SIGNIFICANT");
    });

    it("le journal de l'étape garde l'ampleur dans le détail de l'événement", async () => {
      const s = await mkActiveSite("c.test");
      await mkFlatGsc(s);
      await mkGsc(s, "2026-10-19", 100, 100);
      await run(T0, fakePass());
      const [ev] = await journal("EVENT_DETECTED");
      expect(JSON.parse(ev.detail as string)).toMatchObject({ type: "GSC_SIGNIFICANT", ref: "2026-10-19", magnitude: expect.any(Number) });
    });
  });

  it("Search Console : la position moyenne est pondérée par les impressions", async () => {
    const s = await mkSite("a.test");
    // Fenêtre précédente (4-10 octobre) : position 5 partout. Courante (11-17) : un jour à 1 000 impressions en position 20, six à 1 impression
    // en position 5 → moyenne pondérée proche de 20 (une moyenne simple donnerait environ 7,1).
    for (let day = 4; day <= 10; day++) await mkGsc(s, `2026-10-${String(day).padStart(2, "0")}`, 10, 100, 5);
    for (let day = 11; day <= 16; day++) await mkGsc(s, `2026-10-${String(day)}`, 10, 1, 5);
    await mkGsc(s, "2026-10-17", 10, 1000, 20);
    const r = await d.detectSiteEvents(s.id, T0);
    expect(r.events.map((e) => e.type)).toContain("GSC_SIGNIFICANT");
  });
});

// ── Étape du cycle ───────────────────────────────────────────

describe("runEventTriggers : un passage par événement détecté", () => {
  const scenarios: [string, (s: SiteRow) => Promise<unknown>, string, (s: SiteRow) => Promise<string>][] = [
    [
      "RANK_WEEK",
      async (s) => {
        const kw = await mkKeyword(s, "mot");
        await mkRank(s, kw.id, WEEK, at(-60));
      },
      "lastRankWeek",
      async () => WEEK,
    ],
    ["AUDIT_DONE", (s) => mkAudit(s, at(-60)), "lastAuditId", async (s) => (await db.prisma.siteAudit.findFirstOrThrow({ where: { siteId: s.id } })).id],
    [
      "GSC_SIGNIFICANT",
      async (s) => {
        await mkFlatGsc(s);
        await mkGsc(s, "2026-10-19", 100, 100);
      },
      "lastGscDate",
      async () => "2026-10-19",
    ],
    ["CRITICAL_ALERT", (s) => mkAlert(s, at(-60)), "lastCriticalAlertAt", async (s) => (await db.prisma.seoAlert.findFirstOrThrow({ where: { siteId: s.id } })).firstSeenAt.toISOString()],
    ["AGENT_REPORT", (s) => mkRun(s), "lastAgentRunId", async (s) => (await db.prisma.claudeRun.findFirstOrThrow({ where: { siteId: keyOf(s) } })).id],
  ];

  it.each(scenarios)("%s : détecté une seule fois, le second cycle sans nouveauté ne lance rien", async (type, setup, field, expected) => {
    const s = await mkActiveSite("a.test", "umami-a");
    await setup(s);
    const pass = fakePass();
    const first = await run(T0, pass);
    expect(first).toMatchObject({ processed: 1, errors: [] });
    expect(pass).toHaveBeenCalledTimes(1);
    expect(pass.mock.calls[0]![0]).toEqual({ siteIds: [s.id], now: T0 });
    const row = await state(s);
    const value = (row as unknown as Record<string, Date | string | null>)[field];
    expect(value instanceof Date ? value.toISOString() : value).toBe(await expected(s));
    expect(row?.lastEventPassAt).toEqual(T0);
    const events = await journal("EVENT_DETECTED");
    expect(events.map((e) => JSON.parse(e.detail!).type)).toEqual([type]);
    // Second cycle, bien après le délai minimal : rien de nouveau.
    const second = await run(at(60), pass);
    expect(second).toMatchObject({ processed: 0, errors: [] });
    expect(pass).toHaveBeenCalledTimes(1);
    expect(await journal()).toHaveLength(2);
  });

  it("plusieurs événements d'un même site : UN seul passage, un EVENT_DETECTED par événement et un PASS_TRIGGERED", async () => {
    const s = await mkActiveSite("a.test");
    const kw = await mkKeyword(s, "mot");
    await mkRank(s, kw.id, WEEK, at(-60));
    await mkAudit(s, at(-60));
    await mkAlert(s, at(-60), { title: "Panne" });
    const pass = fakePass();
    const out = await run(T0, pass);
    expect(pass).toHaveBeenCalledTimes(1);
    expect(out.processed).toBe(1);
    expect(out.notes).toHaveLength(1);
    const detected = await journal("EVENT_DETECTED");
    expect(detected.map((e) => JSON.parse(e.detail!).type)).toEqual(["RANK_WEEK", "AUDIT_DONE", "CRITICAL_ALERT"]);
    expect(detected.every((e) => e.siteId === s.id && e.actor === "AUTOPILOT")).toBe(true);
    const triggered = await journal("PASS_TRIGGERED");
    expect(triggered).toHaveLength(1);
    expect(triggered[0]).toMatchObject({ siteId: s.id, actor: "AUTOPILOT" });
    expect(triggered[0]!.message).toBe("Passage du superviseur lancé pour a.test : 2 nouvelle(s) recommandation(s), 1 mise(s) à jour.");
    expect(JSON.parse(triggered[0]!.detail!)).toMatchObject({ passId: "pass-1", newRecommendations: 2, updatedRecommendations: 1 });
  });

  it("un jour Search Console non significatif avance le curseur sans passage ni journal", async () => {
    const s = await mkActiveSite("a.test");
    await mkFlatGsc(s);
    const pass = fakePass();
    const out = await run(T0, pass);
    expect(out).toMatchObject({ processed: 0, errors: [] });
    expect(pass).not.toHaveBeenCalled();
    expect(await journal()).toHaveLength(0);
    const row = await state(s);
    expect(row?.lastGscDate).toBe("2026-10-18");
    expect(row?.lastEventPassAt).toBeNull();
    // Puis un jour significatif déclenche.
    await mkGsc(s, "2026-10-19", 100, 100);
    expect((await run(at(5), pass)).processed).toBe(1);
    expect(pass).toHaveBeenCalledTimes(1);
  });

  it("semaine de relevé incomplète (marqueur en attente) puis détectée plus tard", async () => {
    const s = await mkActiveSite("a.test");
    const kw = await mkKeyword(s, "mot");
    await mkRank(s, kw.id, WEEK, at(-60));
    const marker = await mkMarker(kw.id, WEEK, at(-70));
    const pass = fakePass();
    expect((await run(T0, pass)).processed).toBe(0);
    expect(await state(s)).toBeNull();
    await db.prisma.dataForSeoSpend.delete({ where: { id: marker.id } });
    expect((await run(at(2), pass)).processed).toBe(1);
    expect((await state(s))?.lastRankWeek).toBe(WEEK);
  });

  it("semaine de relevé trop récente puis détectée plus tard", async () => {
    const s = await mkActiveSite("a.test");
    const kw = await mkKeyword(s, "mot");
    await mkRank(s, kw.id, WEEK, at(-3));
    const pass = fakePass();
    expect((await run(T0, pass)).processed).toBe(0);
    expect(pass).not.toHaveBeenCalled();
    expect((await run(at(8), pass)).processed).toBe(1);
  });

  it("ne touche pas à lastWeeklyReportWeek", async () => {
    const s = await mkActiveSite("a.test");
    await db.prisma.autopilotSiteState.create({ data: { siteId: s.id, lastWeeklyReportWeek: "2026-W44" } });
    await mkAudit(s, at(-60));
    await run(T0, fakePass());
    expect((await state(s))?.lastWeeklyReportWeek).toBe("2026-W44");
    await mkFlatGsc(s);
    await run(at(30), fakePass());
    expect((await state(s))?.lastWeeklyReportWeek).toBe("2026-W44");
  });
});

describe("runEventTriggers : les curseurs n'avancent qu'après un passage réussi", () => {
  async function siteWithAudit() {
    const s = await mkActiveSite("a.test");
    await mkAudit(s, at(-60));
    return s;
  }

  it("passage qui lève : erreur remontée (masquée), curseurs et journal inchangés, repris au cycle suivant", async () => {
    const s = await siteWithAudit();
    const out = await run(
      T0,
      fakePass(() => {
        throw new Error("panne ghp_abcdefghijklmnopqrstuvwxyz0123456789");
      }),
    );
    expect(out.processed).toBe(0);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("panne");
    expect(out.errors[0]).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(await state(s)).toBeNull();
    expect(await journal()).toHaveLength(0);
    const pass = fakePass();
    expect((await run(at(1), pass)).processed).toBe(1);
    expect((await state(s))?.lastAuditId).not.toBeNull();
  });

  it("passage sans identifiant (déjà un passage en cours) : curseurs inchangés, note, rien au journal", async () => {
    const s = await siteWithAudit();
    const out = await run(T0, fakePass(() => passResult({ passId: null })));
    expect(out).toMatchObject({ processed: 0, errors: [] });
    expect(out.notes).toHaveLength(1);
    expect(await state(s)).toBeNull();
    expect(await journal()).toHaveLength(0);
  });

  it("passage interrompu : erreur remontée, curseurs et lastEventPassAt inchangés, rien au journal", async () => {
    const s = await siteWithAudit();
    await db.prisma.autopilotSiteState.create({ data: { siteId: s.id, lastEventPassAt: at(-120) } });
    const out = await run(T0, fakePass(() => passResult({ errors: ["Passage interrompu : base indisponible"] })));
    expect(out.processed).toBe(0);
    expect(out.errors.some((e) => e.includes("Passage interrompu"))).toBe(true);
    const row = await state(s);
    expect(row?.lastAuditId).toBeNull();
    expect(row?.lastEventPassAt).toEqual(at(-120));
    expect(await journal()).toHaveLength(0);
  });

  it("erreur de collecteur : remontée, curseurs et lastEventPassAt inchangés, rien au journal ; réessai au cycle suivant", async () => {
    const s = await siteWithAudit();
    const out = await run(T0, fakePass(() => passResult({ errors: ["a.test : collecteur en échec"] })));
    expect(out.processed).toBe(0);
    expect(out.errors).toHaveLength(1);
    expect(await state(s)).toBeNull();
    expect(await journal()).toHaveLength(0);
    // Au cycle suivant, le passage réussit : l'événement n'a pas été perdu.
    const again = await run(at(5), fakePass());
    expect(again.processed).toBe(1);
    expect((await state(s))?.lastAuditId).not.toBeNull();
  });

  it("plafond de nouvelles recommandations : seule erreur tolérée, remontée, les curseurs avancent et le passage compte", async () => {
    const s = await siteWithAudit();
    const out = await run(T0, fakePass(() => passResult({ errors: ["a.test : plafond de 30 nouvelles recommandations atteint, 12 reprise(s) au prochain passage."] })));
    expect(out.processed).toBe(1);
    expect(out.errors).toHaveLength(1);
    expect((await state(s))?.lastAuditId).not.toBeNull();
    expect(await journal("PASS_TRIGGERED")).toHaveLength(1);
  });

  it("plafond ET erreur de collecteur : les curseurs n'avancent pas", async () => {
    const s = await siteWithAudit();
    const out = await run(
      T0,
      fakePass(() => passResult({ errors: ["a.test : plafond de 30 nouvelles recommandations atteint, 2 reprise(s) au prochain passage.", "a.test : source en échec"] })),
    );
    expect(out.processed).toBe(0);
    expect(await state(s)).toBeNull();
  });
});

describe("runEventTriggers : délai minimal entre deux passages", () => {
  it("respecte eventMinIntervalMinutes puis reprend, sans rien enregistrer entre-temps", async () => {
    const s = await mkActiveSite("a.test");
    await mkAudit(s, at(-60));
    const pass = fakePass();
    await run(T0, pass);
    const second = await mkAudit(s, at(1));
    // Nouvel audit 5 minutes après le passage (délai par défaut : 10 minutes) : attendu.
    expect((await run(at(5), pass)).processed).toBe(0);
    expect(pass).toHaveBeenCalledTimes(1);
    expect((await state(s))?.lastAuditId).not.toBe(second.id);
    expect(await journal()).toHaveLength(2);
    // Au bout du délai, le passage a lieu.
    expect((await run(at(10), pass)).processed).toBe(1);
    expect(pass).toHaveBeenCalledTimes(2);
    expect((await state(s))?.lastAuditId).toBe(second.id);
    expect((await state(s))?.lastEventPassAt).toEqual(at(10));
  });

  it("le délai de la politique effective est utilisé", async () => {
    const s = await mkActiveSite("a.test");
    await pol.saveGlobalPolicy({ eventMinIntervalMinutes: 60 }, "USER");
    await mkAudit(s, at(-60));
    const pass = fakePass();
    await run(T0, pass);
    await mkAudit(s, at(1));
    expect((await run(at(30), pass)).processed).toBe(0);
    expect((await run(at(60), pass)).processed).toBe(1);
  });
});

describe("runEventTriggers : sites traités", () => {
  it("site sans dépôt relié : jamais de détection, de curseur ni de passage", async () => {
    const s = await mkSite("sans-depot.test");
    await mkAudit(s, at(-60));
    await mkFlatGsc(s);
    const pass = fakePass();
    expect(await run(T0, pass)).toMatchObject({ processed: 0, errors: [] });
    expect(pass).not.toHaveBeenCalled();
    expect(await db.prisma.autopilotSiteState.count()).toBe(0);
    expect(await journal()).toHaveLength(0);
  });

  it("site coupé (enabled faux) : jamais de passage ni de curseur", async () => {
    const s = await mkActiveSite("coupe.test");
    await pol.saveSiteOverride(s.id, { enabled: false }, "USER");
    await mkAudit(s, at(-60));
    await mkFlatGsc(s);
    const pass = fakePass();
    expect(await run(T0, pass)).toMatchObject({ processed: 0, errors: [] });
    expect(pass).not.toHaveBeenCalled();
    expect(await db.prisma.autopilotSiteState.count()).toBe(0);
    expect(await journal()).toHaveLength(0);
  });

  it("interrupteur général de la politique coupé : jamais de passage ni de curseur", async () => {
    await mkActiveSite("a.test").then((s) => mkAudit(s, at(-60)));
    await pol.saveGlobalPolicy({ enabled: false }, "USER");
    const pass = fakePass();
    expect(await run(T0, pass)).toMatchObject({ processed: 0, errors: [] });
    expect(pass).not.toHaveBeenCalled();
    expect(await db.prisma.autopilotSiteState.count()).toBe(0);
  });

  it("interrupteur général (variable d'environnement) coupé : étape sautée sans rien lire", async () => {
    await mkActiveSite("a.test").then((s) => mkAudit(s, at(-60)));
    const pass = fakePass();
    const listPolicies = vi.fn(async () => []);
    const out = await d.runEventTriggers({ now: T0 }, { isEnabled: () => false, runPass: pass, listPolicies });
    expect(out).toEqual({ processed: 0, notes: [], errors: [], skipped: "KILL_SWITCH" });
    expect(listPolicies).not.toHaveBeenCalled();
    expect(pass).not.toHaveBeenCalled();
    expect(await db.prisma.autopilotSiteState.count()).toBe(0);
  });

  it("site archivé : ignoré", async () => {
    const s = await mkActiveSite("archive.test");
    await db.prisma.site.update({ where: { id: s.id }, data: { archivedAt: T0 } });
    await mkAudit(s, at(-60));
    const pass = fakePass();
    expect((await run(T0, pass)).processed).toBe(0);
    expect(pass).not.toHaveBeenCalled();
  });

  it("l'erreur d'un site n'arrête pas les autres", async () => {
    const a = await mkActiveSite("a.test");
    const b = await mkActiveSite("b.test");
    await mkAudit(a, at(-60));
    await mkAudit(b, at(-60));
    const pass = fakePass((ids) => {
      if (ids[0] === a.id) throw new Error("panne sur A");
      return passResult();
    });
    const out = await run(T0, pass);
    expect(pass).toHaveBeenCalledTimes(2);
    expect(out.processed).toBe(1);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toContain("panne sur A");
    expect(await state(a)).toBeNull();
    expect((await state(b))?.lastAuditId).not.toBeNull();
    const triggered = await journal("PASS_TRIGGERED");
    expect(triggered.map((e) => e.siteId)).toEqual([b.id]);
  });

  it("ne lève jamais : liste de politiques illisible ou journal en panne sont remontés dans errors", async () => {
    const a = await mkActiveSite("a.test");
    await mkAudit(a, at(-60));
    const out = await run(T0, fakePass(), {
      listPolicies: async () => {
        throw new Error("politique illisible");
      },
    });
    expect(out.processed).toBe(0);
    expect(out.errors[0]).toContain("politique illisible");
    const failing = await run(T0, fakePass(), {
      record: async () => {
        throw new Error("journal en panne");
      },
    });
    expect(failing.errors.some((e) => e.includes("journal en panne"))).toBe(true);
  });
});
