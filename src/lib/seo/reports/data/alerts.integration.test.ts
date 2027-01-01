import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataBlock } from "../types";
import type { AlertItem } from "./alerts";
import type { ResolveContext, ResolvedBlock } from "./types";

/**
 * Blocs « Alertes » contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : septembre 2026 ; précédente : 2 août → 31 août. Les instants sont à midi (heure locale).
 */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./alerts");
let common: typeof import("./common");

const PERIOD = { start: "2026-09-01", end: "2026-09-30" };
const at = (month: number, day: number) => new Date(2026, month - 1, day, 12, 0, 0);
const ctxOf = (siteId: string): ResolveContext => ({ siteId, period: PERIOD, now: at(10, 5) });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-alerts-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mod = await import("./alerts");
  common = await import("./common");
  for (const id of ["A", "B", "C"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });
  let n = 0;
  const alert = (siteId: string, kind: string, severity: string, status: string, firstSeenAt: Date, resolvedAt: Date | null = null) =>
    db.prisma.seoAlert.create({ data: { siteId, kind, severity, status, dedupKey: `k${n++}`, subject: "s", title: "t", detail: '{"secret":"X"}', firstSeenAt, lastSeenAt: firstSeenAt, resolvedAt } });
  await alert("A", "page_error", "critical", "OPEN", at(9, 10));
  await alert("A", "position_drop", "warning", "SEEN", at(9, 12));
  await alert("A", "traffic_drop", "critical", "RESOLVED", at(9, 5), at(9, 20));
  await alert("A", "page_error", "warning", "RESOLVED", at(8, 20), at(9, 3));
  await alert("A", "digest", "info", "OPEN", at(9, 15)); // jamais comptée
  await alert("A", "leave_top10", "warning", "OPEN", at(8, 25));
  await alert("A", "new_keywords", "info", "RESOLVED", at(8, 10), at(8, 15));
  // Un autre site, avec beaucoup d'alertes : ne doit jamais apparaître chez A.
  for (let i = 0; i < 5; i++) await alert("B", "page_error", "critical", "OPEN", at(9, 11 + i));
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const metric = (measure: string, compare = true): DataBlock => ({ type: "metric", id: "m", source: "alerts", period: "report", measure, compare });
const asType = <T extends ResolvedBlock["type"]>(b: ResolvedBlock, type: T) => {
  expect(b.type).toBe(type);
  return b as Extract<ResolvedBlock, { type: T }>;
};

describe("alertes : nombres", () => {
  it("count, open et resolved avec comparaison", async () => {
    const count = asType(await mod.resolveAlertsBlock(metric("count"), ctxOf("A")), "metric");
    expect([count.value, count.previous, count.change?.direction]).toEqual([3, 3, "flat"]);
    expect(count.previousPeriod).toEqual({ start: "2026-08-02", end: "2026-08-31" });
    const open = asType(await mod.resolveAlertsBlock(metric("open"), ctxOf("A")), "metric");
    expect([open.value, open.previous, open.change?.good]).toEqual([3, 2, false]); // plus d'alertes ouvertes : mauvais
    const resolved = asType(await mod.resolveAlertsBlock(metric("resolved"), ctxOf("A")), "metric");
    expect([resolved.value, resolved.previous, resolved.change?.pct, resolved.change?.good]).toEqual([2, 1, 1, true]);
  });

  it("sans comparaison demandée : pas de période précédente", async () => {
    const m = asType(await mod.resolveAlertsBlock(metric("count", false), ctxOf("A")), "metric");
    expect([m.previous, m.change, m.previousPeriod]).toEqual([null, null, null]);
  });

  it("aucune alerte : zéro réel, sans note", async () => {
    const m = asType(await mod.resolveAlertsBlock(metric("count"), ctxOf("C")), "metric");
    expect([m.value, m.previous, m.note]).toEqual([0, 0, null]);
  });

  it("période propre au bloc (7 derniers jours du rapport)", async () => {
    const m = asType(await mod.resolveAlertsBlock({ ...metric("count", false), period: "last_7_days" } as DataBlock, ctxOf("A")), "metric");
    expect(m.period).toEqual({ start: "2026-09-24", end: "2026-09-30" });
    expect(m.value).toBe(0);
  });
});

describe("alertes : date d'apparition", () => {
  it("alerte réarmée en octobre : comptée en août, à sa date d'origine comme sur la carte, et ouverte fin septembre", async () => {
    await db.prisma.site.create({ data: { id: "D", name: "D", domain: "D.com", scopeValue: "D.com" } });
    await db.prisma.seoAlert.create({
      data: { siteId: "D", kind: "position_drop", severity: "critical", status: "OPEN", dedupKey: "rearmee", subject: "s", title: "t", detail: JSON.stringify({ appearedAt: at(8, 20).toISOString() }), firstSeenAt: at(10, 3), lastSeenAt: at(10, 3) },
    });
    const count = asType(await mod.resolveAlertsBlock(metric("count"), ctxOf("D")), "metric");
    expect([count.value, count.previous]).toEqual([0, 1]);
    const open = asType(await mod.resolveAlertsBlock(metric("open"), ctxOf("D")), "metric");
    expect([open.value, open.previous]).toEqual([1, 1]);
  });
});

describe("alertes : courbe, tableau, barres, anneau", () => {
  it("courbe quotidienne avec la période précédente", async () => {
    const block: DataBlock = { type: "line", id: "l", source: "alerts", period: "report", measures: ["count", "open"], compare: true };
    const line = asType(await mod.resolveAlertsBlock(block, ctxOf("A")), "line");
    expect(line.series).toHaveLength(2);
    const [count, open] = line.series;
    expect(count.points).toHaveLength(30);
    expect(count.points.find((p) => p.date === "2026-09-10")?.value).toBe(1);
    expect(count.points.find((p) => p.date === "2026-09-11")?.value).toBe(0);
    expect(count.previousPoints).toHaveLength(30);
    expect(count.previousPoints?.find((p) => p.date === "2026-08-20")?.value).toBe(1);
    expect(open.points.find((p) => p.date === "2026-09-01")?.value).toBe(2); // a4 (résolue le 3) et a6
    expect(open.points.find((p) => p.date === "2026-09-30")?.value).toBe(3);
    expect(line.note).toBeNull();
  });

  it("tableau par type : trié sur la mesure choisie, limité, groupes à zéro écartés", async () => {
    const block: DataBlock = { type: "table", id: "t", source: "alerts", period: "report", dimension: "kind", measures: ["count", "resolved"], sortBy: "resolved", sortDir: "desc", limit: 2 };
    const t = asType(await mod.resolveAlertsBlock(block, ctxOf("A")), "table");
    expect(t.dimension).toEqual({ id: "kind", label: "Type" });
    expect(t.columns.map((c) => c.measure)).toEqual(["count", "resolved"]);
    expect(t.rows).toEqual([
      { label: "Baisse du trafic", values: [1, 1] },
      { label: "Page importante en erreur", values: [1, 1] },
    ]);
    const all = asType(await mod.resolveAlertsBlock({ ...block, limit: 50 }, ctxOf("A")), "table");
    expect(all.rows.map((r) => r.label)).not.toContain("Récapitulatif hebdomadaire");
    expect(all.rows.map((r) => r.label)).not.toContain("Sortie du top 10"); // 0 apparue, 0 résolue dans la période
  });

  it("tableau par jour : une ligne par jour où il s'est passé quelque chose", async () => {
    const block: DataBlock = { type: "table", id: "t", source: "alerts", period: "report", dimension: "date", measures: ["count"], sortDir: "desc", limit: 50 };
    const t = asType(await mod.resolveAlertsBlock(block, ctxOf("A")), "table");
    expect(t.rows.map((r) => r.label).sort()).toEqual(['10 sept. 2026', '12 sept. 2026', '5 sept. 2026']);
    expect(t.rows[0].values[0]).toBe(1);
  });

  it("barres par sévérité : les plus grandes valeurs d'abord, sans « Autres »", async () => {
    const block: DataBlock = { type: "bar", id: "b", source: "alerts", period: "report", measure: "count", dimension: "severity", limit: 1 };
    const bar = asType(await mod.resolveAlertsBlock(block, ctxOf("A")), "bar");
    expect(bar.items).toEqual([{ label: "Critique", value: 2 }]);
  });

  it("anneau par type avec « Autres »", async () => {
    const block: DataBlock = { type: "donut", id: "d", source: "alerts", period: "report", measure: "count", dimension: "kind", limit: 2 };
    const d = asType(await mod.resolveAlertsBlock(block, ctxOf("A")), "donut");
    expect(d.items).toEqual([
      { label: "Baisse du trafic", value: 1 },
      { label: "Autres", value: 2 },
    ]);
    expect(d.total).toBe(3);
  });

  it("répartition par statut avec les libellés du contrat", async () => {
    const block: DataBlock = { type: "donut", id: "d", source: "alerts", period: "report", measure: "count", dimension: "status", limit: 6 };
    const d = asType(await mod.resolveAlertsBlock(block, ctxOf("A")), "donut");
    expect(d.items.map((i) => i.label).sort()).toEqual(["Ouverte", "Résolue", "Vue"]);
  });

  it("état sans donnée : forme complète, liste vide et note", async () => {
    const table = asType(await mod.resolveAlertsBlock({ type: "table", id: "t", source: "alerts", period: "report", dimension: "kind", measures: ["count"], sortDir: "desc", limit: 5 }, ctxOf("C")), "table");
    const bar = asType(await mod.resolveAlertsBlock({ type: "bar", id: "b", source: "alerts", period: "report", measure: "count", dimension: "kind", limit: 5 }, ctxOf("C")), "bar");
    const donut = asType(await mod.resolveAlertsBlock({ type: "donut", id: "d", source: "alerts", period: "report", measure: "count", dimension: "kind", limit: 5 }, ctxOf("C")), "donut");
    expect([table.rows, bar.items, donut.items]).toEqual([[], [], []]);
    expect([table.note, bar.note, donut.note]).toEqual(Array(3).fill("Aucune alerte sur cette période."));
    expect(donut.total).toBe(0);
    const line = asType(await mod.resolveAlertsBlock({ type: "line", id: "l", source: "alerts", period: "report", measures: ["count"], compare: false }, ctxOf("C")), "line");
    expect(line.note).toBe("Aucune alerte sur cette période.");
    expect(line.series[0].points).toHaveLength(30);
  });

  it("isolation : les alertes d'un autre site n'apparaissent jamais", async () => {
    const m = asType(await mod.resolveAlertsBlock(metric("count"), ctxOf("A")), "metric");
    expect(m.value).toBe(3); // B en a 5 en septembre
    const b = asType(await mod.resolveAlertsBlock(metric("count"), ctxOf("B")), "metric");
    expect(b.value).toBe(5);
  });

  it("le contenu de `detail` ne sort jamais", async () => {
    const r = await mod.resolveAlertsBlock({ type: "table", id: "t", source: "alerts", period: "report", dimension: "kind", measures: ["count"], sortDir: "desc", limit: 20 }, ctxOf("A"));
    expect(JSON.stringify(r)).not.toContain("secret");
  });
});

describe("alertes : fonctions pures", () => {
  const item = (o: Partial<AlertItem>): AlertItem => ({ kind: "page_error", severity: "warning", status: "OPEN", appearedAt: at(9, 10), resolvedAt: null, ...o });
  const w = () => common.windowOf(PERIOD);

  it("alerte résolue sans date : ni ouverte ni résolue", () => {
    const items = [item({ status: "RESOLVED", resolvedAt: null })];
    expect(mod.alertMeasure("open", items, w())).toBe(0);
    expect(mod.alertMeasure("resolved", items, w())).toBe(0);
    expect(mod.alertMeasure("count", items, w())).toBe(1);
  });

  it("alerte apparue après la fin : pas ouverte à la fin", () => {
    expect(mod.alertMeasure("open", [item({ appearedAt: at(10, 2) })], w())).toBe(0);
  });

  it("bornes de jour : minuit local inclus, minuit suivant exclu", () => {
    const last = common.dayEndExclusive("2026-09-30");
    expect(mod.alertMeasure("count", [item({ appearedAt: common.dayStart("2026-09-01") })], w())).toBe(1);
    expect(mod.alertMeasure("count", [item({ appearedAt: last })], w())).toBe(0);
    expect(common.localDay(new Date(last.getTime() - 1))).toBe("2026-09-30");
    expect(common.localDay(last)).toBe("2026-10-01");
  });

  it("jour local d'un instant à midi", () => {
    expect(common.localDay(new Date(2026, 0, 31, 12))).toBe("2026-01-31");
  });
});
