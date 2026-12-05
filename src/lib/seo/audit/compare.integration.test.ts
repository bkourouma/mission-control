import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "./checks-logic-dbkit";

/** Historique, évolution du score et comparaison d'audits contre une VRAIE base SQLite temporaire. */

let t: TestDb;
let cmp: typeof import("./compare");

beforeAll(async () => {
  t = await openTestDb("mc-compare-");
  cmp = await import("./compare");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

type Spec = { pages: string[]; issues?: [string, string | null][]; over?: Record<string, unknown> };

/** Crée un audit SUCCESS avec ses pages et ses problèmes ([checkId, url de la page ou null pour le site]). */
async function makeAudit(siteId: string, daysAgo: number, spec: Spec) {
  const a = await seedAudit(t, siteId, { status: "SUCCESS", startedAt: ago(daysAgo), finishedAt: ago(daysAgo), pagesCrawled: spec.pages.length, healthScore: 80, ...spec.over });
  const ids = await seedPages(t, a.id, spec.pages.map((url) => ({ url })));
  const data = (spec.issues ?? []).map(([checkId, url]) => ({ auditId: a.id, checkId, pageId: url ? (ids.get(url) as number) : null, severity: checkId.startsWith("e-") ? "ERROR" : "WARNING" }));
  if (data.length) await t.db.prisma.auditIssue.createMany({ data });
  return a;
}

const u = (n: string) => `https://exemple.com/${n}`;

async function expectHttp(p: Promise<unknown>, status: number, message?: RegExp | string) {
  const err = (await p.then(
    () => null,
    (e: unknown) => e,
  )) as { status?: number; message?: string } | null;
  expect(err, "une erreur était attendue").not.toBeNull();
  expect(err?.status).toBe(status);
  if (message) expect(err?.message).toMatch(message);
}

describe("listAuditHistory", () => {
  it("renvoie les derniers audits terminés, du plus récent au plus ancien, purgés compris", async () => {
    const site = await seedSite(t);
    const old = await makeAudit(site.id, 30, { pages: [u("a")], over: { detailsPurgedAt: new Date(), healthScore: 50, errorCount: 3 } });
    const mid = await makeAudit(site.id, 10, { pages: [u("a"), u("b")] });
    await seedAudit(t, site.id, { status: "FAILED", startedAt: ago(5) });
    await seedAudit(t, site.id, { status: "RUNNING", startedAt: ago(1) });
    const last = await makeAudit(site.id, 2, { pages: [u("a")], over: { trigger: "SCHEDULED" } });
    const h = await cmp.listAuditHistory(site.id);
    expect(h.map((x) => x.id)).toEqual([last.id, mid.id, old.id]);
    expect(h[0]).toMatchObject({ trigger: "SCHEDULED", pagesCrawled: 1, healthScore: 80, detailsPurged: false });
    expect(h[2]).toMatchObject({ detailsPurged: true, healthScore: 50, errorCount: 3 });
    expect((await cmp.listAuditHistory(site.id, 2)).map((x) => x.id)).toEqual([last.id, mid.id]);
  });

  it("refuse un site inconnu (404)", async () => {
    await expectHttp(cmp.listAuditHistory("inconnu"), 404, /Site introuvable/);
  });
});

describe("scoreEvolution", () => {
  it("renvoie les points du plus ancien au plus récent, sur la fenêtre de jours et la limite", async () => {
    const site = await seedSite(t);
    const a1 = await makeAudit(site.id, 200, { pages: [u("a")], over: { healthScore: 10 } });
    const a2 = await makeAudit(site.id, 60, { pages: [u("a")], over: { healthScore: 60 } });
    const a3 = await makeAudit(site.id, 30, { pages: [u("a")], over: { healthScore: null } });
    const a4 = await makeAudit(site.id, 20, { pages: [u("a")], over: { healthScore: 70, errorCount: 2, warningCount: 4, noticeCount: 6 } });
    const a5 = await makeAudit(site.id, 1, { pages: [u("a")], over: { healthScore: 90 } });
    const def = await cmp.scoreEvolution(site.id);
    expect(def.map((p) => p.auditId)).toEqual([a2.id, a4.id, a5.id]);
    expect(def[1]).toMatchObject({ healthScore: 70, errorCount: 2, warningCount: 4, noticeCount: 6 });
    expect(new Date(def[1].date).getTime()).toBeLessThan(new Date(def[2].date).getTime());
    expect((await cmp.scoreEvolution(site.id, { days: 365 })).map((p) => p.auditId)).toEqual([a1.id, a2.id, a4.id, a5.id]);
    expect((await cmp.scoreEvolution(site.id, { days: 365, limit: 2 })).map((p) => p.auditId)).toEqual([a4.id, a5.id]);
    expect((await cmp.scoreEvolution(site.id, { days: 10 })).map((p) => p.auditId)).toEqual([a5.id]);
    expect(a3.id).toBeTruthy();
  });
});

describe("compareAudits", () => {
  async function scenario() {
    const site = await seedSite(t);
    const from = await makeAudit(site.id, 10, {
      pages: [u("a"), u("b"), u("gone")],
      issues: [["w-title", u("a")], ["w-title", u("b")], ["w-title", u("gone")], ["e-4xx", u("b")], ["w-robots", null]],
      over: { healthScore: 60, errorCount: 1, warningCount: 4, noticeCount: 0 },
    });
    const to = await makeAudit(site.id, 2, {
      pages: [u("a"), u("b"), u("new1"), u("new2")],
      issues: [["w-title", u("a")], ["w-title", u("new1")], ["w-title", u("new2")], ["w-robots", null], ["w-cert", null]],
      over: { healthScore: 75.5, errorCount: 0, warningCount: 5, noticeCount: 2 },
    });
    return { site, from, to };
  }

  it("compare par défaut le dernier audit au précédent : nouveaux, corrigés, inchangés, pages, deltas", async () => {
    const { site, from, to } = await scenario();
    const r = await cmp.compareAudits(site.id);
    expect([r.to.id, r.from.id]).toEqual([to.id, from.id]);
    expect(r.score).toEqual({ from: 60, to: 75.5, delta: 15.5 });
    expect(r.counts.error).toEqual({ from: 1, to: 0, delta: -1 });
    expect(r.counts.warning).toEqual({ from: 4, to: 5, delta: 1 });
    expect(r.counts.notice).toEqual({ from: 0, to: 2, delta: 2 });
    expect(r.pages).toEqual({ added: 2, removed: 1 });
    // w-title : a inchangé ; new1, new2 nouveaux ; b et gone corrigés (gone : page disparue)
    expect(r.checks.find((c) => c.checkId === "w-title")).toEqual({ checkId: "w-title", severity: "WARNING", newCount: 2, fixedCount: 2, unchangedCount: 1 });
    expect(r.checks.find((c) => c.checkId === "e-4xx")).toEqual({ checkId: "e-4xx", severity: "ERROR", newCount: 0, fixedCount: 1, unchangedCount: 0 });
    // problèmes de site : (contrôle, site)
    expect(r.checks.find((c) => c.checkId === "w-robots")).toMatchObject({ newCount: 0, fixedCount: 0, unchangedCount: 1 });
    expect(r.checks.find((c) => c.checkId === "w-cert")).toMatchObject({ newCount: 1, fixedCount: 0, unchangedCount: 0 });
    // tri : nouveaux décroissant puis corrigés
    expect(r.checks.map((c) => c.checkId)).toEqual(["w-title", "w-cert", "e-4xx", "w-robots"]);
  });

  it("accepte des identifiants explicites (dans les deux sens)", async () => {
    const { site, from, to } = await scenario();
    const r = await cmp.compareAudits(site.id, { toAuditId: from.id, fromAuditId: to.id });
    expect([r.to.id, r.from.id]).toEqual([from.id, to.id]);
    expect(r.pages).toEqual({ added: 1, removed: 2 });
    expect(r.score.delta).toBe(-15.5);
    expect(r.checks.find((c) => c.checkId === "w-title")).toMatchObject({ newCount: 2, fixedCount: 2, unchangedCount: 1 });
    const only = await cmp.compareAudits(site.id, { fromAuditId: from.id });
    expect(only.to.id).toBe(to.id);
  });

  it("donne un delta nul quand un score manque", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 5, { pages: [u("a")], over: { healthScore: null } });
    await makeAudit(site.id, 1, { pages: [u("a")], over: { healthScore: 80 } });
    expect((await cmp.compareAudits(site.id)).score).toEqual({ from: null, to: 80, delta: null });
  });

  it("refuse un audit purgé (409) mais le garde dans l'historique", async () => {
    const site = await seedSite(t);
    const old = await makeAudit(site.id, 10, { pages: [u("a")], over: { detailsPurgedAt: new Date() } });
    await makeAudit(site.id, 1, { pages: [u("a")] });
    const date = old.startedAt as Date;
    const jj = `${String(date.getUTCDate()).padStart(2, "0")}/${String(date.getUTCMonth() + 1).padStart(2, "0")}/${date.getUTCFullYear()}`;
    await expectHttp(cmp.compareAudits(site.id), 409, `Le détail de l'audit du ${jj} n'est plus conservé`);
    await expectHttp(cmp.listComparedPages(site.id, { kind: "added" }), 409);
    expect((await cmp.listAuditHistory(site.id)).some((h) => h.id === old.id && h.detailsPurged)).toBe(true);
  });

  it("refuse : aucun audit précédent, audits identiques, audit non terminé, audit d'un autre site, site inconnu", async () => {
    const site = await seedSite(t);
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    await expectHttp(cmp.compareAudits(site.id), 404);
    const only = await makeAudit(site.id, 3, { pages: [u("a")] });
    await expectHttp(cmp.compareAudits(site.id), 404, "Aucun audit précédent à comparer.");
    await expectHttp(cmp.compareAudits(site.id, { toAuditId: only.id, fromAuditId: only.id }), 400);
    const running = await seedAudit(t, site.id, { status: "RUNNING", startedAt: ago(1) });
    await expectHttp(cmp.compareAudits(site.id, { toAuditId: running.id, fromAuditId: only.id }), 409);
    const foreign = await makeAudit(other.id, 3, { pages: [u("a")] });
    await expectHttp(cmp.compareAudits(site.id, { toAuditId: only.id, fromAuditId: foreign.id }), 404, /Audit introuvable/);
    await expectHttp(cmp.compareAudits(site.id, { toAuditId: "nope" }), 404);
    await expectHttp(cmp.compareAudits("inconnu"), 404, /Site introuvable/);
  });
});

describe("pagination des pages comparées", () => {
  it("liste les pages ajoutées et disparues, paginées, avec le total", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 10, { pages: [u("a"), u("gone1"), u("gone2")] });
    await makeAudit(site.id, 1, { pages: [u("a"), u("n1"), u("n2"), u("n3")] });
    const added = await cmp.listComparedPages(site.id, { kind: "added", pageSize: 2 });
    expect(added).toEqual({ total: 3, page: 1, pageSize: 2, urls: [u("n1"), u("n2")] });
    expect((await cmp.listComparedPages(site.id, { kind: "added", pageSize: 2, page: 2 })).urls).toEqual([u("n3")]);
    expect((await cmp.listComparedPages(site.id, { kind: "removed" })).urls).toEqual([u("gone1"), u("gone2")]);
    expect((await cmp.listComparedPages(site.id, { kind: "removed", pageSize: 5000 })).pageSize).toBe(200);
    expect((await cmp.listComparedPages(site.id, { kind: "removed", pageSize: 0 })).pageSize).toBe(1);
  });

  it("liste les pages d'un contrôle, nouvelles ou corrigées, paginées", async () => {
    const site = await seedSite(t);
    await makeAudit(site.id, 10, { pages: [u("a"), u("b"), u("gone")], issues: [["w-title", u("a")], ["w-title", u("b")], ["w-title", u("gone")], ["w-robots", null]] });
    await makeAudit(site.id, 1, { pages: [u("a"), u("b"), u("n1"), u("n2")], issues: [["w-title", u("a")], ["w-title", u("n2")], ["w-title", u("n1")], ["w-robots", null]] });
    const fresh = await cmp.listComparedIssuePages(site.id, { checkId: "w-title", kind: "new", pageSize: 1 });
    expect(fresh).toEqual({ total: 2, page: 1, pageSize: 1, urls: [u("n1")] });
    expect((await cmp.listComparedIssuePages(site.id, { checkId: "w-title", kind: "new", pageSize: 1, page: 2 })).urls).toEqual([u("n2")]);
    expect((await cmp.listComparedIssuePages(site.id, { checkId: "w-title", kind: "fixed" })).urls).toEqual([u("b"), u("gone")]);
    expect(await cmp.listComparedIssuePages(site.id, { checkId: "w-robots", kind: "new" })).toMatchObject({ total: 0, urls: [] });
    await expectHttp(cmp.listComparedIssuePages("inconnu", { checkId: "x", kind: "new" }), 404);
  });
});

describe("newIssueCounts", () => {
  const specs = async (siteId: string) => {
    const from = await makeAudit(siteId, 5, {
      pages: [u("a"), u("b"), u("c")],
      issues: [["title-missing", u("a")], ["title-missing", u("b")], ["h1-missing", u("a")], ["sitemap-missing", null], ["robots-missing", null]],
    });
    const to = await makeAudit(siteId, 1, {
      pages: [u("a"), u("b"), u("d")],
      issues: [["title-missing", u("a")], ["title-missing", u("d")], ["h1-missing", u("b")], ["h1-missing", u("d")], ["sitemap-missing", null], ["canonical-missing", null], ["e-x", u("a")]],
    });
    return { from, to };
  };

  it("est identique à checks[].newCount de compareAudits (problèmes de page et de site)", async () => {
    const site = await seedSite(t);
    const { from, to } = await specs(site.id);
    const cmpRes = await cmp.compareAudits(site.id, { toAuditId: to.id, fromAuditId: from.id });
    const counts = await cmp.newIssueCounts(to.id, from.id);
    for (const c of cmpRes.checks) expect(counts.get(c.checkId) ?? 0, c.checkId).toBe(c.newCount);
    for (const [id, n] of counts) {
      expect(n).toBeGreaterThan(0);
      expect(cmpRes.checks.find((c) => c.checkId === id)?.newCount).toBe(n);
    }
    expect(counts.get("title-missing")).toBe(1);
    expect(counts.get("h1-missing")).toBe(2);
    expect(counts.get("canonical-missing")).toBe(1);
    expect(counts.get("sitemap-missing")).toBeUndefined();
  });

  it("newIssueCountsSincePrevious : nul sans précédent ou si le précédent est purgé", async () => {
    const site = await seedSite(t);
    const only = await makeAudit(site.id, 3, { pages: [u("a")], issues: [["title-missing", u("a")]] });
    expect(await cmp.newIssueCountsSincePrevious(site.id, only.id)).toBeNull();
    const purged = await makeAudit(site.id, 9, { pages: [u("a")], over: { detailsPurgedAt: new Date() } });
    expect(purged.id).not.toBe(only.id);
    expect(await cmp.newIssueCountsSincePrevious(site.id, only.id)).toBeNull();
  });

  it("n'a aucun cache : une écriture dans la base est vue tout de suite (la réévaluation se fait dans un autre processus)", async () => {
    const site = await seedSite(t);
    const { from, to } = await specs(site.id);
    const first = await cmp.newIssueCounts(to.id, from.id);
    expect(first.get("title-missing")).toBe(1);
    const pageD = await t.db.prisma.auditPage.findFirst({ where: { auditId: to.id, url: u("d") }, select: { id: true } });
    await t.db.prisma.auditIssue.create({ data: { auditId: to.id, checkId: "brand-new-check", pageId: pageD!.id, severity: "WARNING" } });
    expect((await cmp.newIssueCounts(to.id, from.id)).get("brand-new-check")).toBe(1);
    expect(first.has("brand-new-check")).toBe(false);
    expect("invalidateNewIssueCounts" in cmp).toBe(false);
  });
});

describe("score d'optimisation", () => {
  it("est exposé dans l'historique, l'évolution (point conservé même nul) et la comparaison (delta nul si un audit est antérieur)", async () => {
    const site = await seedSite(t);
    const old = await makeAudit(site.id, 5, { pages: ["https://exemple.com/a"] });
    const last = await makeAudit(site.id, 1, { pages: ["https://exemple.com/a"], over: { optimizationScore: 72.5 } });
    const hist = await cmp.listAuditHistory(site.id);
    expect(hist.map((h) => [h.id, h.optimizationScore])).toEqual([[last.id, 72.5], [old.id, null]]);
    const evo = await cmp.scoreEvolution(site.id);
    expect(evo.map((p) => [p.auditId, p.optimizationScore])).toEqual([[old.id, null], [last.id, 72.5]]);
    const c1 = await cmp.compareAudits(site.id);
    expect(c1.optimizationScore).toEqual({ from: null, to: 72.5, delta: null });
    expect([c1.to.optimizationScore, c1.from.optimizationScore]).toEqual([72.5, null]);
    await t.db.prisma.siteAudit.update({ where: { id: old.id }, data: { optimizationScore: 60 } });
    expect((await cmp.compareAudits(site.id)).optimizationScore).toEqual({ from: 60, to: 72.5, delta: 12.5 });
  });
});
