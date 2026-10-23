import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { shiftDays } from "@/lib/seo/period";
import { EMPTY_EVALUATION, type EvalInput, type OpenAlertRef } from "./eval-types";
import { DEFAULT_SITE_ALERT_SETTINGS, newKeywordsKey, trafficDropKey } from "./types";

/** Évaluateur Search Console contre une VRAIE base SQLite temporaire. Date fixe : jeudi 22/10/2026 (semaine évaluée : 12 → 18/10). */

let t: TestDb;
let gsc: typeof import("./gsc-eval");

beforeAll(async () => {
  t = await openTestDb("mc-alert-gsc-");
  gsc = await import("./gsc-eval");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const NOW = new Date("2026-10-22T12:00:00Z");
const WEEK = "2026-10-12";
const PREV_WEEKS = ["2026-10-05", "2026-09-28", "2026-09-21", "2026-09-14"];

beforeEach(async () => {
  const p = t.db.prisma;
  await p.gscQueryDay.deleteMany();
  await p.gscDay.deleteMany();
  await p.site.deleteMany();
});

/** 7 jours de clics à partir du lundi `monday` (total réparti : tout le total le premier jour, 0 ensuite). */
async function seedWeekClicks(siteId: string, monday: string, total: number, days = 7, device = "ALL") {
  const data = Array.from({ length: days }, (_, i) => ({ siteId, date: shiftDays(monday, i), device, clicks: i === 0 ? total : 0, impressions: total * 10, ctr: 0.1, position: 5 }));
  await t.db.prisma.gscDay.createMany({ data });
}

async function seedQuery(siteId: string, date: string, query: string, impressions: number, position: number) {
  await t.db.prisma.gscQueryDay.create({ data: { siteId, date, query, clicks: 1, impressions, positionSum: position * impressions } });
}

function input(siteId: string, over: Partial<EvalInput> = {}): EvalInput {
  return { site: { id: siteId, name: "Test", domain: "exemple.com" }, settings: { ...DEFAULT_SITE_ALERT_SETTINGS }, rules: [], openAlerts: [], now: NOW, ...over };
}

const openDrop = (siteId: string, weekStart: string, before: unknown): OpenAlertRef => ({
  dedupKey: trafficDropKey({ siteId, weekStart }),
  kind: "traffic_drop",
  subject: "exemple.com",
  detail: { before: before as number },
  ruleId: null,
});

describe("evaluateGscAlerts : données absentes", () => {
  it("aucun jour importé : rien", async () => {
    const site = await seedSite(t);
    expect(await gsc.evaluateGscAlerts(input(site.id))).toEqual(EMPTY_EVALUATION);
  });

  it("semaine pas encore importée (le dimanche manque) : aucun candidat, même avec de bonnes données avant", async () => {
    const site = await seedSite(t);
    for (const w of PREV_WEEKS) await seedWeekClicks(site.id, w, 100);
    await seedWeekClicks(site.id, WEEK, 0, 6); // lundi → samedi seulement
    await seedQuery(site.id, WEEK, "q", 100, 3);
    expect(await gsc.evaluateGscAlerts(input(site.id))).toEqual(EMPTY_EVALUATION);
  });

  it("semaine pas encore importée : les alertes ouvertes de baisse de trafic et de nouveaux mots-clés sont gardées", async () => {
    const site = await seedSite(t);
    for (const w of PREV_WEEKS) await seedWeekClicks(site.id, w, 100);
    await seedWeekClicks(site.id, WEEK, 0, 6); // le dimanche manque
    const drop = openDrop(site.id, PREV_WEEKS[0], 100);
    const keywords: OpenAlertRef = { dedupKey: newKeywordsKey({ siteId: site.id, weekStart: PREV_WEEKS[0] }), kind: "new_keywords", subject: "exemple.com", detail: {}, ruleId: null };
    const r = await gsc.evaluateGscAlerts(input(site.id, { openAlerts: [drop, keywords] }));
    expect(r.candidates).toEqual([]);
    expect([...r.keepKeys].sort()).toEqual([drop.dedupKey, keywords.dedupKey].sort());
    // Aucune donnée du tout : même principe.
    const empty = await seedSite(t, { domain: "vide.com", scopeValue: "vide.com" });
    expect((await gsc.evaluateGscAlerts(input(empty.id, { openAlerts: [openDrop(empty.id, PREV_WEEKS[0], 100)] }))).keepKeys).toEqual([openDrop(empty.id, PREV_WEEKS[0], 100).dedupKey]);
    // Interrupteur éteint : rien n'est gardé, l'enregistrement résout.
    const off = await gsc.evaluateGscAlerts(input(site.id, { openAlerts: [drop, keywords], settings: { ...DEFAULT_SITE_ALERT_SETTINGS, trafficDrop: false } }));
    expect(off.keepKeys).toEqual([keywords.dedupKey]);
    expect(await gsc.evaluateGscAlerts(input(site.id, { openAlerts: [drop], settings: { ...DEFAULT_SITE_ALERT_SETTINGS, enabled: false } }))).toEqual(EMPTY_EVALUATION);
  });

  it("semaine importée mais baisse disparue : l'alerte ouverte est bien résolue (donnée présente, condition fausse)", async () => {
    const site = await seedSite(t);
    for (const w of PREV_WEEKS) await seedWeekClicks(site.id, w, 100);
    await seedWeekClicks(site.id, WEEK, 100);
    const r = await gsc.evaluateGscAlerts(input(site.id, { openAlerts: [openDrop(site.id, PREV_WEEKS[0], 100)] }));
    expect(r.keepKeys).toEqual([]);
  });

  it("les lignes d'un appareil précis ne comptent pas comme données « tous appareils »", async () => {
    const site = await seedSite(t);
    await seedWeekClicks(site.id, WEEK, 5, 7, "MOBILE");
    expect(await gsc.evaluateGscAlerts(input(site.id))).toEqual(EMPTY_EVALUATION);
  });
});

describe("evaluateGscAlerts : baisse de trafic", () => {
  it("baisse au-dessus du seuil : une alerte critique de la semaine, avant = moyenne, après = clics", async () => {
    const site = await seedSite(t);
    for (const w of PREV_WEEKS) await seedWeekClicks(site.id, w, 100);
    await seedWeekClicks(site.id, WEEK, 40);
    const r = await gsc.evaluateGscAlerts(input(site.id));
    expect(r.keepKeys).toEqual([]);
    expect(r.candidates).toHaveLength(1);
    const c = r.candidates[0];
    expect(c).toMatchObject({ kind: "traffic_drop", severity: "critical", subject: "exemple.com", dedupKey: trafficDropKey({ siteId: site.id, weekStart: WEEK }) });
    expect(c.detail).toMatchObject({ before: 100, after: 40, unit: "clic" });
  });

  it("baisse sous le seuil, ou moyenne trop basse : rien", async () => {
    const a = await seedSite(t);
    for (const w of PREV_WEEKS) await seedWeekClicks(a.id, w, 100);
    await seedWeekClicks(a.id, WEEK, 71);
    expect((await gsc.evaluateGscAlerts(input(a.id))).candidates).toEqual([]);

    const b = await seedSite(t, { domain: "b.com", scopeValue: "b.com" });
    for (const w of PREV_WEEKS) await seedWeekClicks(b.id, w, 10);
    await seedWeekClicks(b.id, WEEK, 0);
    expect((await gsc.evaluateGscAlerts(input(b.id))).candidates).toEqual([]);
  });

  it("une seule semaine précédente avec données : rien ; deux : évalué", async () => {
    const a = await seedSite(t);
    await seedWeekClicks(a.id, PREV_WEEKS[0], 100);
    await seedWeekClicks(a.id, WEEK, 0);
    expect((await gsc.evaluateGscAlerts(input(a.id))).candidates).toEqual([]);
    await seedWeekClicks(a.id, PREV_WEEKS[2], 100);
    expect((await gsc.evaluateGscAlerts(input(a.id))).candidates).toHaveLength(1);
  });

  it("alerte d'une semaine précédente : gardée si la baisse persiste, sinon non", async () => {
    const site = await seedSite(t);
    for (const w of PREV_WEEKS) await seedWeekClicks(site.id, w, 100);
    await seedWeekClicks(site.id, WEEK, 50);
    const open = [openDrop(site.id, PREV_WEEKS[0], 70), openDrop(site.id, PREV_WEEKS[1], 90), openDrop(site.id, WEEK, 100)];
    const r = await gsc.evaluateGscAlerts(input(site.id, { openAlerts: open }));
    expect(r.candidates).toHaveLength(1);
    // 50 <= 70 x 0,7 = 49 ? non ; 50 <= 90 x 0,7 = 63 : oui ; la clé de la semaine évaluée est un candidat, pas une clé gardée.
    expect(r.keepKeys).toEqual([open[1].dedupKey]);
  });

  it("idempotent", async () => {
    const site = await seedSite(t);
    for (const w of PREV_WEEKS) await seedWeekClicks(site.id, w, 100);
    await seedWeekClicks(site.id, WEEK, 10);
    expect(await gsc.evaluateGscAlerts(input(site.id))).toEqual(await gsc.evaluateGscAlerts(input(site.id)));
  });

  it("interrupteur éteint : aucun candidat ni clé gardée", async () => {
    const site = await seedSite(t);
    for (const w of PREV_WEEKS) await seedWeekClicks(site.id, w, 100);
    await seedWeekClicks(site.id, WEEK, 10);
    const open = [openDrop(site.id, PREV_WEEKS[0], 100)];
    const r = await gsc.evaluateGscAlerts(input(site.id, { openAlerts: open, settings: { ...DEFAULT_SITE_ALERT_SETTINGS, trafficDrop: false, newKeywords: false } }));
    expect(r).toEqual(EMPTY_EVALUATION);
    const only = await gsc.evaluateGscAlerts(input(site.id, { openAlerts: open, settings: { ...DEFAULT_SITE_ALERT_SETTINGS, trafficDrop: false } }));
    expect(only).toEqual(EMPTY_EVALUATION);
    expect(await gsc.evaluateGscAlerts(input(site.id, { settings: { ...DEFAULT_SITE_ALERT_SETTINGS, enabled: false } }))).toEqual(EMPTY_EVALUATION);
  });
});

describe("evaluateGscAlerts : nouveaux mots-clés", () => {
  const settingsKw = { ...DEFAULT_SITE_ALERT_SETTINGS, trafficDrop: false };

  it("un message par semaine avec les requêtes entrées dans le top 10, triées par impressions", async () => {
    const site = await seedSite(t);
    await seedWeekClicks(site.id, WEEK, 10);
    const prev = PREV_WEEKS[0];
    // Cette semaine : positions moyennes pondérées sur deux jours.
    await seedQuery(site.id, "2026-10-12", "nouvelle requete", 30, 8);
    await seedQuery(site.id, "2026-10-14", "nouvelle requete", 20, 8);
    await seedQuery(site.id, "2026-10-13", "remontee", 100, 9);
    await seedQuery(site.id, prev, "remontee", 50, 15);
    await seedQuery(site.id, "2026-10-13", "deja dans le top", 500, 4);
    await seedQuery(site.id, prev, "deja dans le top", 500, 5);
    await seedQuery(site.id, "2026-10-13", "hors top 10", 500, 12);
    await seedQuery(site.id, "2026-10-13", "peu vue", 9, 2);
    const r = await gsc.evaluateGscAlerts(input(site.id, { settings: settingsKw }));
    expect(r.keepKeys).toEqual([]);
    expect(r.candidates).toHaveLength(1);
    const c = r.candidates[0];
    expect(c).toMatchObject({ kind: "new_keywords", severity: "info", dedupKey: newKeywordsKey({ siteId: site.id, weekStart: WEEK }), title: "2 nouveaux mots-clés dans le top 10 de Google cette semaine" });
    expect(c.detail.items).toEqual([
      { label: "remontee", before: 15, after: 9 },
      { label: "nouvelle requete", before: null, after: 8 },
    ]);
  });

  it("aucune requête nouvelle : rien à créer", async () => {
    const site = await seedSite(t);
    await seedWeekClicks(site.id, WEEK, 10);
    await seedQuery(site.id, "2026-10-13", "hors top 10", 500, 12);
    expect(await gsc.evaluateGscAlerts(input(site.id, { settings: settingsKw }))).toEqual(EMPTY_EVALUATION);
  });

  it("plafonne à 50 requêtes et annonce le total", async () => {
    const site = await seedSite(t);
    await seedWeekClicks(site.id, WEEK, 10);
    await t.db.prisma.gscQueryDay.createMany({
      data: Array.from({ length: 55 }, (_, i) => ({ siteId: site.id, date: "2026-10-13", query: `requete ${i}`, clicks: 1, impressions: 100 + i, positionSum: 3 * (100 + i) })),
    });
    const r = await gsc.evaluateGscAlerts(input(site.id, { settings: settingsKw }));
    expect(r.candidates[0].detail.items).toHaveLength(50);
    expect(r.candidates[0].title).toBe("55 nouveaux mots-clés dans le top 10 de Google cette semaine");
    expect(r.candidates[0].detail.items?.[0].label).toBe("requete 54");
  });

  it("minimum d'impressions réglable, interrupteur éteint", async () => {
    const site = await seedSite(t);
    await seedWeekClicks(site.id, WEEK, 10);
    await seedQuery(site.id, "2026-10-13", "a", 40, 3);
    const strict = await gsc.evaluateGscAlerts(input(site.id, { settings: { ...settingsKw, newKeywordMinImpressions: 41 } }));
    expect(strict).toEqual(EMPTY_EVALUATION);
    const exact = await gsc.evaluateGscAlerts(input(site.id, { settings: { ...settingsKw, newKeywordMinImpressions: 40 } }));
    expect(exact.candidates).toHaveLength(1);
    const off = await gsc.evaluateGscAlerts(input(site.id, { settings: { ...DEFAULT_SITE_ALERT_SETTINGS, trafficDrop: false, newKeywords: false } }));
    expect(off).toEqual(EMPTY_EVALUATION);
  });

  it("ne lit que les données du site évalué", async () => {
    const a = await seedSite(t);
    const b = await seedSite(t, { domain: "b.com", scopeValue: "b.com" });
    await seedWeekClicks(a.id, WEEK, 10);
    await seedQuery(b.id, "2026-10-13", "autre site", 500, 2);
    expect(await gsc.evaluateGscAlerts(input(a.id, { settings: settingsKw }))).toEqual(EMPTY_EVALUATION);
  });
});
