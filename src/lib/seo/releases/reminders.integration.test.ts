import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AlertSettings } from "@/generated/prisma/client";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

/** Rappels J+7 / J+28 du suivi des mises en ligne contre une VRAIE base SQLite temporaire (migrations réelles). */

let t: TestDb;
let rem: typeof import("@/lib/seo/releases/reminders");
let collectSeoAlerts: typeof import("@/lib/seo/alerts/collect").collectSeoAlerts;

const NOW = new Date("2027-01-20T10:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const ctx = { now: NOW, appUrl: "https://mc.example.com/" };

beforeAll(async () => {
  t = await openTestDb("mc-release-reminders-");
  rem = await import("@/lib/seo/releases/reminders");
  ({ collectSeoAlerts } = await import("@/lib/seo/alerts/collect"));
}, 60_000);
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  const { prisma } = t.db;
  await prisma.alertLog.deleteMany();
  await prisma.seoReleaseCheckup.deleteMany();
  await prisma.seoSiteAlertSettings.deleteMany();
  await prisma.site.deleteMany();
});

const point = (position: number | null, suspect = false) => ({ checkedAt: NOW.toISOString(), position, url: null, suspect });
type Pair = [before: ReturnType<typeof point> | null, after: ReturnType<typeof point> | null];
function data(pairs: Pair[]) {
  const base = (i: number) => ({ keywordId: `k${i}`, device: "desktop", locationCode: 1 });
  return {
    baseline: JSON.stringify({ version: 1, capturedAt: NOW.toISOString(), entries: pairs.map(([p], i) => ({ ...base(i), query: `q${i}`, languageCode: "fr", point: p })) }),
    result: JSON.stringify({ version: 1, evaluatedAt: NOW.toISOString(), gsc: null, entries: pairs.map(([, a], i) => ({ ...base(i), after: a, removed: false })) }),
  };
}

let seq = 0;
async function checkup(siteId: string, over: Record<string, unknown> = {}) {
  seq += 1;
  const d = data([[point(12), point(5)]]);
  return t.db.prisma.seoReleaseCheckup.create({
    data: {
      siteId,
      ref: `pr:a/b#${seq}`,
      repo: "a/b",
      prNumber: seq,
      title: `PR ${seq}`,
      releasedAt: hoursAgo(24 * 8),
      baseline: d.baseline,
      due7At: hoursAgo(24),
      status7: "DONE",
      result7: d.result,
      evaluated7At: hoursAgo(1),
      due28At: new Date(NOW.getTime() + 20 * 86_400_000),
      ...over,
    },
  });
}
const site = (name = "Alpha", over: Record<string, unknown> = {}) => seedSite(t, { name, domain: `${name}.com`, scopeValue: `${name}.com`, ...over });
const journal = (dedupKey: string, status: "SENT" | "FAILED", attempts = 1) =>
  t.db.prisma.alertLog.create({ data: { dedupKey, kind: "seo", text: "x", status, attempts, updatedAt: hoursAgo(0.5) } });
const row = (id: string) => t.db.prisma.seoReleaseCheckup.findUniqueOrThrow({ where: { id } });
const keys = async (over: { now?: Date; since?: Date; enabledSince?: Date } = {}) => (await rem.collectReleaseCheckupReminders({ ...ctx, ...over })).map((a) => a.key);

describe("collectReleaseCheckupReminders", () => {
  it("rappelle J+7 puis J+28, avec un texte sobre et non causal", async () => {
    const s = await site();
    const d = data([
      [point(12), point(5)],
      [point(null), point(40)],
      [point(3), point(9)],
      [point(4), point(4)],
      [point(null), point(null)],
      [point(8), point(2, true)],
      [null, point(1)],
      [point(1), null],
    ]);
    const c = await checkup(s.id, { title: "Refonte\ndes titres", baseline: d.baseline, result7: d.result });
    const [first] = await rem.collectReleaseCheckupReminders(ctx);
    expect(first.key).toBe(`seo:release:${c.id}:7`);
    expect(first.kind).toBe("seo");
    expect(first.text.split("\n")).toEqual([
      "Point J+7 — Alpha : « Refonte des titres »",
      "2 positions en hausse, 1 en baisse, 2 stables ; 1 position à confirmer.",
      "Repère temporel indicatif : corrélation uniquement, jamais preuve de cause à effet",
      `https://mc.example.com/seo/${s.id}/positions/vue-ensemble`,
    ]);

    await journal(first.key, "SENT");
    await t.db.prisma.seoReleaseCheckup.update({ where: { id: c.id }, data: { status28: "INSUFFICIENT", evaluated28At: hoursAgo(0.2) } });
    const next = await rem.collectReleaseCheckupReminders(ctx);
    expect(next.map((a) => a.key)).toEqual([`seo:release:${c.id}:28`]);
    expect(next[0].text).toContain("Point J+28");
    expect(next[0].text).toContain("Données insuffisantes : aucun relevé assez récent.");
  });

  it("est idempotent après envoi et pose notified7At à la date du journal", async () => {
    const c = await checkup((await site()).id);
    expect(await keys()).toEqual([`seo:release:${c.id}:7`]);
    expect((await row(c.id)).notified7At).toBeNull();
    await journal(`seo:release:${c.id}:7`, "SENT");
    expect(await keys()).toEqual([]);
    expect(await keys()).toEqual([]);
    expect((await row(c.id)).notified7At).toEqual(hoursAgo(0.5));
    expect((await row(c.id)).notified28At).toBeNull();
  });

  it("un envoi échoué reste candidat, jusqu'à l'abandon du moteur", async () => {
    const c = await checkup((await site()).id);
    await journal(`seo:release:${c.id}:7`, "FAILED");
    expect(await keys()).toEqual([`seo:release:${c.id}:7`]);
    expect((await row(c.id)).notified7At).toBeNull();
    await t.db.prisma.alertLog.updateMany({ data: { attempts: 3 } });
    expect(await keys()).toEqual([]);
  });

  it("plafonne à 3 par site et 5 au total, après exclusion des envoyés", async () => {
    const a = await site("Alpha");
    const b = await site("Beta");
    for (let i = 0; i < 10; i++) await checkup(a.id, { evaluated7At: hoursAgo(5) });
    for (let i = 0; i < 10; i++) await checkup(b.id, { evaluated7At: hoursAgo(4) });
    const first = await rem.collectReleaseCheckupReminders(ctx);
    expect(first).toHaveLength(5);
    expect(first.filter((x) => x.text.includes("Alpha"))).toHaveLength(3);
    expect(first.filter((x) => x.text.includes("Beta"))).toHaveLength(2);
    for (const x of first) await journal(x.key, "SENT");
    const second = await keys();
    expect(second).toHaveLength(5);
    expect(second.some((k) => first.some((x) => x.key === k))).toBe(false);
  });

  it("ignore les évaluations anciennes, antérieures à since ou non faites", async () => {
    const s = await site();
    await checkup(s.id, { evaluated7At: hoursAgo(24 * 8) });
    await checkup(s.id, { status7: "PENDING", evaluated7At: null });
    const recent = await checkup(s.id, { evaluated7At: hoursAgo(24 * 2) });
    expect(await keys()).toEqual([`seo:release:${recent.id}:7`]);
    expect(await keys({ since: hoursAgo(12) })).toEqual([]);
  });

  it("exclut les sites archivés et ceux aux alertes désactivées", async () => {
    const ok = await site("Alpha");
    const archived = await site("Archive", { archivedAt: new Date("2026-01-01") });
    const off = await site("Eteint");
    await t.db.prisma.seoSiteAlertSettings.create({ data: { siteId: off.id, enabled: false } });
    const kept = await checkup(ok.id);
    await checkup(archived.id);
    await checkup(off.id);
    expect(await keys()).toEqual([`seo:release:${kept.id}:7`]);
  });

  it("est inclus dans collectSeoAlerts seulement si alertSeo est actif", async () => {
    const c = await checkup((await site()).id);
    const on = await collectSeoAlerts({ alertSeo: true } as AlertSettings, ctx);
    expect(on.map((a) => a.key)).toContain(`seo:release:${c.id}:7`);
    expect(await collectSeoAlerts({ alertSeo: false } as AlertSettings, ctx)).toEqual([]);
  });
});

describe("fenêtre des rappels et annulation", () => {
  const engine = { since: hoursAgo(12), enabledSince: hoursAgo(24 * 30) };

  it("point évalué pendant une panne de plus de 12 h : rappelé jusqu'à 7 jours, une seule fois, jamais avant l'activation", async () => {
    const s = await site();
    const c = await checkup(s.id, { evaluated7At: hoursAgo(24 * 3) });
    await checkup(s.id, { evaluated7At: hoursAgo(24 * 8) });
    expect(await keys(engine)).toEqual([`seo:release:${c.id}:7`]);
    expect(await keys({ since: hoursAgo(12), enabledSince: hoursAgo(24 * 2) })).toEqual([]);
    const viaEngine = await collectSeoAlerts({ alertSeo: true, enabledSince: engine.enabledSince } as AlertSettings, { now: NOW, appUrl: ctx.appUrl, since: engine.since });
    expect(viaEngine.map((a) => a.key)).toContain(`seo:release:${c.id}:7`);
    await journal(`seo:release:${c.id}:7`, "SENT");
    expect(await keys(engine)).toEqual([]);
  });

  it("les plafonds tiennent sur la fenêtre élargie (3 par site, 5 par passage)", async () => {
    for (const name of ["Un", "Deux"]) {
      const s = await site(name);
      for (let i = 0; i < 5; i++) await checkup(s.id, { evaluated7At: hoursAgo(24 * 3) });
    }
    expect(await keys(engine)).toHaveLength(5);
  });

  it("premier démarrage : une PR fusionnée avant l'activation du suivi ne donne aucun rappel", async () => {
    const s = await site();
    await t.db.prisma.seoReleaseActivation.deleteMany();
    await t.db.prisma.seoChartAnnotation.create({
      data: { siteId: s.id, date: "2027-01-05", type: "deploy", source: "autopilot", label: "PR n°1 : Ancienne", ref: "pr:a/b#1", detail: JSON.stringify({ mergedAt: "2027-01-05T00:00:00.000Z", pages: ["/x"] }) },
    });
    const { runReleaseCheckupsTick } = await import("@/lib/seo/releases/checkups");
    expect(await runReleaseCheckupsTick(NOW)).toEqual({ created: 0, evaluated: 0, errors: 0 });
    expect(await keys(engine)).toEqual([]);
  });

  it("mise en ligne annulée après l'évaluation : plus de rappel", async () => {
    const s = await site();
    const c = await checkup(s.id);
    await t.db.prisma.seoRecommendation.create({
      data: { siteId: s.id, source: "AGENT", fingerprint: "f-annulee", title: "x", kind: "CODE", status: "ROLLED_BACK", prNumber: c.prNumber, prUrl: `https://github.com/a/b/pull/${c.prNumber}` },
    });
    expect(await keys(engine)).toEqual([]);
  });
});

describe("données insuffisantes : le motif est dit", () => {
  it("une référence existe : il manque un relevé assez récent", () => {
    const d = data([[point(12), null]]);
    expect(rem.releaseSummary("INSUFFICIENT", d.baseline, null)).toBe("Données insuffisantes : aucun relevé assez récent.");
  });
  it("aucune entrée n'a de référence : aucune position avant la mise en ligne", () => {
    const d = data([[null, point(3)], [null, null]]);
    expect(rem.releaseSummary("INSUFFICIENT", d.baseline, d.result)).toBe("Données insuffisantes : aucune position de référence avant la mise en ligne.");
  });
});
