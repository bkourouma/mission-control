import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { shiftDays } from "@/lib/seo/period";
import { EMPTY_EVALUATION, type EvalInput, type OpenAlertRef } from "./eval-types";
import { lastGscDay } from "./gsc-rules";
import { DEFAULT_SITE_ALERT_SETTINGS, trafficAnomalyKey } from "./types";

/** Évaluateur d'anomalies de trafic contre une VRAIE base SQLite temporaire. Lecture seule. */

let t: TestDb;
let anomaly: typeof import("./anomaly-eval");

beforeAll(async () => {
  t = await openTestDb("mc-alert-anomaly-");
  anomaly = await import("./anomaly-eval");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const NOW = new Date("2026-12-05T12:00:00Z");
/** Dernier jour publié par Google (3 décembre) ; quand il est importé, c'est le jour évalué (aucun décalage en plus). */
const LAST = lastGscDay(NOW);
const EVAL_DAY = LAST;

beforeEach(async () => {
  const p = t.db.prisma;
  await p.gscQueryDay.deleteMany();
  await p.gscDay.deleteMany();
  await p.seoSyncRun.deleteMany();
  await p.site.deleteMany();
});

/** 70 jours se terminant à `last`, 100 clics / 1000 impressions par jour, sauf `evalClicks` au jour évalué (`last`). */
async function seedSeries(siteId: string, evalClicks: number, last = LAST, device = "ALL") {
  const evalDay = last;
  const data = Array.from({ length: 70 }, (_, i) => {
    const date = shiftDays(last, -i);
    return { siteId, date, device, clicks: date === evalDay ? evalClicks : 100, impressions: 1000, ctr: 0.1, position: 5 };
  });
  await t.db.prisma.gscDay.createMany({ data });
}

function input(siteId: string, over: Partial<EvalInput> = {}): EvalInput {
  return { site: { id: siteId, name: "Test", domain: "exemple.com" }, settings: { ...DEFAULT_SITE_ALERT_SETTINGS }, rules: [], openAlerts: [], now: NOW, ...over };
}

const openAnomaly = (siteId: string, day: string): OpenAlertRef => ({
  dedupKey: trafficAnomalyKey({ siteId, day, metric: "clicks" }),
  kind: "traffic_anomaly",
  subject: "exemple.com",
  detail: {},
  ruleId: null,
});

describe("evaluateAnomalyAlerts", () => {
  it("aucune donnée : rien", async () => {
    const site = await seedSite(t);
    expect(await anomaly.evaluateAnomalyAlerts(input(site.id))).toEqual(EMPTY_EVALUATION);
  });

  it("chute de 62 % des clics : un candidat traffic_anomaly avec titre, détail et sévérité", async () => {
    const site = await seedSite(t);
    await seedSeries(site.id, 38);
    const res = await anomaly.evaluateAnomalyAlerts(input(site.id));
    expect(res.keepKeys).toEqual([]);
    expect(res.candidates).toHaveLength(1);
    const c = res.candidates[0];
    expect(c.kind).toBe("traffic_anomaly");
    expect(c.dedupKey).toBe(trafficAnomalyKey({ siteId: site.id, day: EVAL_DAY, metric: "clicks" }));
    expect(c.subject).toBe("exemple.com");
    expect(c.severity).toBe("critical");
    expect(c.title).toMatch(/^Variation inhabituelle du trafic : 62 % de clics en moins qu'un \p{L}+ habituel \(/u);
    expect(c.detail).toMatchObject({ before: 100, after: 38, unit: "clics" });
  });

  it("trafic normal : aucun candidat", async () => {
    const site = await seedSite(t);
    await seedSeries(site.id, 100);
    expect((await anomaly.evaluateAnomalyAlerts(input(site.id))).candidates).toEqual([]);
  });

  it("seules les lignes « tous appareils » comptent", async () => {
    const site = await seedSite(t);
    await seedSeries(site.id, 38, LAST, "DESKTOP");
    expect((await anomaly.evaluateAnomalyAlerts(input(site.id))).candidates).toEqual([]);
  });

  it("interrupteur trafficDrop éteint : rien, même avec des alertes ouvertes", async () => {
    const site = await seedSite(t);
    await seedSeries(site.id, 38);
    const res = await anomaly.evaluateAnomalyAlerts(input(site.id, { settings: { ...DEFAULT_SITE_ALERT_SETTINGS, trafficDrop: false }, openAlerts: [openAnomaly(site.id, EVAL_DAY)] }));
    expect(res).toEqual(EMPTY_EVALUATION);
  });

  it("alertes éteintes pour le site : rien", async () => {
    const site = await seedSite(t);
    await seedSeries(site.id, 38);
    expect(await anomaly.evaluateAnomalyAlerts(input(site.id, { settings: { ...DEFAULT_SITE_ALERT_SETTINGS, enabled: false } }))).toEqual(EMPTY_EVALUATION);
  });

  it("alerte ouverte d'un jour antérieur : gardée 7 jours après son jour, puis résolue", async () => {
    const site = await seedSite(t);
    await seedSeries(site.id, 100);
    const recent = openAnomaly(site.id, shiftDays("2026-12-05", -7));
    const old = openAnomaly(site.id, shiftDays("2026-12-05", -8));
    const res = await anomaly.evaluateAnomalyAlerts(input(site.id, { openAlerts: [recent, old] }));
    expect(res.candidates).toEqual([]);
    expect(res.keepKeys).toEqual([recent.dedupKey]);
  });

  it("données non importées récemment : les alertes ouvertes restent ouvertes", async () => {
    const site = await seedSite(t);
    await seedSeries(site.id, 38, shiftDays(LAST, -30));
    const old = openAnomaly(site.id, shiftDays("2026-12-05", -20));
    const res = await anomaly.evaluateAnomalyAlerts(input(site.id, { openAlerts: [old] }));
    expect(res.candidates).toEqual([]);
    expect(res.keepKeys).toEqual([old.dedupKey]);
  });

  it("aucune donnée du tout : les alertes ouvertes restent ouvertes", async () => {
    const site = await seedSite(t);
    const open = openAnomaly(site.id, "2026-12-01");
    expect((await anomaly.evaluateAnomalyAlerts(input(site.id, { openAlerts: [open] }))).keepKeys).toEqual([open.dedupKey]);
  });

  it("l'alerte du jour courant n'est pas dupliquée dans keepKeys", async () => {
    const site = await seedSite(t);
    await seedSeries(site.id, 38);
    const res = await anomaly.evaluateAnomalyAlerts(input(site.id, { openAlerts: [openAnomaly(site.id, EVAL_DAY)] }));
    expect(res.candidates).toHaveLength(1);
    expect(res.keepKeys).toEqual([]);
  });

  it("aujourd'hui est compté à Los Angeles : une alerte ouverte est gardée jusqu'au bout de son 7e jour là-bas", async () => {
    // 5 décembre 03 h UTC = 4 décembre 19 h à Los Angeles. Une alerte du 27 novembre est encore gardée (27 + 7 = 4).
    const now = new Date("2026-12-05T03:00:00Z");
    const site = await seedSite(t);
    await seedSeries(site.id, 100, lastGscDay(now));
    const open = openAnomaly(site.id, "2026-11-27");
    const res = await anomaly.evaluateAnomalyAlerts(input(site.id, { now, openAlerts: [open] }));
    expect(res.candidates).toEqual([]);
    expect(res.keepKeys).toEqual([open.dedupKey]);
  });
});

describe("evaluateAnomalyAlerts : chute totale et jours pas encore publiés", () => {
  /** Série du site arrêtée à `lastPresent` (Google ne renvoie plus aucune ligne ensuite) ; un autre site a ses données jusqu'à LAST. */
  async function seedDrop(lastPresent: string, other = true) {
    const site = await seedSite(t);
    const data = Array.from({ length: 70 }, (_, i) => shiftDays(lastPresent, -i)).map((date) => ({ siteId: site.id, date, device: "ALL", clicks: 100, impressions: 1000, ctr: 0.1, position: 5 }));
    await t.db.prisma.gscDay.createMany({ data });
    if (other) {
      const b = await seedSite(t, { name: "B", domain: "b.com", scopeValue: "b.com" });
      await seedSeries(b.id, 100);
    }
    return site;
  }
  /** Import Search Console du site, lancé à `startedAt`, qui a demandé à Google les jours `from` à `to`. */
  const syncRun = (siteId: string, from: string, to: string, startedAt = NOW, status: "SUCCESS" | "FAILED" = "SUCCESS") =>
    t.db.prisma.seoSyncRun.create({ data: { siteId, source: "GSC", kind: "DAILY", status, rangeFrom: from, rangeTo: to, startedAt, finishedAt: startedAt } });

  const DAY_BEFORE = new Date(NOW.getTime() - 86_400_000);
  /** Deux imports quotidiens réussis (4 et 5 décembre, Los Angeles) ; `secondStatus` = statut de celui du 5. */
  async function twoImports(siteId: string, secondStatus: "SUCCESS" | "FAILED" = "SUCCESS") {
    await syncRun(siteId, shiftDays(LAST, -9), shiftDays(LAST, -1), DAY_BEFORE);
    await syncRun(siteId, shiftDays(LAST, -8), LAST, NOW, secondStatus);
  }

  it("chute à zéro : un jour demandé deux fois à Google sans réponse vaut 0, une alerte critique part (~4 jours après les faits)", async () => {
    const site = await seedDrop(shiftDays(LAST, -6));
    await twoImports(site.id);
    const res = await anomaly.evaluateAnomalyAlerts(input(site.id));
    // Import du 4 : confirme jusqu'au 1er décembre ; import du 5 : jusqu'au 2. Deux confirmations : jusqu'au 1er décembre.
    const day = shiftDays(LAST, -2);
    expect(res.candidates.map((c) => [c.dedupKey, c.severity, c.detail.after])).toEqual([
      [trafficAnomalyKey({ siteId: site.id, day, metric: "clicks" }), "critical", 0],
      [trafficAnomalyKey({ siteId: site.id, day, metric: "impressions" }), "warning", 0],
    ]);
    expect(res.candidates[0].title).toMatch(/^Variation inhabituelle du trafic : 100 % de clics en moins qu'un \p{L}+ habituel \(/u);
  });

  it("un seul import réussi confirmant : rien n'est jugé à zéro", async () => {
    const site = await seedDrop(shiftDays(LAST, -6));
    await syncRun(site.id, shiftDays(LAST, -8), LAST);
    expect((await anomaly.evaluateAnomalyAlerts(input(site.id))).candidates).toEqual([]);
  });

  it("jour pas encore publié : un jour demandé moins de 3 jours après lui n'est pas jugé", async () => {
    const site = await seedDrop(shiftDays(LAST, -1));
    await twoImports(site.id);
    expect((await anomaly.evaluateAnomalyAlerts(input(site.id))).candidates).toEqual([]);
  });

  it("aucun autre site n'a encore le jour (retard de Google, site unique) : rien n'est jugé à zéro", async () => {
    const site = await seedDrop(shiftDays(LAST, -6), false);
    await twoImports(site.id);
    expect((await anomaly.evaluateAnomalyAlerts(input(site.id))).candidates).toEqual([]);
  });

  it("le second import en échec : rien n'est jugé à zéro", async () => {
    const site = await seedDrop(shiftDays(LAST, -6));
    await twoImports(site.id, "FAILED");
    expect((await anomaly.evaluateAnomalyAlerts(input(site.id))).candidates).toEqual([]);
  });
});

describe("evaluateAnomalyAlerts : fenêtre lue", () => {
  it("dernier jour jugeable avec 7 jours de retard : la 8e semaine de référence est lue (pas prise pour 0)", async () => {
    const site = await seedSite(t);
    const day = shiftDays(LAST, -7); // retard maximal avant « données non à jour »
    const lower = [35, 42, 49].map((k) => shiftDays(day, -k));
    const data = Array.from({ length: 80 }, (_, i) => shiftDays(day, -i)).map((date) => ({
      siteId: site.id,
      date,
      device: "ALL",
      clicks: date === day ? 52 : lower.includes(date) ? 60 : 100,
      impressions: 1000,
      ctr: 0.1,
      position: 5,
    }));
    await t.db.prisma.gscDay.createMany({ data });
    // Références : 5 × 100, 3 × 60 et la 8e (63 jours avant LAST) à 100 → médiane 100, chute de 48 % jugée.
    // Lue comme 0, la 8e ferait tomber la médiane à 80 et masquerait la chute.
    const res = await anomaly.evaluateAnomalyAlerts(input(site.id));
    expect(res.candidates.map((c) => [c.dedupKey, c.detail.before, c.detail.after])).toEqual([[trafficAnomalyKey({ siteId: site.id, day, metric: "clicks" }), 100, 52]]);
  });
});
