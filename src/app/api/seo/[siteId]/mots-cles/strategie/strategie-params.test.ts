import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { parseStrategyBody, parseStrategyLimit } from "./strategie-params";

const place = { locationCode: 2250, languageCode: "fr" };

describe("parseStrategyLimit", () => {
  it("20 par défaut, bornes 1 et 50", () => {
    expect(parseStrategyLimit(null)).toBe(20);
    expect(parseStrategyLimit("1")).toBe(1);
    expect(parseStrategyLimit(" 50 ")).toBe(50);
  });
  it.each(["0", "51", "-1", "abc", "2.5", ""])("refuse %j avec un message français", (raw) => {
    expect(() => parseStrategyLimit(raw)).toThrow(HttpError);
    expect(() => parseStrategyLimit(raw)).toThrow(/limite/);
  });
});

describe("parseStrategyBody", () => {
  it("devis : graines normalisées, langue en minuscules", () => {
    const body = parseStrategyBody({ action: "quote", seeds: ["  Assurance  AUTO "], locationCode: 2250, languageCode: "FR" });
    expect(body).toMatchObject({ action: "quote", seeds: ["assurance auto"], languageCode: "fr" });
  });
  it("lancement : plafond de coût facultatif", () => {
    expect(parseStrategyBody({ action: "start", seeds: ["a"], ...place })).toMatchObject({ action: "start" });
    expect(parseStrategyBody({ action: "start", seeds: ["a"], ...place, maxCostUsd: 1.5 })).toMatchObject({ maxCostUsd: 1.5 });
  });
  it("reprise : identifiant requis", () => {
    expect(parseStrategyBody({ action: "resume", strategyId: "abc" })).toMatchObject({ action: "resume", strategyId: "abc" });
    expect(() => parseStrategyBody({ action: "resume" })).toThrow(/identifiant/);
    expect(() => parseStrategyBody({ action: "resume", strategyId: " " })).toThrow(/identifiant/);
  });
  it("refuse 0 graine, 6 graines, doublons", () => {
    expect(() => parseStrategyBody({ action: "quote", seeds: [], ...place })).toThrow(/1 à 5/);
    expect(() => parseStrategyBody({ action: "quote", seeds: ["a", "b", "c", "d", "e", "f"], ...place })).toThrow(/1 à 5/);
    expect(() => parseStrategyBody({ action: "start", seeds: ["a", " A "], ...place })).toThrow(/qu'une fois/);
  });
  it("refuse un plafond de coût négatif ou non numérique", () => {
    expect(() => parseStrategyBody({ action: "start", seeds: ["a"], ...place, maxCostUsd: -1 })).toThrow(/plafond/);
    expect(() => parseStrategyBody({ action: "start", seeds: ["a"], ...place, maxCostUsd: "2" })).toThrow(/plafond/);
  });
  it.each([null, [], "x", 3, {}, { action: "supprimer" }, { seeds: ["a"] }])("action absente ou inconnue (%j) : message français", (raw) => {
    expect(() => parseStrategyBody(raw)).toThrow(/Action inconnue/);
  });
});
