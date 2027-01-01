import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { DEFAULT_SITE_ALERT_SETTINGS } from "@/lib/seo/alerts/types";

const m = vi.hoisted(() => ({
  rank: vi.fn(),
  gsc: vi.fn(),
  audit: vi.fn(),
  anomaly: vi.fn(),
  loadOpenAlerts: vi.fn(),
  reconcileAlerts: vi.fn(),
  getSiteAlertSettings: vi.fn(),
  listAlertRules: vi.fn(),
  dispatchEmails: vi.fn(),
}));

vi.mock("@/lib/seo/alerts/rank-eval", () => ({ evaluateRankAlerts: m.rank }));
vi.mock("@/lib/seo/alerts/gsc-eval", () => ({ evaluateGscAlerts: m.gsc }));
vi.mock("@/lib/seo/alerts/audit-eval", () => ({ evaluateAuditAlerts: m.audit }));
vi.mock("@/lib/seo/alerts/anomaly-eval", () => ({ evaluateAnomalyAlerts: m.anomaly }));
vi.mock("@/lib/seo/alerts/store", () => ({ loadOpenAlerts: m.loadOpenAlerts, reconcileAlerts: m.reconcileAlerts }));
vi.mock("@/lib/seo/alerts/site-settings", () => ({ getSiteAlertSettings: m.getSiteAlertSettings }));
vi.mock("@/lib/seo/alerts/rules-admin", () => ({ listAlertRules: m.listAlertRules }));
vi.mock("@/lib/seo/alerts/email", () => ({ dispatchSeoAlertEmails: m.dispatchEmails }));

const NOW = new Date("2026-10-22T10:00:00Z");
const ZERO = { created: 0, updated: 0, resolved: 0, reopened: 0 };

let t: TestDb;
let tick: typeof import("@/lib/seo/alerts/tick");

beforeAll(async () => {
  t = await openTestDb("mc-seo-tick-");
  tick = await import("@/lib/seo/alerts/tick");
}, 60_000);
afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  const { prisma } = t.db;
  await prisma.seoRankCheck.deleteMany();
  await prisma.seoKeyword.deleteMany();
  await prisma.seoAlertRule.deleteMany();
  await prisma.seoSiteAlertSettings.deleteMany();
  await prisma.siteCompetitor.deleteMany();
  await prisma.site.deleteMany();
  tick.resetTickMemory();
  for (const f of Object.values(m)) f.mockReset();
  m.rank.mockResolvedValue({ candidates: [], keepKeys: [] });
  m.gsc.mockResolvedValue({ candidates: [], keepKeys: [] });
  m.audit.mockResolvedValue({ candidates: [], keepKeys: [] });
  m.anomaly.mockResolvedValue({ candidates: [], keepKeys: [] });
  m.loadOpenAlerts.mockResolvedValue([]);
  m.reconcileAlerts.mockResolvedValue(ZERO);
  m.getSiteAlertSettings.mockResolvedValue({ ...DEFAULT_SITE_ALERT_SETTINGS });
  m.listAlertRules.mockResolvedValue([]);
  m.dispatchEmails.mockResolvedValue({ sent: 0, failed: 0 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("seoAlertsTick", () => {
  it("appelle les quatre évaluateurs avec l'entrée complète et réconcilie chacun avec ses types", async () => {
    const site = await seedSite(t, { name: "Mon Site", domain: "exemple.com" });
    expect(await tick.seoAlertsTick({ now: NOW })).toBe(0);
    for (const f of [m.rank, m.gsc, m.audit, m.anomaly]) {
      expect(f).toHaveBeenCalledTimes(1);
      const input = f.mock.calls[0][0];
      expect(input.site).toEqual({ id: site.id, name: "Mon Site", domain: "exemple.com" });
      expect(input.now).toBe(NOW);
      expect(input.rules).toEqual([]);
    }
    const kinds = m.reconcileAlerts.mock.calls.map((c) => c[0].kinds);
    expect(kinds).toEqual([
      ["position_drop", "position_drop_batch", "leave_top10", "competitor_ahead", "cannibalisation", "custom", "digest"],
      ["new_keywords", "traffic_drop"],
      ["new_blocking_issue"],
      ["traffic_anomaly"],
    ]);
  });

  it("n'inclut jamais page_error dans les types réconciliés", async () => {
    await seedSite(t);
    await tick.seoAlertsTick({ now: NOW });
    expect(m.reconcileAlerts.mock.calls.flatMap((c) => c[0].kinds)).not.toContain("page_error");
    expect(m.loadOpenAlerts.mock.calls.flatMap((c) => c[1])).not.toContain("page_error");
  });

  it("saute un site sans changement au passage suivant", async () => {
    await seedSite(t);
    await tick.seoAlertsTick({ now: NOW });
    await tick.seoAlertsTick({ now: new Date(NOW.getTime() + 300_000) });
    expect(m.rank).toHaveBeenCalledTimes(1);
    expect(m.reconcileAlerts).toHaveBeenCalledTimes(4);
  });

  it("réévalue quand le jour change", async () => {
    await seedSite(t);
    await tick.seoAlertsTick({ now: NOW });
    await tick.seoAlertsTick({ now: new Date(NOW.getTime() + 2 * 86_400_000) });
    expect(m.rank).toHaveBeenCalledTimes(2);
  });

  it("réévalue quand un réglage, une règle, un relevé, un mot-clé ou un concurrent change", async () => {
    const site = await seedSite(t);
    await tick.seoAlertsTick({ now: NOW });
    let calls = 1;
    expect(m.rank).toHaveBeenCalledTimes(calls);

    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId: site.id, positionDropPlaces: 8 } });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.rank).toHaveBeenCalledTimes(++calls);

    await t.db.prisma.seoAlertRule.create({ data: { siteId: site.id, name: "r", target: "tag", tag: "x", condition: "drop", threshold: 3 } });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.rank).toHaveBeenCalledTimes(++calls);

    const kw = await t.db.prisma.seoKeyword.create({ data: { siteId: `u-${site.id}`, seoSiteId: site.id, siteDomain: "exemple.com", query: "mot", status: "TRACKED" } });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.rank).toHaveBeenCalledTimes(++calls);

    await t.db.prisma.seoRankCheck.create({ data: { siteId: site.id, keywordId: kw.id, device: "desktop", locationCode: 0, languageCode: "fr", weekStart: "2026-10-19", position: 3 } });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.rank).toHaveBeenCalledTimes(++calls);

    // Une confirmation :cf (changement status / confirmStatus / confirmedAt même sans changement de checkedAt) réévalue aussitôt.
    await t.db.prisma.seoRankCheck.updateMany({
      where: { siteId: site.id, keywordId: kw.id },
      data: { status: "OK", confirmStatus: "CONFIRMED", confirmedAt: NOW },
    });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.rank).toHaveBeenCalledTimes(++calls);

    await t.db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.com" } });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.rank).toHaveBeenCalledTimes(++calls);

    await tick.seoAlertsTick({ now: NOW });
    expect(m.rank).toHaveBeenCalledTimes(calls);
  });

  it("réévalue après un nouvel audit réussi, pas après un audit en cours", async () => {
    const site = await seedSite(t);
    await tick.seoAlertsTick({ now: NOW });
    await t.db.prisma.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL", status: "RUNNING", startedAt: NOW } });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.audit).toHaveBeenCalledTimes(1);
    await t.db.prisma.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL", status: "SUCCESS", startedAt: NOW, finishedAt: NOW } });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.audit).toHaveBeenCalledTimes(2);
  });

  it("ignore un site archivé", async () => {
    await seedSite(t, { archivedAt: new Date() });
    expect(await tick.seoAlertsTick({ now: NOW })).toBe(0);
    expect(m.getSiteAlertSettings).not.toHaveBeenCalled();
    expect(m.rank).not.toHaveBeenCalled();
    expect(m.reconcileAlerts).not.toHaveBeenCalled();
  });

  it("un site désactivé voit ses alertes résolues sans appeler les évaluateurs", async () => {
    const site = await seedSite(t);
    m.getSiteAlertSettings.mockResolvedValue({ ...DEFAULT_SITE_ALERT_SETTINGS, enabled: false });
    m.reconcileAlerts.mockResolvedValue({ ...ZERO, resolved: 2 });
    expect(await tick.seoAlertsTick({ now: NOW })).toBe(8);
    expect(m.rank).not.toHaveBeenCalled();
    expect(m.gsc).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
    expect(m.anomaly).not.toHaveBeenCalled();
    expect(m.reconcileAlerts).toHaveBeenCalledTimes(4);
    for (const c of m.reconcileAlerts.mock.calls) {
      expect(c[0]).toMatchObject({ siteId: site.id, candidates: [], keepKeys: [] });
      expect(c[0].kinds).not.toContain("page_error");
    }
  });

  it("l'exception d'un évaluateur n'arrête ni les autres évaluateurs ni les autres sites, et n'enregistre pas l'empreinte", async () => {
    await seedSite(t, { name: "A" });
    await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
    m.gsc.mockRejectedValue(new Error("panne Search Console"));
    m.reconcileAlerts.mockResolvedValue({ ...ZERO, created: 1 });

    expect(await tick.seoAlertsTick({ now: NOW })).toBe(6); // 2 sites x (positions + audit + anomalies)
    expect(m.rank).toHaveBeenCalledTimes(2);
    expect(m.audit).toHaveBeenCalledTimes(2);
    // Search Console en panne : ses alertes ne sont pas résolues.
    expect(m.reconcileAlerts.mock.calls.every((c) => !c[0].kinds.includes("traffic_drop"))).toBe(true);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/^\[alertes SEO\] site .+ : panne Search Console$/));

    // Nouvelle tentative au tick suivant, même sans changement.
    m.gsc.mockResolvedValue({ candidates: [], keepKeys: [] });
    await tick.seoAlertsTick({ now: NOW });
    expect(m.gsc).toHaveBeenCalledTimes(4);
  });

  it("l'échec d'un site (réglages illisibles) n'arrête pas les suivants", async () => {
    await seedSite(t, { name: "A" });
    await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
    m.getSiteAlertSettings.mockRejectedValueOnce(new Error("base indisponible"));
    await tick.seoAlertsTick({ now: NOW });
    expect(m.rank).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("renvoie la somme des alertes créées, rouvertes et résolues (pas les mises à jour)", async () => {
    await seedSite(t);
    m.reconcileAlerts
      .mockResolvedValueOnce({ created: 2, updated: 5, resolved: 1, reopened: 1 })
      .mockResolvedValueOnce({ created: 0, updated: 3, resolved: 0, reopened: 0 })
      .mockResolvedValueOnce({ created: 1, updated: 0, resolved: 0, reopened: 0 });
    expect(await tick.seoAlertsTick({ now: NOW })).toBe(5);
  });

  it("transmet les alertes ouvertes de chaque évaluateur", async () => {
    await seedSite(t);
    const open = [{ dedupKey: "seo:x", kind: "traffic_drop", subject: "s", detail: {}, ruleId: null }];
    m.loadOpenAlerts.mockImplementation(async (_id: string, kinds: string[]) => (kinds.includes("traffic_drop") ? open : []));
    await tick.seoAlertsTick({ now: NOW });
    expect(m.gsc.mock.calls[0][0].openAlerts).toEqual(open);
    expect(m.rank.mock.calls[0][0].openAlerts).toEqual([]);
  });

  it("envoie les e-mails en fin de tour, une fois, avec la même horloge", async () => {
    await seedSite(t);
    await tick.seoAlertsTick({ now: NOW });
    expect(m.dispatchEmails).toHaveBeenCalledTimes(1);
    expect(m.dispatchEmails).toHaveBeenCalledWith({ now: NOW });
    expect(m.dispatchEmails.mock.invocationCallOrder[0]).toBeGreaterThan(Math.max(...m.reconcileAlerts.mock.invocationCallOrder));
  });

  it("une panne de l'envoi des e-mails ne casse pas le tour : le total est rendu, l'erreur journalisée sans l'objet", async () => {
    await seedSite(t, { name: "A" });
    await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
    m.reconcileAlerts.mockResolvedValue({ ...ZERO, created: 1 });
    m.dispatchEmails.mockRejectedValue(new Error("base verrouillée"));
    await expect(tick.seoAlertsTick({ now: NOW })).resolves.toBe(8); // 2 sites x 4 évaluateurs
    expect(m.rank).toHaveBeenCalledTimes(2);
    expect(m.anomaly).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith("[alertes SEO] e-mails : base verrouillée");
    // Les empreintes sont bien enregistrées : le tour suivant saute les sites inchangés, et retente les e-mails.
    m.dispatchEmails.mockResolvedValue({ sent: 1, failed: 0 });
    await expect(tick.seoAlertsTick({ now: NOW })).resolves.toBe(0);
    expect(m.rank).toHaveBeenCalledTimes(2);
    expect(m.dispatchEmails).toHaveBeenCalledTimes(2);
  });
});
