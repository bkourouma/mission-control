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
/** Dernier jour publié par Google ; le jour évalué est 2 jours avant. */
const LAST = lastGscDay(NOW);
const EVAL_DAY = shiftDays(LAST, -2);

beforeEach(async () => {
  const p = t.db.prisma;
  await p.gscQueryDay.deleteMany();
  await p.gscDay.deleteMany();
  await p.site.deleteMany();
});

/** 70 jours se terminant à `last`, 100 clics / 1000 impressions par jour, sauf `evalClicks` au jour évalué. */
async function seedSeries(siteId: string, evalClicks: number, last = LAST, device = "ALL") {
  const evalDay = shiftDays(last, -2);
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
});
