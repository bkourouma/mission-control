import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_CHECKS } from "./checks-catalog";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "./checks-logic-dbkit";

/** Lecture des problèmes pour les écrans, contre une VRAIE base SQLite temporaire. */

/** Drapeaux de l'enveloppe : le plafond des liens est simulé ; `recalculating` se lit dans la colonne reevaluateRequestedAt. */
const loadLinksTruncated = vi.hoisted(() => vi.fn<(auditId: string) => Promise<boolean>>(async () => false));
vi.mock("./checks-logic-data", async (importOriginal) => ({ ...(await importOriginal<typeof import("./checks-logic-data")>()), loadLinksTruncated }));

let t: TestDb;
let si: typeof import("./score-issues");

beforeAll(async () => {
  t = await openTestDb("mc-score-issues-");
  si = await import("./score-issues");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  loadLinksTruncated.mockReset().mockResolvedValue(false);
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const u = (n: string) => `https://exemple.com/${n}`;

type Sev = "ERROR" | "WARNING" | "NOTICE";
type Spec = { pages: string[]; issues?: [string, string | null, Sev, Record<string, unknown>?][]; over?: Record<string, unknown> };

/** Crée un audit SUCCESS avec ses pages et ses problèmes ([checkId, url de la page ou null pour le site, niveau, détail]). */
async function makeAudit(siteId: string, daysAgo: number, spec: Spec) {
  const a = await seedAudit(t, siteId, { status: "SUCCESS", startedAt: ago(daysAgo), finishedAt: ago(daysAgo), pagesCrawled: spec.pages.length, healthScore: 80, ...spec.over });
  const ids = await seedPages(t, a.id, spec.pages.map((url) => ({ url, title: "Titre de " + url })));
  const data = (spec.issues ?? []).map(([checkId, url, severity, detail]) => ({
    auditId: a.id,
    checkId,
    pageId: url ? (ids.get(url) as number) : null,
    severity,
    detail: detail ? JSON.stringify(detail) : null,
  }));
  if (data.length) await t.db.prisma.auditIssue.createMany({ data });
  return a;
}

async function expectHttp(p: Promise<unknown>, status: number, message?: RegExp | string) {
  const err = (await p.then(
    () => null,
    (e: unknown) => e,
  )) as { status?: number; message?: string } | null;
  expect(err, "une erreur était attendue").not.toBeNull();
  expect(err?.status).toBe(status);
  if (message) expect(err?.message).toMatch(message);
}

/** Deux audits : un ancien (référence) et un récent. */
async function twoAudits(siteId: string) {
  const prev = await makeAudit(siteId, 5, {
    pages: [u("a"), u("b"), u("c")],
    issues: [
      ["page-http-4xx", u("a"), "ERROR"],
      ["title-too-long", u("a"), "WARNING"],
      ["title-too-long", u("b"), "WARNING"],
    ],
  });
  const last = await makeAudit(siteId, 1, {
    pages: [u("a"), u("b"), u("c")],
    issues: [
      ["page-http-4xx", u("a"), "ERROR"],
      ["page-http-4xx", u("b"), "ERROR"],
      ["title-too-long", u("a"), "WARNING"],
      ["title-too-long", u("b"), "WARNING"],
      ["redirect-chain", u("c"), "WARNING"],
      ["sitemap-missing", null, "WARNING"],
      ["title-too-short", u("a"), "NOTICE"],
    ],
  });
  return { prev, last };
}

describe("getAuditIssues", () => {
  it("ne renvoie rien (sans erreur) pour un site sans audit terminé", async () => {
    const site = await seedSite(t);
    await seedAudit(t, site.id, { status: "RUNNING" });
    const r = await si.getAuditIssues(site.id);
    expect(r.audit).toBeNull();
    expect(r.issues).toEqual([]);
    expect(r.totals).toEqual({ checks: 0, occurrences: 0, error: 0, warning: 0, notice: 0 });
  });

  it("refuse un site inconnu (404)", async () => {
    await expectHttp(si.getAuditIssues("inconnu"), 404);
  });

  it("trie par niveau, puis nombre décroissant, puis identifiant, avec pages distinctes et nouveaux problèmes", async () => {
    const site = await seedSite(t);
    const { last } = await twoAudits(site.id);
    const r = await si.getAuditIssues(site.id);
    expect(r.audit?.id).toBe(last.id);
    expect(r.issues.map((i) => i.checkId)).toEqual(["page-http-4xx", "title-too-long", "redirect-chain", "sitemap-missing", "title-too-short"]);
    const by = Object.fromEntries(r.issues.map((i) => [i.checkId, i]));
    expect(by["page-http-4xx"]).toMatchObject({ severity: "ERROR", scope: "page", report: "exploration", count: 2, pageCount: 2, newCount: 1, isCustom: false, name: null });
    expect(by["title-too-long"]).toMatchObject({ count: 2, pageCount: 2, newCount: 0 });
    expect(by["redirect-chain"]).toMatchObject({ count: 1, pageCount: 1, newCount: 1 });
    expect(by["sitemap-missing"]).toMatchObject({ scope: "site", count: 1, pageCount: 0, newCount: 1 });
    expect(by["title-too-short"]).toMatchObject({ severity: "NOTICE", newCount: 1 });
    expect(r.totals).toEqual({ checks: 5, occurrences: 7, error: 2, warning: 4, notice: 1 });
  });

  it("filtre par rapport et par niveau", async () => {
    const site = await seedSite(t);
    await twoAudits(site.id);
    const contenu = await si.getAuditIssues(site.id, { report: "contenu" });
    expect(contenu.issues.map((i) => i.checkId)).toEqual(["title-too-long", "title-too-short"]);
    const warn = await si.getAuditIssues(site.id, { severity: "WARNING" });
    expect(warn.issues.map((i) => i.checkId)).toEqual(["title-too-long", "redirect-chain", "sitemap-missing"]);
    const both = await si.getAuditIssues(site.id, { report: "exploration", severity: "WARNING" });
    expect(both.issues.map((i) => i.checkId)).toEqual(["redirect-chain", "sitemap-missing"]);
    expect(both.totals).toMatchObject({ checks: 2, occurrences: 2, warning: 2 });
  });

  it("newCount est nul sans audit précédent", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 1, { pages: [u("a")], issues: [["page-http-4xx", u("a"), "ERROR"]] });
    const r = await si.getAuditIssues(site.id);
    expect(r.issues[0]?.newCount).toBeNull();
  });

  it("newCount est nul si l'audit précédent est purgé", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 5, { pages: [u("a")], over: { detailsPurgedAt: new Date() } });
    await makeAudit(site.id, 1, { pages: [u("a")], issues: [["page-http-4xx", u("a"), "ERROR"]] });
    const r = await si.getAuditIssues(site.id);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]?.newCount).toBeNull();
  });

  it("choisit le dernier audit non purgé, ou l'audit demandé", async () => {
    const site = await seedSite(t);
    const old = await makeAudit(site.id, 9, { pages: [u("a")], issues: [["page-http-4xx", u("a"), "ERROR"]] });
    await makeAudit(site.id, 2, { pages: [u("a")], issues: [["page-http-5xx", u("a"), "ERROR"]] });
    await makeAudit(site.id, 1, { pages: [u("a")], over: { detailsPurgedAt: new Date() } });
    expect((await si.getAuditIssues(site.id)).issues[0]?.checkId).toBe("page-http-5xx");
    const asked = await si.getAuditIssues(site.id, { auditId: old.id });
    expect(asked.audit?.id).toBe(old.id);
    expect(asked.issues[0]?.checkId).toBe("page-http-4xx");
    expect(asked.issues[0]?.newCount).toBeNull();
  });

  it("refuse l'audit d'un autre site (404), un audit non terminé ou purgé (409)", async () => {
    const site = await seedSite(t);
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const foreign = await makeAudit(other.id, 1, { pages: [u("a")] });
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    const purged = await makeAudit(site.id, 3, { pages: [u("a")], over: { detailsPurgedAt: new Date() } });
    await expectHttp(si.getAuditIssues(site.id, { auditId: foreign.id }), 404);
    await expectHttp(si.getAuditIssues(site.id, { auditId: "inconnu" }), 404);
    await expectHttp(si.getAuditIssues(site.id, { auditId: running.id }), 409, /pas terminé/);
    await expectHttp(si.getAuditIssues(site.id, { auditId: purged.id }), 409, /plus conservé/);
  });

  it("nomme les contrôles personnalisés et signale ceux qui ont été supprimés", async () => {
    const site = await seedSite(t);
    const custom = await t.db.prisma.siteCustomCheck.create({ data: { siteId: site.id, name: "Pages sans prix", severity: "WARNING", report: "contenu", filter: "{}" } });
    const noReport = await t.db.prisma.siteCustomCheck.create({ data: { siteId: site.id, name: "Sans rapport", severity: "NOTICE", report: null, filter: "{}" } });
    await makeAudit(site.id, 1, {
      pages: [u("a"), u("b")],
      issues: [
        [`custom:${custom.id}`, u("a"), "WARNING"],
        [`custom:${custom.id}`, u("b"), "WARNING"],
        [`custom:${noReport.id}`, u("a"), "NOTICE"],
        ["custom:supprime", u("a"), "NOTICE"],
      ],
    });
    const all = await si.getAuditIssues(site.id);
    const by = Object.fromEntries(all.issues.map((i) => [i.checkId, i]));
    expect(by[`custom:${custom.id}`]).toMatchObject({ isCustom: true, name: "Pages sans prix", label: "Pages sans prix", report: "contenu", count: 2, pageCount: 2, scope: "page" });
    expect(by[`custom:${noReport.id}`]).toMatchObject({ isCustom: true, name: "Sans rapport", report: null });
    expect(by["custom:supprime"]).toMatchObject({ isCustom: true, name: "Contrôle supprimé" });
    // Un contrôle personnalisé sans rapport n'apparaît dans aucun filtre par rapport.
    const contenu = await si.getAuditIssues(site.id, { report: "contenu" });
    expect(contenu.issues.map((i) => i.checkId)).toEqual([`custom:${custom.id}`]);
    const exploration = await si.getAuditIssues(site.id, { report: "exploration" });
    expect(exploration.issues).toEqual([]);
  });
});

describe("getTopIssues", () => {
  it("renvoie les 10 premiers par niveau puis nombre de pages, et borne la limite", async () => {
    const site = await seedSite(t);
    const checks = AUDIT_CHECKS.filter((c) => c.scope === "page" && !c.informational).slice(0, 14);
    const pages = Array.from({ length: 14 }, (_, i) => u(`p${i}`));
    const issues: Spec["issues"] = [];
    checks.forEach((c, i) => {
      // le contrôle i touche (i % 5) + 1 pages ; niveau fixe selon l'indice
      const sev: Sev = i < 3 ? "ERROR" : i < 8 ? "WARNING" : "NOTICE";
      for (let k = 0; k <= i % 5; k += 1) issues.push([c.id, pages[k] as string, sev]);
    });
    await makeAudit(site.id, 1, { pages, issues });
    const top = await si.getTopIssues(site.id);
    expect(top.issues).toHaveLength(10);
    const rank = { ERROR: 0, WARNING: 1, NOTICE: 2 } as const;
    for (let i = 1; i < top.issues.length; i += 1) {
      const a = top.issues[i - 1];
      const b = top.issues[i];
      if (!a || !b) throw new Error("liste trop courte");
      expect(rank[a.severity]).toBeLessThanOrEqual(rank[b.severity]);
      if (a.severity === b.severity) expect(a.pageCount).toBeGreaterThanOrEqual(b.pageCount);
    }
    expect((await si.getTopIssues(site.id, { limit: 3 })).issues).toHaveLength(3);
    expect((await si.getTopIssues(site.id, { limit: 0 })).issues).toHaveLength(1);
    expect((await si.getTopIssues(site.id, { limit: 500 })).issues).toHaveLength(14);
  });

  it("renvoie une réponse vide sans audit", async () => {
    const site = await seedSite(t);
    expect(await si.getTopIssues(site.id)).toMatchObject({ audit: null, issues: [] });
  });
});

describe("listIssuePages", () => {
  it("pagine les pages d'un problème, triées par adresse, avec code, titre et détail", async () => {
    const site = await seedSite(t);
    const names = ["e", "d", "c", "b", "a"].map(u);
    await makeAudit(site.id, 1, { pages: names, issues: names.map((n, i) => ["title-too-long", n, "WARNING", { length: 70 + i }] as [string, string, Sev, Record<string, unknown>]) });
    const p1 = await si.listIssuePages(site.id, { checkId: "title-too-long", page: 1, pageSize: 2 });
    expect(p1).toMatchObject({ total: 5, page: 1, pageSize: 2, siteLevel: false });
    expect(p1.rows.map((r) => r.url)).toEqual([u("a"), u("b")]);
    expect(p1.rows[0]).toMatchObject({ statusCode: 200, title: "Titre de " + u("a"), severity: "WARNING", detail: { length: 74 } });
    const p3 = await si.listIssuePages(site.id, { checkId: "title-too-long", page: 3, pageSize: 2 });
    expect(p3.rows.map((r) => r.url)).toEqual([u("e")]);
    const beyond = await si.listIssuePages(site.id, { checkId: "title-too-long", page: 9, pageSize: 2 });
    expect(beyond).toMatchObject({ total: 5, rows: [] });
    expect((await si.listIssuePages(site.id, { checkId: "title-too-long", pageSize: 9999 })).pageSize).toBe(200);
    expect((await si.listIssuePages(site.id, { checkId: "title-too-long" })).pageSize).toBe(50);
  });

  it("renvoie une seule ligne sans page pour un problème de site", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 1, { pages: [u("a")], issues: [["sitemap-missing", null, "WARNING", { note: "absent" }]] });
    const r = await si.listIssuePages(site.id, { checkId: "sitemap-missing" });
    expect(r.siteLevel).toBe(true);
    expect(r.total).toBe(1);
    expect(r.rows).toEqual([{ issueId: expect.any(Number), pageId: null, url: null, statusCode: null, title: null, severity: "WARNING", detail: { note: "absent" }, impressions: null, clicks: null }]);
    const none = await si.listIssuePages(site.id, { checkId: "robots-missing" });
    expect(none).toMatchObject({ total: 0, rows: [], siteLevel: true });
  });

  it("accepte un contrôle personnalisé, refuse un contrôle inconnu (404) et tolère l'absence d'audit", async () => {
    const site = await seedSite(t);
    await expectHttp(si.listIssuePages(site.id, { checkId: "n-importe-quoi" }), 404);
    expect(await si.listIssuePages(site.id, { checkId: "custom:x" })).toMatchObject({ total: 0, rows: [], siteLevel: false });
    await makeAudit(site.id, 1, { pages: [u("a")], issues: [["custom:x", u("a"), "NOTICE"]] });
    const r = await si.listIssuePages(site.id, { checkId: "custom:x" });
    expect(r.total).toBe(1);
    expect(r.rows[0]).toMatchObject({ url: u("a"), severity: "NOTICE", detail: null });
  });
});

describe("getIssueCountsByReport", () => {
  it("compte les occurrences par rapport et par niveau, contrôles personnalisés compris", async () => {
    const site = await seedSite(t);
    const custom = await t.db.prisma.siteCustomCheck.create({ data: { siteId: site.id, name: "Perso", severity: "ERROR", report: "contenu", filter: "{}" } });
    await twoAudits(site.id);
    const last = await t.db.prisma.siteAudit.findFirstOrThrow({ where: { siteId: site.id }, orderBy: { startedAt: "desc" } });
    const page = await t.db.prisma.auditPage.findFirstOrThrow({ where: { auditId: last.id, url: u("c") } });
    await t.db.prisma.auditIssue.create({ data: { auditId: last.id, checkId: `custom:${custom.id}`, pageId: page.id, severity: "ERROR" } });
    // Une ligne portant un contrôle informatif est écartée des compteurs.
    await t.db.prisma.auditIssue.create({ data: { auditId: last.id, checkId: "response-fast", pageId: page.id, severity: "NOTICE" } });

    const r = await si.getIssueCountsByReport(site.id);
    expect(r.reports.map((x) => x.report)).toEqual(["exploration", "robots", "https", "international", "performance", "maillage", "contenu", "balisage"]);
    const by = Object.fromEntries(r.reports.map((x) => [x.report, x]));
    expect(by["exploration"]).toMatchObject({ error: 2, warning: 2, notice: 0, total: 4, checks: 3 });
    expect(by["contenu"]).toMatchObject({ error: 1, warning: 2, notice: 1, total: 4, checks: 3 });
    expect(by["performance"]).toMatchObject({ total: 0, checks: 0 });
  });

  it("renvoie huit rapports à zéro sans audit", async () => {
    const site = await seedSite(t);
    const r = await si.getIssueCountsByReport(site.id);
    expect(r.audit).toBeNull();
    expect(r.reports).toHaveLength(8);
    expect(r.reports.every((x) => x.total === 0)).toBe(true);
  });
});

describe("répartitions informatives", () => {
  it("ré-exporte les deux chargeurs existants", () => {
    expect(typeof si.loadResponseTimeDistribution).toBe("function");
    expect(typeof si.loadSchemaTypeDistribution).toBe("function");
  });
});

describe("drapeaux recalculating et linksTruncated", () => {
  it("sont faux sans audit, pour les trois lectures", async () => {
    const site = await seedSite(t);
    const flags = { recalculating: false, linksTruncated: false };
    expect(await si.getAuditIssues(site.id)).toMatchObject(flags);
    expect(await si.getTopIssues(site.id)).toMatchObject(flags);
    expect(await si.getIssueCountsByReport(site.id)).toMatchObject(flags);
    expect(loadLinksTruncated).not.toHaveBeenCalled();
  });

  it("reprennent la demande de réévaluation (colonne non nulle) et le plafond des liens de l'audit lu, calculés une fois par appel", async () => {
    const site = await seedSite(t);
    const { last } = await twoAudits(site.id);
    await t.db.prisma.siteAudit.update({ where: { id: last.id }, data: { reevaluateRequestedAt: new Date() } });
    loadLinksTruncated.mockResolvedValue(true);
    for (const read of [() => si.getAuditIssues(site.id), () => si.getTopIssues(site.id), () => si.getIssueCountsByReport(site.id)]) {
      loadLinksTruncated.mockClear();
      const r = await read();
      expect(r).toMatchObject({ recalculating: true, linksTruncated: true });
      expect(loadLinksTruncated).toHaveBeenCalledTimes(1);
      expect(loadLinksTruncated).toHaveBeenCalledWith(last.id);
    }
  });

  it("recalculating suit l'audit LU : la demande posée sur un autre audit n'y change rien, et redevient faux une fois la colonne remise à nul", async () => {
    const site = await seedSite(t);
    const { prev: first, last } = await twoAudits(site.id);
    await t.db.prisma.siteAudit.update({ where: { id: first.id }, data: { reevaluateRequestedAt: new Date() } });
    expect(await si.getAuditIssues(site.id)).toMatchObject({ recalculating: false });
    expect(await si.getAuditIssues(site.id, { auditId: first.id })).toMatchObject({ recalculating: true });
    await t.db.prisma.siteAudit.update({ where: { id: last.id }, data: { reevaluateRequestedAt: new Date() } });
    expect(await si.getTopIssues(site.id)).toMatchObject({ recalculating: true });
    await t.db.prisma.siteAudit.update({ where: { id: last.id }, data: { reevaluateRequestedAt: null } });
    expect(await si.getIssueCountsByReport(site.id)).toMatchObject({ recalculating: false });
  });

  it("sont faux quand l'audit lu n'est ni recalculé ni plafonné", async () => {
    const site = await seedSite(t);
    await twoAudits(site.id);
    expect(await si.getAuditIssues(site.id)).toMatchObject({ recalculating: false, linksTruncated: false });
  });
});

describe("impact Search Console", () => {
  const gsc = (siteId: string, page: string, impressions: number, clicks: number, date = "2026-06-30") => ({ siteId, date, page, impressions, clicks, positionSum: 0 });

  /** Audit SUCCESS : pages (avec surcharges) et problèmes [checkId, url, niveau]. */
  async function setup(siteId: string, pages: { url: string; finalUrl?: string }[], issues: [string, string | null, Sev][]) {
    // Audit daté du 1er juillet 2026 : les lignes Search Console de ces tests (jusqu'au 30 juin) ne sont pas périmées.
    const when = new Date("2026-07-01T12:00:00Z");
    const a = await seedAudit(t, siteId, { status: "SUCCESS", startedAt: when, finishedAt: when, pagesCrawled: pages.length, healthScore: 80 });
    const ids = await seedPages(t, a.id, pages as never);
    const created: Record<string, number[]> = {};
    for (const [checkId, url, severity] of issues) {
      const row = await t.db.prisma.auditIssue.create({ data: { auditId: a.id, checkId, pageId: url ? (ids.get(url) as number) : null, severity } });
      (created[`${checkId}|${url}`] ??= []).push(row.id);
    }
    return { a, ids, created };
  }

  it("somme sur les pages DISTINCTES, page inconnue = 0, contrôle de site = null, fenêtre exposée", async () => {
    const site = await seedSite(t);
    await setup(
      site.id,
      [{ url: u("a") }, { url: u("b") }, { url: u("c") }],
      [
        ["title-too-long", u("a"), "WARNING"],
        ["title-too-long", u("a"), "WARNING"], // même page, deux occurrences : comptée une fois
        ["title-too-long", u("b"), "WARNING"],
        ["title-too-short", u("c"), "NOTICE"], // page absente de Search Console
        ["sitemap-missing", null, "WARNING"],
      ],
    );
    await t.db.prisma.gscPageDay.createMany({ data: [gsc(site.id, u("a"), 100, 10), gsc(site.id, "http://www.exemple.com/a/", 50, 5), gsc(site.id, u("b"), 30, 3)] });
    const r = await si.getAuditIssues(site.id);
    expect(r.impact).toEqual({ hasGscData: true, windowStart: "2026-06-03", windowEnd: "2026-06-30", staleLastDay: null });
    const by = Object.fromEntries(r.issues.map((i) => [i.checkId, i]));
    expect(by["title-too-long"]).toMatchObject({ count: 3, pageCount: 2, impressions: 180, clicks: 18 });
    expect(by["title-too-short"]).toMatchObject({ impressions: 0, clicks: 0 });
    expect(by["sitemap-missing"]).toMatchObject({ scope: "site", impressions: null, clicks: null });
  });

  it("rapproche aussi par l'URL finale (page redirigée)", async () => {
    const site = await seedSite(t);
    await setup(site.id, [{ url: u("ancienne"), finalUrl: u("nouvelle") }], [["title-too-long", u("ancienne"), "WARNING"]]);
    await t.db.prisma.gscPageDay.create({ data: gsc(site.id, u("nouvelle"), 40, 4) });
    const r = await si.getAuditIssues(site.id);
    expect(r.issues[0]).toMatchObject({ impressions: 40, clicks: 4 });
  });

  it("sampleIssueId : occurrence de la page la plus visible ; plus petite id sans données ; occurrence unique pour un contrôle de site", async () => {
    const site = await seedSite(t);
    const { created } = await setup(
      site.id,
      [{ url: u("a") }, { url: u("b") }, { url: u("c") }],
      [
        ["title-too-long", u("a"), "WARNING"],
        ["title-too-long", u("b"), "WARNING"],
        ["title-too-long", u("c"), "WARNING"],
        ["sitemap-missing", null, "WARNING"],
      ],
    );
    const sans = await si.getAuditIssues(site.id);
    const bySans = Object.fromEntries(sans.issues.map((i) => [i.checkId, i]));
    expect(bySans["title-too-long"].sampleIssueId).toBe(created[`title-too-long|${u("a")}`][0]);
    expect(bySans["sitemap-missing"].sampleIssueId).toBe(created["sitemap-missing|null"][0]);
    await t.db.prisma.gscPageDay.createMany({ data: [gsc(site.id, u("a"), 10, 1), gsc(site.id, u("b"), 900, 9)] });
    const avec = await si.getAuditIssues(site.id);
    const byAvec = Object.fromEntries(avec.issues.map((i) => [i.checkId, i]));
    expect(byAvec["title-too-long"].sampleIssueId).toBe(created[`title-too-long|${u("b")}`][0]);
    expect(byAvec["sitemap-missing"].sampleIssueId).toBe(created["sitemap-missing|null"][0]);
  });

  it("tri par impact : impressions, puis clics, puis niveau et nombre ; nul en dernier ; tri explicite par gravité", async () => {
    const site = await seedSite(t);
    await setup(
      site.id,
      [{ url: u("a") }, { url: u("b") }, { url: u("c") }],
      [
        ["title-too-long", u("a"), "WARNING"],
        ["title-too-short", u("b"), "NOTICE"],
        ["h1-missing", u("c"), "ERROR"],
        ["sitemap-missing", null, "WARNING"],
      ],
    );
    await t.db.prisma.gscPageDay.createMany({ data: [gsc(site.id, u("a"), 100, 1), gsc(site.id, u("b"), 100, 5), gsc(site.id, u("c"), 7, 7)] });
    const r = await si.getAuditIssues(site.id);
    expect(r.sort).toBe("impact");
    expect(r.issues.map((i) => i.checkId)).toEqual(["title-too-short", "title-too-long", "h1-missing", "sitemap-missing"]);
    const grav = await si.getAuditIssues(site.id, { sort: "severity" });
    expect(grav.sort).toBe("severity");
    expect(grav.issues.map((i) => i.checkId)[0]).toBe("h1-missing");
    // Même impact : le niveau départage.
    await t.db.prisma.gscPageDay.deleteMany();
    await t.db.prisma.gscPageDay.createMany({ data: [gsc(site.id, u("a"), 5, 0), gsc(site.id, u("b"), 5, 0), gsc(site.id, u("c"), 5, 0)] });
    expect((await si.getAuditIssues(site.id)).issues.map((i) => i.checkId)).toEqual(["h1-missing", "title-too-long", "title-too-short", "sitemap-missing"]);
  });

  it("sans données : tri par gravité, impacts nuls, sampleIssueId renseigné ; getTopIssues garde son ordre et porte les champs", async () => {
    const site = await seedSite(t);
    await twoAudits(site.id);
    const r = await si.getAuditIssues(site.id, { sort: "impact" });
    expect(r.sort).toBe("severity");
    expect(r.impact).toEqual({ hasGscData: false, windowStart: null, windowEnd: null, staleLastDay: null });
    expect(r.issues.every((i) => i.impressions === null && i.clicks === null && typeof i.sampleIssueId === "number")).toBe(true);
    const top = await si.getTopIssues(site.id);
    expect(top.sort).toBe("severity");
    expect(top.issues[0]).toMatchObject({ checkId: "page-http-4xx", impressions: null });
  });

  it("au-delà d'un paquet de 500 pages : somme exacte", async () => {
    const site = await seedSite(t);
    const n = 1100;
    const a = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: new Date("2026-07-01T12:00:00Z"), finishedAt: new Date("2026-07-01T12:00:00Z"), pagesCrawled: n });
    const pages = Array.from({ length: n }, (_, i) => ({ url: u(`p${i}`) }));
    const ids = await seedPages(t, a.id, pages as never);
    const issues = pages.map((p) => ({ auditId: a.id, checkId: "title-too-long", pageId: ids.get(p.url) as number, severity: "WARNING" }));
    for (let i = 0; i < issues.length; i += 500) await t.db.prisma.auditIssue.createMany({ data: issues.slice(i, i + 500) });
    for (let i = 0; i < n; i += 500) await t.db.prisma.gscPageDay.createMany({ data: pages.slice(i, i + 500).map((p) => gsc(site.id, p.url, 2, 1)) });
    const r = await si.getAuditIssues(site.id);
    expect(r.issues[0]).toMatchObject({ count: n, pageCount: n, impressions: 2 * n, clicks: n });
  }, 60_000);

  it("données périmées (dernier jour à plus de 10 jours de la fin de l'audit) : aucun impact, tri par gravité, staleLastDay, plus petite id", async () => {
    const site = await seedSite(t);
    const { created } = await setup(
      site.id,
      [{ url: u("a") }, { url: u("b") }],
      [
        ["title-too-long", u("a"), "WARNING"],
        ["title-too-long", u("b"), "WARNING"],
        ["h1-missing", u("b"), "ERROR"],
        ["sitemap-missing", null, "WARNING"],
      ],
    );
    // Fin de l'audit : 1er juillet 12 h ; dernier jour Search Console : 20 juin (11 jours) -> périmé.
    await t.db.prisma.gscPageDay.createMany({ data: [gsc(site.id, u("a"), 10, 1, "2026-06-20"), gsc(site.id, u("b"), 900, 9, "2026-06-20")] });
    const r = await si.getAuditIssues(site.id, { sort: "impact" });
    expect(r.sort).toBe("severity");
    expect(r.impact).toEqual({ hasGscData: false, windowStart: null, windowEnd: null, staleLastDay: "2026-06-20" });
    expect(r.issues.every((i) => i.impressions === null && i.clicks === null)).toBe(true);
    expect(r.issues[0].checkId).toBe("h1-missing");
    const by = Object.fromEntries(r.issues.map((i) => [i.checkId, i]));
    expect(by["title-too-long"].sampleIssueId).toBe(created[`title-too-long|${u("a")}`][0]); // plus petite id, pas la page la plus visible
    expect((await si.getTopIssues(site.id)).impact.staleLastDay).toBe("2026-06-20");
    const pages = await si.listIssuePages(site.id, { checkId: "title-too-long" });
    expect(pages).toMatchObject({ hasGscData: false, gscStaleLastDay: "2026-06-20" });
    expect(pages.rows.every((x) => x.impressions === null && x.clicks === null)).toBe(true);
    // Pile 10 jours (21 juin) : pas périmé.
    await t.db.prisma.gscPageDay.deleteMany();
    await t.db.prisma.gscPageDay.create({ data: gsc(site.id, u("b"), 900, 9, "2026-06-21") });
    const frais = await si.getAuditIssues(site.id);
    expect(frais.impact).toMatchObject({ hasGscData: true, staleLastDay: null });
    expect((await si.listIssuePages(site.id, { checkId: "title-too-long" })).gscStaleLastDay).toBeNull();
  });

  it("métriques fournies par l'appelant : l'agrégat Search Console n'est pas relancé", async () => {
    const site = await seedSite(t);
    await setup(site.id, [{ url: u("a") }, { url: u("b") }], [["title-too-long", u("a"), "WARNING"], ["title-too-long", u("b"), "WARNING"]]);
    await t.db.prisma.gscPageDay.create({ data: gsc(site.id, u("a"), 12, 3) });
    const { loadGscMetricsForAudit } = await import("./gsc-impact");
    const audit = await t.db.prisma.siteAudit.findFirstOrThrow({ where: { siteId: site.id } });
    const gscMetrics = await loadGscMetricsForAudit(site.id, audit.id);
    const spy = vi.spyOn(t.db.prisma, "$queryRaw");
    try {
      const calls = () => spy.mock.calls.filter((c) => JSON.stringify(c[0]).includes("GscPageDay")).length;
      const r1 = await si.listIssuePages(site.id, { checkId: "title-too-long", page: 1, pageSize: 1, gscMetrics });
      const r2 = await si.listIssuePages(site.id, { checkId: "title-too-long", page: 2, pageSize: 1, gscMetrics });
      expect([r1.rows[0].impressions, r2.rows[0].impressions]).toEqual([12, null]);
      expect(calls()).toBe(0);
      await si.listIssuePages(site.id, { checkId: "title-too-long" }); // sans paramètre : une lecture
      expect(calls()).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("listIssuePages : impressions de chaque page, nulles si la page est inconnue ou sans données", async () => {
    const site = await seedSite(t);
    await setup(site.id, [{ url: u("a") }, { url: u("b") }], [["title-too-long", u("a"), "WARNING"], ["title-too-long", u("b"), "WARNING"]]);
    const sans = await si.listIssuePages(site.id, { checkId: "title-too-long" });
    expect(sans.hasGscData).toBe(false);
    expect(sans.rows.map((r) => [r.impressions, r.clicks])).toEqual([[null, null], [null, null]]);
    await t.db.prisma.gscPageDay.create({ data: gsc(site.id, u("a"), 12, 3) });
    const avec = await si.listIssuePages(site.id, { checkId: "title-too-long" });
    expect(avec.hasGscData).toBe(true);
    expect(avec.rows.map((r) => [r.url, r.impressions, r.clicks])).toEqual([[u("a"), 12, 3], [u("b"), null, null]]);
    expect(avec.rows.every((r) => typeof r.issueId === "number")).toBe(true);
  });
});
