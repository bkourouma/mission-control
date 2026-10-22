import { describe, expect, it } from "vitest";
import { reportBlocksSchema, type DataBlock } from "../types";
import { blockPeriods, changeOf, columnFor, daysOf, dimensionFor, emptyDataBlock, noDataNote, sortRows, topWithOthers } from "./helpers";

const ctx = { period: { start: "2026-09-01", end: "2026-09-30" } };

/** Blocs passés par le schéma du contrat, comme ils le sont en production (valeurs par défaut appliquées). */
function parse(blocks: unknown[]): DataBlock[] {
  return reportBlocksSchema.parse(blocks) as DataBlock[];
}

const [metric, metricNoCompare, table, line, lineCompare, bar, donut, week] = parse([
  { id: "m", type: "metric", source: "gsc", measure: "clicks" },
  { id: "m2", type: "metric", source: "gsc", measure: "clicks", compare: false, period: "last_7_days" },
  { id: "t", type: "table", source: "gsc", dimension: "query", measures: ["clicks", "position"] },
  { id: "l", type: "line", source: "gsc", measures: ["clicks", "impressions"] },
  { id: "l2", type: "line", source: "gsc", measures: ["clicks"], compare: true },
  { id: "b", type: "bar", source: "gsc", measure: "clicks", dimension: "page", title: "Mes pages" },
  { id: "d", type: "donut", source: "gsc", measure: "clicks", dimension: "country" },
  { id: "w", type: "metric", source: "gsc", measure: "clicks", period: "last_28_days", compare: true },
]);

describe("changeOf", () => {
  it("hausse, baisse, stable", () => {
    expect(changeOf(120, 100)).toEqual({ abs: 20, pct: 0.2, direction: "up", good: true });
    expect(changeOf(80, 100)).toEqual({ abs: -20, pct: -0.2, direction: "down", good: false });
    expect(changeOf(100, 100)).toEqual({ abs: 0, pct: 0, direction: "flat", good: null });
  });
  it("sens inversé pour lowerIsBetter", () => {
    expect(changeOf(5, 8, true)).toMatchObject({ direction: "down", good: true });
    expect(changeOf(8, 5, true)).toMatchObject({ direction: "up", good: false });
  });
  it("null si une valeur manque ou n'est pas finie", () => {
    expect(changeOf(null, 1)).toBeNull();
    expect(changeOf(1, null)).toBeNull();
    expect(changeOf(Number.NaN, 1)).toBeNull();
    expect(changeOf(1, Number.POSITIVE_INFINITY)).toBeNull();
  });
  it("précédente nulle : pct null, variation connue", () => {
    expect(changeOf(5, 0)).toEqual({ abs: 5, pct: null, direction: "up", good: true });
    expect(changeOf(0, 0)).toMatchObject({ direction: "flat", pct: null });
  });
  it("précédente négative : pct calculé sur la valeur absolue", () => {
    expect(changeOf(-5, -10)?.pct).toBe(0.5);
  });
  it("une différence minuscule est stable", () => {
    expect(changeOf(1 + 1e-12, 1)?.direction).toBe("flat");
  });
});

describe("topWithOthers", () => {
  const items = [
    { label: "a", value: 50 },
    { label: "b", value: 30 },
    { label: "c", value: 10 },
    { label: "d", value: 6 },
    { label: "e", value: 4 },
  ];
  it("regroupe le reste en Autres pour limit éléments au plus", () => {
    const out = topWithOthers(items, 3);
    expect(out).toEqual([
      { label: "a", value: 50 },
      { label: "b", value: 30 },
      { label: "Autres", value: 20 },
    ]);
    expect(out.reduce((s, i) => s + i.value, 0)).toBe(100);
  });
  it("pas de regroupement quand tout tient", () => {
    expect(topWithOthers(items, 5)).toHaveLength(5);
    expect(topWithOthers(items, 10).map((i) => i.label)).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("écarte les valeurs nulles, négatives et non finies", () => {
    const out = topWithOthers([{ label: "z", value: 0 }, { label: "n", value: -3 }, { label: "i", value: Number.NaN }, { label: "ok", value: 2 }], 5);
    expect(out).toEqual([{ label: "ok", value: 2 }]);
  });
  it("égalités départagées par le libellé ; libellé du reste personnalisable", () => {
    const out = topWithOthers([{ label: "b", value: 1 }, { label: "a", value: 1 }, { label: "c", value: 1 }], 2, "Reste");
    expect(out).toEqual([{ label: "a", value: 1 }, { label: "Reste", value: 2 }]);
  });
  it("liste vide", () => {
    expect(topWithOthers([], 4)).toEqual([]);
  });
  it("ne modifie pas la liste d'entrée", () => {
    const copy = items.map((i) => ({ ...i }));
    topWithOthers(copy.reverse(), 2);
    expect(copy.map((i) => i.label)).toEqual(["e", "d", "c", "b", "a"]);
  });
});

describe("sortRows", () => {
  const rows = [
    { label: "b", values: [5, 1] as Array<number | null> },
    { label: "a", values: [null, 2] as Array<number | null> },
    { label: "c", values: [10, null] as Array<number | null> },
    { label: "d", values: [5, 3] as Array<number | null> },
    { label: "e", values: [null, 4] as Array<number | null> },
  ];
  it("décroissant : valeurs nulles en dernier, égalités par libellé", () => {
    expect(sortRows(rows, 0, "desc").map((r) => r.label)).toEqual(["c", "b", "d", "a", "e"]);
  });
  it("croissant : les nulles restent en dernier", () => {
    expect(sortRows(rows, 0, "asc").map((r) => r.label)).toEqual(["b", "d", "c", "a", "e"]);
  });
  it("autre colonne", () => {
    expect(sortRows(rows, 1, "desc").map((r) => r.label)).toEqual(["e", "d", "a", "b", "c"]);
  });
  it("renvoie une copie", () => {
    const sorted = sortRows(rows, 0, "desc");
    expect(sorted).not.toBe(rows);
    expect(rows[0].label).toBe("b");
  });
  it("colonne hors bornes : tout est nul, tri par libellé", () => {
    expect(sortRows(rows, 9, "desc").map((r) => r.label)).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("blockPeriods", () => {
  it("avec comparaison : période précédente de même durée", () => {
    expect(blockPeriods(metric, ctx)).toEqual({
      current: { start: "2026-09-01", end: "2026-09-30" },
      previous: { start: "2026-08-02", end: "2026-08-31" },
    });
  });
  it("sans comparaison demandée : null", () => {
    expect(blockPeriods(metricNoCompare, ctx).previous).toBeNull();
  });
  it("période propre au bloc : fenêtre qui se termine à la fin du rapport", () => {
    expect(blockPeriods(metricNoCompare, ctx).current).toEqual({ start: "2026-09-24", end: "2026-09-30" });
    expect(blockPeriods(week, ctx)).toEqual({
      current: { start: "2026-09-03", end: "2026-09-30" },
      previous: { start: "2026-08-06", end: "2026-09-02" },
    });
  });
  it("seuls metric et line comparent ; la courbe ne compare que si demandé", () => {
    expect(blockPeriods(line, ctx).previous).toBeNull();
    expect(blockPeriods(lineCompare, ctx).previous).not.toBeNull();
    expect(blockPeriods(table, ctx).previous).toBeNull();
    expect(blockPeriods(bar, ctx).previous).toBeNull();
    expect(blockPeriods(donut, ctx).previous).toBeNull();
  });
});

describe("daysOf", () => {
  it("un jour par jour, bornes incluses", () => {
    expect(daysOf({ start: "2026-09-29", end: "2026-10-02" })).toEqual(["2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02"]);
  });
  it("un seul jour", () => {
    expect(daysOf({ start: "2026-09-01", end: "2026-09-01" })).toEqual(["2026-09-01"]);
  });
  it("traverse février d'une année bissextile et le changement d'heure sans trou ni doublon", () => {
    const leap = daysOf({ start: "2028-02-27", end: "2028-03-01" });
    expect(leap).toEqual(["2028-02-27", "2028-02-28", "2028-02-29", "2028-03-01"]);
    const dst = daysOf({ start: "2026-03-28", end: "2026-03-31" });
    expect(dst).toEqual(["2026-03-28", "2026-03-29", "2026-03-30", "2026-03-31"]);
    expect(daysOf({ start: "2026-10-24", end: "2026-10-27" })).toHaveLength(4);
  });
  it("mois entier", () => {
    expect(daysOf(ctx.period)).toHaveLength(30);
  });
  it("période inversée : vide", () => {
    expect(daysOf({ start: "2026-09-05", end: "2026-09-01" })).toEqual([]);
  });
});

describe("emptyDataBlock", () => {
  const note = "Rien à montrer.";
  it("metric", () => {
    expect(emptyDataBlock(metric, ctx, note)).toMatchObject({
      type: "metric",
      id: "m",
      source: "gsc",
      note,
      value: null,
      previous: null,
      change: null,
      column: { measure: "clicks", label: "Clics", unit: "count", lowerIsBetter: false },
      period: ctx.period,
      previousPeriod: { start: "2026-08-02", end: "2026-08-31" },
    });
  });
  it("table", () => {
    const out = emptyDataBlock(table, ctx, note);
    expect(out).toMatchObject({ type: "table", rows: [], dimension: { id: "query" }, note, previousPeriod: null });
    if (out.type !== "table") throw new Error("type");
    expect(out.columns.map((c) => c.measure)).toEqual(["clicks", "position"]);
    expect(out.columns[1].lowerIsBetter).toBe(true);
  });
  it("line : une série vide par mesure", () => {
    const out = emptyDataBlock(lineCompare, ctx, note);
    if (out.type !== "line") throw new Error("type");
    expect(out.series).toEqual([{ column: columnFor("gsc", "clicks"), points: [], previousPoints: null }]);
    expect(out.previousPeriod).not.toBeNull();
    const two = emptyDataBlock(line, ctx, note);
    if (two.type !== "line") throw new Error("type");
    expect(two.series).toHaveLength(2);
  });
  it("bar et donut", () => {
    expect(emptyDataBlock(bar, ctx, note)).toMatchObject({ type: "bar", items: [], title: "Mes pages", dimension: { id: "page" } });
    expect(emptyDataBlock(donut, ctx, note)).toMatchObject({ type: "donut", items: [], total: 0, dimension: { id: "country" } });
  });
  it("titre : celui du bloc, sinon dérivé de la mesure", () => {
    expect(emptyDataBlock(metric, ctx, note).title).toBe("Clics");
  });
});

describe("colonnes, dimensions, notes", () => {
  it("columnFor et dimensionFor lèvent pour un identifiant inconnu", () => {
    expect(() => columnFor("gsc", "nope")).toThrow();
    expect(() => dimensionFor("gsc", "nope")).toThrow();
    expect(dimensionFor("gsc", "query")).toEqual({ id: "query", label: "Requête" });
  });
  it("noDataNote", () => {
    expect(noDataNote("Search Console")).toBe("Aucune donnée Search Console sur cette période.");
  });
});
