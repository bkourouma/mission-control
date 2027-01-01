import { describe, expect, it } from "vitest";
import { groupByKeyword, keywordTitle } from "./keyword-lines";
import { weekLabel } from "./week-label";

const a = (kind: string, keyword: string, device: string, before: number, after: number | null) => ({
  kind,
  dedupKey: `seo:${kind}:s1:${keyword}:${device}:2026-11-30`,
  detail: JSON.stringify({ before, after, device }),
});

describe("une ligne par mot-clé", () => {
  it("réunit les deux appareils et garde l'ordre ; les autres types restent seuls", () => {
    const [m, c, d, x] = [a("position_drop", "k1", "mobile", 4, null), a("cannibalisation", "k1", "tous", 4, 12), a("position_drop", "k1", "desktop", 3, 15), a("position_drop", "k2", "desktop", 3, 15)];
    expect(groupByKeyword([m, c, d, x])).toEqual([[m, d], [c], [x]]);
    expect(keywordTitle("syndic", [m, d])).toBe("« syndic » recule : ordinateur 3 → 15, mobile 4 → hors du top 100");
  });
});

describe("weekLabel", () => {
  it("date en français, texte inconnu inchangé", () => {
    expect(["2026-12-14", "2026-12-01", "autre", "2026-99-99"].map(weekLabel)).toEqual(["14 décembre 2026", "1er décembre 2026", "autre", "2026-99-99"]);
  });
});
