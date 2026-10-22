import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedSite, type TestDb } from "../audit/checks-logic-dbkit";
import type { AlertCandidate } from "./eval-types";

/** Enregistrement idempotent des alertes contre une VRAIE base SQLite temporaire. */

let t: TestDb;
let store: typeof import("./store");
let siteId: string;

beforeAll(async () => {
  t = await openTestDb("mc-alert-store-");
  store = await import("./store");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await t.db.prisma.seoAlertRule.deleteMany();
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
});

const prisma = () => t.db.prisma;
const T0 = new Date("2026-10-22T08:00:00Z");
const T1 = new Date("2026-10-22T09:00:00Z");
const T2 = new Date("2026-10-22T10:00:00Z");

function cand(key: string, over: Partial<AlertCandidate> = {}): AlertCandidate {
  return { dedupKey: key, kind: "page_error", subject: `https://exemple.com/${key}`, title: `Titre ${key}`, detail: { after: 503, unit: "HTTP" }, severity: "warning", ...over };
}
const find = (key: string) => prisma().seoAlert.findUniqueOrThrow({ where: { dedupKey: key } });

describe("reconcileAlerts", () => {
  it("crée les candidats en OPEN", async () => {
    const r = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a"), cand("seo:b")], keepKeys: [], now: T0 });
    expect(r).toEqual({ created: 2, updated: 0, resolved: 0, reopened: 0 });
    const a = await find("seo:a");
    expect(a).toMatchObject({ siteId, kind: "page_error", status: "OPEN", autoResolved: false, resolvedAt: null, notifiedAt: null });
    expect(a.firstSeenAt).toEqual(T0);
    expect(a.lastSeenAt).toEqual(T0);
    expect(JSON.parse(a.detail)).toEqual({ after: 503, unit: "HTTP" });
  });

  it("met à jour titre, détail, gravité et lastSeenAt sans toucher au statut", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a")], keepKeys: [], now: T0 });
    await prisma().seoAlert.update({ where: { dedupKey: "seo:a" }, data: { status: "SEEN" } });
    const r = await store.reconcileAlerts({
      siteId,
      kinds: ["page_error"],
      candidates: [cand("seo:a", { title: "Nouveau titre", severity: "critical", detail: { after: 500 } })],
      keepKeys: [],
      now: T1,
    });
    expect(r).toEqual({ created: 0, updated: 1, resolved: 0, reopened: 0 });
    const a = await find("seo:a");
    expect(a).toMatchObject({ status: "SEEN", title: "Nouveau titre", severity: "critical" });
    expect(a.firstSeenAt).toEqual(T0);
    expect(a.lastSeenAt).toEqual(T1);
    expect(JSON.parse(a.detail)).toEqual({ after: 500 });
  });

  it("est idempotent", async () => {
    const input = { siteId, kinds: ["page_error" as const], candidates: [cand("seo:a"), cand("seo:b")], keepKeys: [] };
    await store.reconcileAlerts({ ...input, now: T0 });
    const second = await store.reconcileAlerts({ ...input, now: T1 });
    expect(second).toMatchObject({ created: 0, resolved: 0, reopened: 0 });
    expect(await prisma().seoAlert.count()).toBe(2);
  });

  it("résout automatiquement une alerte qui n'est plus vraie", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a"), cand("seo:b")], keepKeys: [], now: T0 });
    const r = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a")], keepKeys: [], now: T1 });
    expect(r.resolved).toBe(1);
    expect(await find("seo:b")).toMatchObject({ status: "RESOLVED", autoResolved: true, resolvedAt: T1 });
    expect(await find("seo:a")).toMatchObject({ status: "OPEN" });
    // Un second passage ne résout plus rien.
    expect((await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a")], keepKeys: [], now: T2 })).resolved).toBe(0);
  });

  it("rouvre une alerte résolue automatiquement, sans effacer notifiedAt", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a")], keepKeys: [], now: T0 });
    await prisma().seoAlert.update({ where: { dedupKey: "seo:a" }, data: { notifiedAt: T0 } });
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [], keepKeys: [], now: T1 });
    const r = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a")], keepKeys: [], now: T2 });
    expect(r).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 1 });
    expect(await find("seo:a")).toMatchObject({ status: "OPEN", resolvedAt: null, autoResolved: false, notifiedAt: T0 });
  });

  it("ne rouvre pas une alerte résolue à la main", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a")], keepKeys: [], now: T0 });
    await prisma().seoAlert.update({ where: { dedupKey: "seo:a" }, data: { status: "RESOLVED", resolvedAt: T0, autoResolved: false } });
    const r = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a", { title: "Frais" })], keepKeys: [], now: T1 });
    expect(r.reopened).toBe(0);
    const a = await find("seo:a");
    expect(a).toMatchObject({ status: "RESOLVED", autoResolved: false, title: "Frais" });
    expect(a.lastSeenAt).toEqual(T1);
  });

  it("garde les clés de keepKeys ouvertes et rafraîchit seulement lastSeenAt", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a", { title: "Avant" })], keepKeys: [], now: T0 });
    const r = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [], keepKeys: ["seo:a"], now: T1 });
    expect(r).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });
    const a = await find("seo:a");
    expect(a).toMatchObject({ status: "OPEN", title: "Avant" });
    expect(a.lastSeenAt).toEqual(T1);
  });

  it("n'ouvre rien pour une clé de keepKeys inconnue et ne rouvre pas une résolue", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a")], keepKeys: [], now: T0 });
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [], keepKeys: [], now: T1 });
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [], keepKeys: ["seo:a", "seo:zzz"], now: T2 });
    expect(await prisma().seoAlert.count()).toBe(1);
    expect((await find("seo:a")).status).toBe("RESOLVED");
  });

  it("isole les sites et les types", async () => {
    const other = (await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" })).id;
    await store.reconcileAlerts({ siteId: other, kinds: ["page_error"], candidates: [cand("seo:other")], keepKeys: [], now: T0 });
    await store.reconcileAlerts({ siteId, kinds: ["page_error", "traffic_drop"], candidates: [cand("seo:a"), cand("seo:t", { kind: "traffic_drop" })], keepKeys: [], now: T0 });
    // Le site traite uniquement page_error avec zéro candidat : traffic_drop et l'autre site restent intacts.
    const r = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [], keepKeys: [], now: T1 });
    expect(r.resolved).toBe(1);
    expect((await find("seo:a")).status).toBe("RESOLVED");
    expect((await find("seo:t")).status).toBe("OPEN");
    expect((await find("seo:other")).status).toBe("OPEN");
  });

  it("ignore un candidat dont le type n'est pas géré", async () => {
    const r = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:t", { kind: "traffic_drop" })], keepKeys: [], now: T0 });
    expect(r.created).toBe(0);
    expect(await prisma().seoAlert.count()).toBe(0);
  });

  it("enregistre ruleId null si la règle a été supprimée, et le garde si elle existe", async () => {
    const rule = await prisma().seoAlertRule.create({ data: { siteId, name: "R", target: "tag", tag: "x", condition: "drop", threshold: 3 } });
    await store.reconcileAlerts({
      siteId,
      kinds: ["custom"],
      candidates: [cand("seo:c1", { kind: "custom", ruleId: rule.id }), cand("seo:c2", { kind: "custom", ruleId: "regle-supprimee" })],
      keepKeys: [],
      now: T0,
    });
    expect((await find("seo:c1")).ruleId).toBe(rule.id);
    expect((await find("seo:c2")).ruleId).toBeNull();
  });

  it("traite beaucoup de lignes en un seul appel", async () => {
    const many = Array.from({ length: 1000 }, (_, i) => cand(`seo:m${i}`));
    const first = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: many, keepKeys: [], now: T0 });
    expect(first.created).toBe(1000);
    const second = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: many.slice(0, 10), keepKeys: [], now: T1 });
    expect(second).toMatchObject({ created: 0, resolved: 990, reopened: 0 });
  }, 60_000);
});

describe("loadOpenAlerts", () => {
  it("renvoie les alertes OPEN et SEEN du site pour les types demandés, détail décodé", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error", "traffic_drop"], candidates: [cand("seo:a"), cand("seo:b"), cand("seo:c"), cand("seo:t", { kind: "traffic_drop" })], keepKeys: [], now: T0 });
    await prisma().seoAlert.update({ where: { dedupKey: "seo:b" }, data: { status: "SEEN" } });
    await prisma().seoAlert.update({ where: { dedupKey: "seo:c" }, data: { status: "RESOLVED" } });
    await prisma().seoAlert.update({ where: { dedupKey: "seo:a" }, data: { detail: "pas du json" } });
    const list = await store.loadOpenAlerts(siteId, ["page_error"]);
    expect(list.map((a) => a.dedupKey).sort()).toEqual(["seo:a", "seo:b"]);
    expect(list.find((a) => a.dedupKey === "seo:a")?.detail).toEqual({});
    expect(list.find((a) => a.dedupKey === "seo:b")?.detail).toEqual({ after: 503, unit: "HTTP" });
    expect(await store.loadOpenAlerts(siteId, [])).toEqual([]);
  });
});
