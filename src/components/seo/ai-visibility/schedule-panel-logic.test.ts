import { describe, expect, it } from "vitest";
import { DEFAULT_SCHEDULE, type ScheduleDto } from "@/lib/seo/ai-visibility/schedule-logic";
import { describeSchedule, formatDateTimeFr, formFromSchedule, isDirty, parseCostInput, validateForm, withFrequency } from "./schedule-panel-logic";

const weekly: ScheduleDto = { ...DEFAULT_SCHEDULE, exists: true, frequency: "weekly", day: 7, maxCostUsd: 2.5 };

describe("parseCostInput", () => {
  it("accepte virgule et point, vide = null, illisible = NaN", () => {
    expect(parseCostInput("2,5")).toBe(2.5);
    expect(parseCostInput(" 3.10 $")).toBe(3.1);
    expect(parseCostInput("")).toBeNull();
    expect(parseCostInput("abc")).toBeNaN();
    expect(parseCostInput("-1")).toBeNaN();
  });
});

describe("formulaire", () => {
  it("reprend le réglage enregistré", () => {
    expect(formFromSchedule(weekly)).toEqual({ frequency: "weekly", day: 7, cost: "2,5" });
    expect(formFromSchedule(DEFAULT_SCHEDULE)).toEqual({ frequency: "none", day: 1, cost: "" });
  });
  it("ramène le jour dans les bornes quand la fréquence change", () => {
    expect(withFrequency({ frequency: "monthly", day: 20, cost: "" }, "weekly").day).toBe(1);
    expect(withFrequency({ frequency: "weekly", day: 5, cost: "" }, "monthly").day).toBe(5);
  });
  it("refuse une fréquence active sans coût, accepte avec coût", () => {
    const bad = validateForm({ frequency: "weekly", day: 1, cost: "" });
    expect(bad.ok).toBe(false);
    expect(validateForm({ frequency: "weekly", day: 1, cost: "x" }).ok).toBe(false);
    expect(validateForm({ frequency: "monthly", day: 12, cost: "4,5" })).toEqual({ ok: true, body: { frequency: "monthly", day: 12, maxCostUsd: 4.5 } });
    expect(validateForm({ frequency: "none", day: 1, cost: "" }).ok).toBe(true);
  });
  it("détecte les modifications", () => {
    expect(isDirty(formFromSchedule(weekly), weekly)).toBe(false);
    expect(isDirty({ ...formFromSchedule(weekly), cost: "2,50" }, weekly)).toBe(false);
    expect(isDirty({ ...formFromSchedule(weekly), day: 1 }, weekly)).toBe(true);
  });
});

describe("textes", () => {
  it("décrit le réglage", () => {
    expect(describeSchedule(DEFAULT_SCHEDULE)).toMatch(/Aucune planification/);
    expect(describeSchedule(weekly)).toBe("Un relevé automatique chaque dimanche (coût maximal 2,50 $).");
    expect(describeSchedule({ ...weekly, frequency: "monthly", day: 1 })).toMatch(/le 1er de chaque mois/);
  });
  it("formate les dates en français", () => {
    expect(formatDateTimeFr("2026-12-07T06:00:00Z", "UTC")).toMatch(/lundi 7 décembre 2026/);
    expect(formatDateTimeFr(null)).toBeNull();
    expect(formatDateTimeFr("n'importe quoi")).toBeNull();
  });
});
