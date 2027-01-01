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

  it("gèle strictement une alerte résolue à la main (ne rouvre pas, ne modifie ni contenu ni lastSeenAt)", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a")], keepKeys: [], now: T0 });
    await prisma().seoAlert.update({ where: { dedupKey: "seo:a" }, data: { status: "RESOLVED", resolvedAt: T0, autoResolved: false } });
    const r = await store.reconcileAlerts({
      siteId,
      kinds: ["page_error"],
      candidates: [cand("seo:a", { title: "Frais", severity: "critical", detail: { after: 500 } })],
      keepKeys: [],
      now: T1,
    });
    expect(r).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });
    const a = await find("seo:a");
    expect(a).toMatchObject({ status: "RESOLVED", autoResolved: false, title: "Titre seo:a", severity: "warning" });
    expect(a.lastSeenAt).toEqual(T0);
    expect(a.resolvedAt).toEqual(T0);
    expect(JSON.parse(a.detail)).toEqual({ after: 503, unit: "HTTP" });
  });

  it("scénario réel (21/12 → résolu manuellement 23/12 → tick 28/12 00:00Z) : lastSeenAt reste gelé via candidats et keepKeys", async () => {
    const dec21 = new Date("2026-12-21T06:00:00.000Z");
    const dec23 = new Date("2026-12-23T14:30:00.000Z");
    const dec28 = new Date("2026-12-28T00:00:00.000Z");
    await store.reconcileAlerts({
      siteId,
      kinds: ["position_drop"],
      candidates: [cand("seo:position_drop:s:k1:mobile:2026-12-21", { kind: "position_drop", title: "Chute initiale" })],
      keepKeys: [],
      now: dec21,
    });
    await prisma().seoAlert.update({
      where: { dedupKey: "seo:position_drop:s:k1:mobile:2026-12-21" },
      data: { status: "RESOLVED", resolvedAt: dec23, autoResolved: false },
    });

    // Passage du 28/12 avec le même candidat : ligne strictement intacte.
    const r1 = await store.reconcileAlerts({
      siteId,
      kinds: ["position_drop"],
      candidates: [cand("seo:position_drop:s:k1:mobile:2026-12-21", { kind: "position_drop", title: "Chute rafraîchie" })],
      keepKeys: [],
      now: dec28,
    });
    expect(r1).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });
    const afterCandidate = await find("seo:position_drop:s:k1:mobile:2026-12-21");
    expect(afterCandidate.lastSeenAt).toEqual(dec21);
    expect(afterCandidate.resolvedAt).toEqual(dec23);
    expect(afterCandidate.status).toBe("RESOLVED");
    expect(afterCandidate.title).toBe("Chute initiale");

    // Passage du 28/12 avec la clé dans keepKeys : ne réactive ni ne rajeunit jamais une alerte RESOLVED.
    const r2 = await store.reconcileAlerts({
      siteId,
      kinds: ["position_drop"],
      candidates: [],
      keepKeys: ["seo:position_drop:s:k1:mobile:2026-12-21"],
      now: dec28,
    });
    expect(r2).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });
    const afterKeep = await find("seo:position_drop:s:k1:mobile:2026-12-21");
    expect(afterKeep.lastSeenAt).toEqual(dec21);
    expect(afterKeep.status).toBe("RESOLVED");
  });

  it("garde les clés de keepKeys ouvertes et rafraîchit seulement lastSeenAt", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:a", { title: "Avant" })], keepKeys: [], now: T0 });
    const r = await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [], keepKeys: ["seo:a"], now: T1 });
    expect(r).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });
    const a = await find("seo:a");
    expect(a).toMatchObject({ status: "OPEN", title: "Avant" });
    expect(a.lastSeenAt).toEqual(T1);
  });

  it("keepKeys avec keepCurrent : met à jour detail.current et lastSeenAt sans falsifier firstSeenAt, title, before, after ni beforeWeek", async () => {
    const key = "seo:position_drop:s1:k1:mobile:2026-10-12";
    await store.reconcileAlerts({
      siteId,
      kinds: ["position_drop"],
      candidates: [
        cand(key, {
          kind: "position_drop",
          title: "Titre initial",
          detail: { before: 4, after: 18, beforeWeek: "2026-10-05", weekStart: "2026-10-12", unit: "place" },
        }),
      ],
      keepKeys: [],
      now: T0,
    });
    const r = await store.reconcileAlerts({
      siteId,
      kinds: ["position_drop"],
      candidates: [],
      keepKeys: [key],
      keepCurrent: { [key]: 22 },
      now: T1,
    });
    expect(r).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });
    const row = await find(key);
    expect(row.firstSeenAt).toEqual(T0);
    expect(row.lastSeenAt).toEqual(T1);
    expect(row.title).toBe("Titre initial");
    expect(JSON.parse(row.detail)).toEqual({
      before: 4,
      after: 18,
      current: 22,
      beforeWeek: "2026-10-05",
      weekStart: "2026-10-12",
      unit: "place",
    });
  });

  it("anti-oscillation : une alerte auto-résolue ne se rouvre pas sur un candidat SUSPECT / non confirmé", async () => {
    const key = "seo:position_drop:s1:k1:mobile:2026-12-21";
    await store.reconcileAlerts({ siteId, kinds: ["position_drop"], candidates: [cand(key, { kind: "position_drop" })], keepKeys: [], now: T0 });
    await store.reconcileAlerts({ siteId, kinds: ["position_drop"], candidates: [], keepKeys: [], now: T1 });
    expect(await find(key)).toMatchObject({ status: "RESOLVED", autoResolved: true });

    // Candidat non confirmé (SUSPECT / chute brutale isolée) : pas de réouverture.
    const blocked = await store.reconcileAlerts({
      siteId,
      kinds: ["position_drop"],
      candidates: [cand(key, { kind: "position_drop", unconfirmed: true })],
      keepKeys: [],
      now: T2,
    });
    expect(blocked).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });
    expect(await find(key)).toMatchObject({ status: "RESOLVED", autoResolved: true });

    // Candidat confirmé (unconfirmed absent/false) : réouverture autorisée.
    const reopened = await store.reconcileAlerts({
      siteId,
      kinds: ["position_drop"],
      candidates: [cand(key, { kind: "position_drop" })],
      keepKeys: [],
      now: T2,
    });
    expect(reopened).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 1 });
    expect(await find(key)).toMatchObject({ status: "OPEN", autoResolved: false });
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

describe("réarmement après un retour constaté (alerte « Page importante non indexée »)", () => {
  const KEY = "seo:page_not_indexed:r1";
  const REENTRY = { title: "Page de nouveau exclue", detail: { page: "https://exemple.com/", reentry: true as const } };
  const base = (over: Partial<AlertCandidate> = {}) => cand(KEY, { kind: "page_not_indexed", title: "Page exclue", detail: { page: "https://exemple.com/" }, reentry: REENTRY, ...over });
  const reconcile = (o: { candidates?: AlertCandidate[]; returnedKeys?: string[]; now: Date }) =>
    store.reconcileAlerts({ siteId, kinds: ["page_not_indexed"], candidates: o.candidates ?? [], keepKeys: [], returnedKeys: o.returnedKeys, now: o.now });
  beforeEach(async () => {
    await prisma().alertLog.deleteMany();
  });
  const sentLogs = async (id: string) => {
    for (const key of [KEY, `seomail:${id}`]) await prisma().alertLog.create({ data: { dedupKey: key, kind: "seo", text: "x", status: "SENT" } });
  };

  it("vue revenue puis de nouveau là : rouverte, notifiedAt effacé, firstSeenAt remis, journaux archivés ; deuxième passage sans effet", async () => {
    await reconcile({ candidates: [base()], now: T0 });
    const row = await find(KEY);
    await prisma().seoAlert.update({ where: { id: row.id }, data: { notifiedAt: T0 } });
    await sentLogs(row.id);
    const logDates = { createdAt: new Date("2026-10-22T08:05:00Z"), updatedAt: new Date("2026-10-22T08:06:00Z") };
    await prisma().alertLog.updateMany({ data: { createdAt: logDates.createdAt, updatedAt: logDates.updatedAt } });

    expect(await reconcile({ returnedKeys: [KEY], now: T1 })).toEqual({ created: 0, updated: 0, resolved: 1, reopened: 0 });
    expect(JSON.parse((await find(KEY)).detail).returnedToIndex).toBe(true);
    expect(await reconcile({ returnedKeys: [KEY], now: T1 })).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 0 });

    const r = await reconcile({ candidates: [base()], now: T2 });
    expect(r).toEqual({ created: 0, updated: 0, resolved: 0, reopened: 1 });
    const after = await find(KEY);
    expect(after).toMatchObject({ status: "OPEN", autoResolved: false, resolvedAt: null, notifiedAt: null, title: "Page de nouveau exclue" });
    expect(after.firstSeenAt).toEqual(T2);
    expect(JSON.parse(after.detail)).toEqual({ page: "https://exemple.com/", reentry: true });
    const keys = (await prisma().alertLog.findMany()).map((l) => l.dedupKey).sort();
    expect(keys).toEqual([`${KEY}#${T0.getTime()}`, `seomail:${row.id}#${T0.getTime()}`].sort());
    // Les journaux archivés gardent leurs dates et leur statut d'origine.
    for (const l of await prisma().alertLog.findMany()) {
      expect(l.updatedAt).toEqual(logDates.updatedAt);
      expect(l.createdAt).toEqual(logDates.createdAt);
      expect(l.status).toBe("SENT");
    }

    expect(await reconcile({ candidates: [base()], now: T2 })).toEqual({ created: 0, updated: 1, resolved: 0, reopened: 0 });
    expect((await find(KEY)).firstSeenAt).toEqual(T2);
    expect(await prisma().alertLog.count()).toBe(2);
  });

  it("clé d'archive déjà prise (même début d'épisode) : suffixe, la transaction n'échoue pas", async () => {
    await reconcile({ candidates: [base()], now: T0 });
    const row = await find(KEY);
    await prisma().alertLog.create({ data: { dedupKey: `${KEY}#${T0.getTime()}`, kind: "seo", text: "ancien", status: "SENT" } });
    await sentLogs(row.id);
    await reconcile({ returnedKeys: [KEY], now: T1 });
    await expect(reconcile({ candidates: [base()], now: T2 })).resolves.toMatchObject({ reopened: 1 });
    expect(await prisma().alertLog.count({ where: { dedupKey: `${KEY}#${T0.getTime()}-2` } })).toBe(1);
    expect(await find(KEY)).toMatchObject({ status: "OPEN", notifiedAt: null });
  });

  it("résolue sans retour constaté : rouverte comme avant, notifiedAt gardé, rien archivé", async () => {
    await reconcile({ candidates: [base()], now: T0 });
    const row = await find(KEY);
    await prisma().seoAlert.update({ where: { id: row.id }, data: { notifiedAt: T0 } });
    await sentLogs(row.id);
    await reconcile({ now: T1 });
    expect(await reconcile({ candidates: [base()], now: T2 })).toMatchObject({ reopened: 1 });
    const after = await find(KEY);
    expect(after).toMatchObject({ status: "OPEN", notifiedAt: T0, title: "Page exclue" });
    expect(after.firstSeenAt).toEqual(T0);
    expect(await prisma().alertLog.count({ where: { dedupKey: { contains: "#" } } })).toBe(0);
  });

  it("résolue à la main : jamais marquée ni rouverte", async () => {
    await reconcile({ candidates: [base()], now: T0 });
    await prisma().seoAlert.update({ where: { dedupKey: KEY }, data: { status: "RESOLVED", resolvedAt: T0, autoResolved: false } });
    await reconcile({ returnedKeys: [KEY], now: T1 });
    expect(JSON.parse((await find(KEY)).detail).returnedToIndex).toBeUndefined();
    await reconcile({ candidates: [base()], now: T2 });
    expect(await find(KEY)).toMatchObject({ status: "RESOLVED", autoResolved: false });
  });

  it("un autre type d'alerte (sans reentry) : réouverture inchangée, notifiedAt gardé", async () => {
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:pe")], keepKeys: [], returnedKeys: ["seo:pe"], now: T0 });
    await prisma().seoAlert.update({ where: { dedupKey: "seo:pe" }, data: { notifiedAt: T0 } });
    await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [], keepKeys: [], returnedKeys: ["seo:pe"], now: T1 });
    expect(await store.reconcileAlerts({ siteId, kinds: ["page_error"], candidates: [cand("seo:pe")], keepKeys: [], now: T2 })).toMatchObject({ reopened: 1 });
    const after = await find("seo:pe");
    expect(after).toMatchObject({ status: "OPEN", notifiedAt: T0 });
    expect(after.firstSeenAt).toEqual(T0);
  });
});

describe("aggravation d'une alerte ouverte (escalate)", () => {
  const SOIR = new Date("2026-11-09T22:00:00Z");
  const NUIT = new Date("2026-11-10T00:15:00Z");

  it("déjà partie dans un message groupé il y a moins de 12 h : un nouveau message part quand même, les voisines ne repartent pas", async () => {
    const { collectSeoAlerts } = await import("./collect");
    const collecte = (now: Date) => collectSeoAlerts({ alertSeo: true } as never, { now, appUrl: "http://app" });
    const mk = (i: number, over: Partial<AlertCandidate> = {}) => cand(`seo:position_drop:${siteId}:k${i}:mobile:2026-11-09`, { kind: "position_drop", ...over });
    // Sans récapitulatif hebdomadaire, une alerte « à surveiller » part tout de suite.
    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId, weeklyDigest: false } });
    const all = Array.from({ length: 8 }, (_, i) => mk(i));
    await store.reconcileAlerts({ siteId, kinds: ["position_drop"], candidates: all, keepKeys: [], now: SOIR });
    const first = await collecte(SOIR);
    expect(first).toHaveLength(6);
    for (const m of first) await t.db.prisma.alertLog.create({ data: { dedupKey: m.key, kind: "seo", text: "x", status: "SENT", attempts: 1, updatedAt: SOIR } });
    // Annoncées aussi par e-mail, dans la ligne de débordement.
    await t.db.prisma.alertLog.create({ data: { dedupKey: first.find((m) => m.key.startsWith("seo:more:"))!.key.replace("seo:more:", "seomail:more:"), kind: "seo-email", text: "x", status: "SENT", attempts: 1, updatedAt: SOIR } });
    const grouped = first.find((m) => m.key.startsWith("seo:more:"))!;
    const inGroup = await t.db.prisma.seoAlert.findFirstOrThrow({ where: { id: grouped.key.split(":")[3]!.split(".")[0] } });

    const worse = all.map((c) => (c.dedupKey === inGroup.dedupKey ? { ...c, severity: "critical" as const, escalate: true } : c));
    await store.reconcileAlerts({ siteId, kinds: ["position_drop"], candidates: worse, keepKeys: [], now: NUIT });
    expect((await collecte(NUIT)).map((m) => m.key)).toEqual([inGroup.dedupKey]);
    expect(await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: inGroup.id } })).toMatchObject({ severity: "critical", status: "OPEN", notifiedAt: null, firstSeenAt: NUIT });
    // La date d'origine et la date de la première annonce sont gardées dans le détail.
    expect(JSON.parse((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: inGroup.id } })).detail)).toMatchObject({ appearedAt: SOIR.toISOString(), announcedAt: SOIR.toISOString(), mailedAt: SOIR.toISOString() });

    // Même constat au passage suivant : l'alerte est déjà critique, rien n'est réarmé.
    await store.reconcileAlerts({ siteId, kinds: ["position_drop"], candidates: worse, keepKeys: [], now: new Date(NUIT.getTime() + 600_000) });
    expect((await t.db.prisma.seoAlert.findUniqueOrThrow({ where: { id: inGroup.id } })).firstSeenAt).toEqual(NUIT);
  });

  it("résolue à la main : jamais rouverte par une aggravation", async () => {
    const c = cand(`seo:position_drop:${siteId}:k:mobile:2026-11-09`, { kind: "position_drop" });
    await store.reconcileAlerts({ siteId, kinds: ["position_drop"], candidates: [c], keepKeys: [], now: SOIR });
    await t.db.prisma.seoAlert.updateMany({ where: { siteId }, data: { status: "RESOLVED", autoResolved: false, resolvedAt: SOIR } });
    await store.reconcileAlerts({ siteId, kinds: ["position_drop"], candidates: [{ ...c, severity: "critical", escalate: true }], keepKeys: [], now: NUIT });
    expect(await t.db.prisma.seoAlert.findFirstOrThrow({ where: { siteId } })).toMatchObject({ status: "RESOLVED", severity: "warning" });
  });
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
