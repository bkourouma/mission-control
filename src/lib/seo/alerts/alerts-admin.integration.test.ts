import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { DEFAULT_SITE_ALERT_SETTINGS } from "./types";

let t: TestDb;
let siteId: string;
let otherId: string;
let q: typeof import("./queries");
let rules: typeof import("./rules-admin");
let settings: typeof import("./site-settings");

beforeAll(async () => {
  t = await openTestDb("mc-alertes-admin-");
  q = await import("./queries");
  rules = await import("./rules-admin");
  settings = await import("./site-settings");
}, 60_000);
afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  const p = t.db.prisma;
  await p.seoAlert.deleteMany();
  await p.seoAlertRule.deleteMany();
  await p.seoSiteAlertSettings.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
  siteId = (await seedSite(t)).id;
  otherId = (await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" })).id;
});

let n = 0;
const mkAlert = (site: string, over: Record<string, unknown> = {}) =>
  t.db.prisma.seoAlert.create({ data: { siteId: site, kind: "position_drop", dedupKey: `seo:test:${++n}`, subject: "s", title: "t", ...over } });
const D = (s: string) => new Date(s);
const mkKeyword = (site: string | null, query: string) =>
  t.db.prisma.seoKeyword.create({ data: { siteId: `legacy-${query}`, siteDomain: "exemple.com", query, seoSiteId: site } });
const ruleBody = (over: Record<string, unknown> = {}) => ({ name: "R", target: "tag", tag: "Marque", condition: "drop", threshold: 3, ...over });

describe("listAlerts", () => {
  it("trie par statut, gravité puis date décroissante, et pagine après le tri", async () => {
    await mkAlert(siteId, { title: "resolue-critique", status: "RESOLVED", severity: "critical", lastSeenAt: D("2026-10-10T00:00:00Z") });
    await mkAlert(siteId, { title: "vue-critique", status: "SEEN", severity: "critical", lastSeenAt: D("2026-10-10T00:00:00Z") });
    await mkAlert(siteId, { title: "ouverte-info", status: "OPEN", severity: "info", lastSeenAt: D("2026-10-12T00:00:00Z") });
    await mkAlert(siteId, { title: "ouverte-critique-vieille", status: "OPEN", severity: "critical", lastSeenAt: D("2026-10-01T00:00:00Z") });
    await mkAlert(siteId, { title: "ouverte-critique-recente", status: "OPEN", severity: "critical", lastSeenAt: D("2026-10-05T00:00:00Z") });
    await mkAlert(siteId, { title: "ouverte-warning", status: "OPEN", severity: "warning", lastSeenAt: D("2026-10-20T00:00:00Z") });
    const all = await q.listAlerts(siteId, { page: 1, limit: 50 });
    expect(all.alerts.map((a) => a.title)).toEqual([
      "ouverte-critique-recente",
      "ouverte-critique-vieille",
      "ouverte-warning",
      "ouverte-info",
      "vue-critique",
      "resolue-critique",
    ]);
    expect(all.total).toBe(6);
    const p2 = await q.listAlerts(siteId, { page: 2, limit: 4 });
    expect(p2.alerts.map((a) => a.title)).toEqual(["vue-critique", "resolue-critique"]);
    expect(p2).toMatchObject({ total: 6, page: 2, pageSize: 4 });
    expect((await q.listAlerts(siteId, { page: 9, limit: 4 })).alerts).toEqual([]);
  });

  it("filtre par statut, type, gravité et période (jours UTC inclus) ; n'expose pas la clé interne", async () => {
    await mkAlert(siteId, { kind: "custom", status: "OPEN", severity: "info", lastSeenAt: D("2026-10-05T23:59:59Z") });
    await mkAlert(siteId, { kind: "traffic_drop", status: "SEEN", severity: "warning", lastSeenAt: D("2026-10-06T00:00:00Z") });
    await mkAlert(siteId, { kind: "traffic_drop", status: "OPEN", severity: "critical", lastSeenAt: D("2026-10-07T12:00:00Z") });
    const base = { page: 1, limit: 50 } as const;
    expect((await q.listAlerts(siteId, { ...base, status: "OPEN" })).total).toBe(2);
    expect((await q.listAlerts(siteId, { ...base, kind: "traffic_drop" })).total).toBe(2);
    expect((await q.listAlerts(siteId, { ...base, severity: "info" })).total).toBe(1);
    expect((await q.listAlerts(siteId, { ...base, from: "2026-10-06", to: "2026-10-06" })).total).toBe(1);
    expect((await q.listAlerts(siteId, { ...base, from: "2026-10-06" })).total).toBe(2);
    expect((await q.listAlerts(siteId, { ...base, to: "2026-10-05" })).total).toBe(1);
    const dto = (await q.listAlerts(siteId, base)).alerts[0];
    expect(dto).not.toHaveProperty("dedupKey");
    expect(typeof dto.firstSeenAt).toBe("string");
  });

  it("isole les sites et refuse un site inconnu", async () => {
    await mkAlert(otherId);
    expect((await q.listAlerts(siteId, { page: 1, limit: 50 })).total).toBe(0);
    await expect(q.listAlerts("inconnu", { page: 1, limit: 50 })).rejects.toMatchObject({ status: 404 });
  });

  it("exclut par défaut les types désactivés dans les réglages et les réaffiche avec includeDisabled=true", async () => {
    await mkAlert(siteId, { kind: "position_drop", title: "chute" });
    await mkAlert(siteId, { kind: "leave_top10", title: "sortie", status: "RESOLVED" });
    await mkAlert(siteId, { kind: "page_not_indexed", title: "non-indexee", status: "RESOLVED" });
    await settings.updateSiteAlertSettings(siteId, { leaveTop10: false, pageError: false });

    const def = await q.listAlerts(siteId, { page: 1, limit: 50 });
    expect(def.alerts.map((a) => a.title)).toEqual(["chute"]);
    expect(def.total).toBe(1);

    // Filtre explicite sur un type désactivé sans includeDisabled : vide.
    expect((await q.listAlerts(siteId, { page: 1, limit: 50, kind: "leave_top10" })).total).toBe(0);

    // includeDisabled=true : tout l'historique revient, y compris filtré par type.
    const all = await q.listAlerts(siteId, { page: 1, limit: 50, includeDisabled: true });
    expect(all.total).toBe(3);
    expect(all.alerts.map((a) => a.title).sort()).toEqual(["chute", "non-indexee", "sortie"]);
    expect((await q.listAlerts(siteId, { page: 1, limit: 50, kind: "leave_top10", includeDisabled: true })).total).toBe(1);

    // Interrupteur global coupé : tout est caché par défaut, réaffiché avec includeDisabled=true.
    await settings.updateSiteAlertSettings(siteId, { enabled: false });
    expect((await q.listAlerts(siteId, { page: 1, limit: 50 })).total).toBe(0);
    expect((await q.listAlerts(siteId, { page: 1, limit: 50, includeDisabled: true })).total).toBe(3);
  });
});

describe("setAlertStatus", () => {
  it("résolue : resolvedAt posé, autoResolved faux ; réouverture ou vue : resolvedAt vidé", async () => {
    const a = await mkAlert(siteId, { autoResolved: true });
    const done = await q.setAlertStatus(siteId, a.id, "RESOLVED");
    expect(done.status).toBe("RESOLVED");
    expect(done.resolvedAt).not.toBeNull();
    expect(done.autoResolved).toBe(false);
    const auto = await mkAlert(siteId, { status: "RESOLVED", autoResolved: true, resolvedAt: new Date() });
    expect(await q.setAlertStatus(siteId, auto.id, "SEEN")).toMatchObject({ status: "SEEN", resolvedAt: null, autoResolved: false });
    expect(await q.setAlertStatus(siteId, a.id, "OPEN")).toMatchObject({ status: "OPEN", resolvedAt: null, autoResolved: false });
  });

  it("refuse l'alerte d'un autre site (404) et ne la modifie pas", async () => {
    const a = await mkAlert(otherId);
    await expect(q.setAlertStatus(siteId, a.id, "RESOLVED")).rejects.toMatchObject({ status: 404 });
    expect((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("OPEN");
  });
});

describe("countOpenAlerts", () => {
  it("compte les alertes ouvertes par site, zéros inclus", async () => {
    await mkAlert(siteId);
    await mkAlert(siteId);
    await mkAlert(siteId, { status: "SEEN" });
    await mkAlert(otherId, { status: "RESOLVED" });
    expect(await q.countOpenAlerts([siteId, otherId, "sans-alerte"])).toEqual({ [siteId]: 2, [otherId]: 0, "sans-alerte": 0 });
    expect(await q.countOpenAlerts([])).toEqual({});
  });
});

describe("réglages", () => {
  it("renvoie les valeurs par défaut sans créer de ligne", async () => {
    expect(await settings.getSiteAlertSettings(siteId)).toEqual(DEFAULT_SITE_ALERT_SETTINGS);
    expect(await t.db.prisma.seoSiteAlertSettings.count()).toBe(0);
    await expect(settings.getSiteAlertSettings("inconnu")).rejects.toMatchObject({ status: 404 });
  });

  it("met à jour partiellement, en conservant le reste, et met l'étiquette en minuscules", async () => {
    const first = await settings.updateSiteAlertSettings(siteId, { positionDropPlaces: 8, priorityTag: " VIP " });
    expect(first).toEqual({ ...DEFAULT_SITE_ALERT_SETTINGS, positionDropPlaces: 8, priorityTag: "vip" });
    const second = await settings.updateSiteAlertSettings(siteId, { enabled: false });
    expect(second).toMatchObject({ enabled: false, positionDropPlaces: 8, priorityTag: "vip" });
    expect(await t.db.prisma.seoSiteAlertSettings.count()).toBe(1);
  });

  it("refuse les valeurs hors bornes, champs inconnus et corps vide sans rien écrire", async () => {
    for (const bad of [{ positionDropPlaces: 0 }, { trafficDropPct: 101 }, { trafficMinClicks: -1 }, { enabled: "oui" }, { inconnu: 1 }, {}]) {
      await expect(settings.updateSiteAlertSettings(siteId, bad)).rejects.toMatchObject({ name: "ZodError" });
    }
    expect(await t.db.prisma.seoSiteAlertSettings.count()).toBe(0);
    await expect(settings.updateSiteAlertSettings("inconnu", { enabled: false })).rejects.toMatchObject({ status: 404 });
  });

  it("désactiver un type résout immédiatement ses alertes OPEN/SEEN sans toucher aux autres types, aux résolues manuelles ni à un autre site", async () => {
    const manualDate = D("2026-10-05T10:00:00Z");
    const resolveNow = D("2026-10-20T12:00:00Z");
    const openLeave = await mkAlert(siteId, { kind: "leave_top10", status: "OPEN", detail: JSON.stringify({ before: 4, after: 14, note: "Baisse confirmée." }) });
    const seenLeave = await mkAlert(siteId, { kind: "leave_top10", status: "SEEN" });
    const manualLeave = await mkAlert(siteId, { kind: "leave_top10", status: "RESOLVED", autoResolved: false, resolvedAt: manualDate, lastSeenAt: manualDate });
    const openDrop = await mkAlert(siteId, { kind: "position_drop", status: "OPEN" });
    const otherLeave = await mkAlert(otherId, { kind: "leave_top10", status: "OPEN" });

    await settings.updateSiteAlertSettings(siteId, { leaveTop10: false }, resolveNow);

    const aOpen = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: openLeave.id } });
    expect(aOpen).toMatchObject({ status: "RESOLVED", autoResolved: true, resolvedAt: resolveNow });
    expect(JSON.parse(aOpen.detail).note).toContain("Baisse confirmée.");
    expect(JSON.parse(aOpen.detail).note).toContain("Règle désactivée dans les réglages");

    const aSeen = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: seenLeave.id } });
    expect(aSeen).toMatchObject({ status: "RESOLVED", autoResolved: true, resolvedAt: resolveNow });
    expect(JSON.parse(aSeen.detail).note).toContain("Règle désactivée dans les réglages");

    const aManual = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: manualLeave.id } });
    expect(aManual).toMatchObject({ status: "RESOLVED", autoResolved: false, resolvedAt: manualDate, lastSeenAt: manualDate });

    expect((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: openDrop.id } })).status).toBe("OPEN");
    expect((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: otherLeave.id } })).status).toBe("OPEN");
  });
});

describe("règles", () => {
  it("crée une règle sur étiquette (minuscules) et sur un mot-clé du site", async () => {
    const tag = await rules.createAlertRule(siteId, ruleBody());
    expect(tag).toMatchObject({ siteId, target: "tag", tag: "marque", keywordId: null, device: null, enabled: true });
    expect(tag.createdAt).toMatch(/T/);
    const kw = await mkKeyword(siteId, "devis");
    const byKw = await rules.createAlertRule(siteId, ruleBody({ target: "keyword", tag: undefined, keywordId: kw.id, device: "mobile" }));
    expect(byKw).toMatchObject({ target: "keyword", keywordId: kw.id, tag: null, device: "mobile" });
    expect((await rules.listAlertRules(siteId)).map((r) => r.id)).toEqual([tag.id, byKw.id]);
  });

  it("refuse le mot-clé d'un autre site ou non rattaché (400) et un mot-clé inconnu", async () => {
    const foreign = await mkKeyword(otherId, "autre");
    const orphan = await mkKeyword(null, "orphelin");
    for (const keywordId of [foreign.id, orphan.id, "inconnu"]) {
      await expect(rules.createAlertRule(siteId, ruleBody({ target: "keyword", tag: undefined, keywordId }))).rejects.toMatchObject({ status: 400 });
    }
    expect(await t.db.prisma.seoAlertRule.count()).toBe(0);
  });

  it("refuse la 11e règle (409), actives ou non, et accepte à nouveau après suppression", async () => {
    for (let i = 0; i < 10; i++) await rules.createAlertRule(siteId, ruleBody({ name: `R${i}`, enabled: i % 2 === 0 }));
    await expect(rules.createAlertRule(siteId, ruleBody())).rejects.toMatchObject({ status: 409, message: "Vous avez atteint la limite de 10 règles par site." });
    await expect(rules.createAlertRule(otherId, ruleBody())).resolves.toBeTruthy();
    const [first] = await rules.listAlertRules(siteId);
    await rules.deleteAlertRule(siteId, first.id);
    await expect(rules.createAlertRule(siteId, ruleBody())).resolves.toBeTruthy();
  });

  it("modifie une règle, refuse une cible incohérente et la règle d'un autre site", async () => {
    const r = await rules.createAlertRule(siteId, ruleBody());
    const upd = await rules.updateAlertRule(siteId, r.id, { threshold: 7, enabled: false, tag: "Promo" });
    expect(upd).toMatchObject({ threshold: 7, enabled: false, tag: "promo" });
    await expect(rules.updateAlertRule(siteId, r.id, { target: "keyword" })).rejects.toMatchObject({ name: "ZodError" });
    await expect(rules.updateAlertRule(siteId, r.id, { keywordId: "x" })).rejects.toMatchObject({ status: 400 });
    const foreign = await mkKeyword(otherId, "autre");
    await expect(rules.updateAlertRule(siteId, r.id, { target: "keyword", keywordId: foreign.id })).rejects.toMatchObject({ status: 400 });
    const mine = await mkKeyword(siteId, "mien");
    expect(await rules.updateAlertRule(siteId, r.id, { target: "keyword", keywordId: mine.id })).toMatchObject({ target: "keyword", keywordId: mine.id, tag: null });
    await expect(rules.updateAlertRule(otherId, r.id, { threshold: 2 })).rejects.toMatchObject({ status: 404 });
    await expect(rules.deleteAlertRule(otherId, r.id)).rejects.toMatchObject({ status: 404 });
  });

  it("la suppression laisse l'alerte liée avec ruleId nul", async () => {
    const r = await rules.createAlertRule(siteId, ruleBody());
    const a = await mkAlert(siteId, { kind: "custom", ruleId: r.id });
    await rules.deleteAlertRule(siteId, r.id);
    const kept = await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: a.id } });
    expect(kept.ruleId).toBeNull();
  });
});
