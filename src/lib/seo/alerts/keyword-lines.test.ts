import { describe, expect, it } from "vitest";
import { aggravatedBatchTitle, groupByKeyword, keywordTitle, rankOf } from "./keyword-lines";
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

describe("aggravation : pire que la position annoncée, ou seulement confirmée", () => {
  const annoncee = (after: number | null | string, announcedRank?: number) => ({ ...a("position_drop", "k1", "mobile", 1, null), detail: JSON.stringify({ before: 1, after, device: "mobile", announcedRank }) });
  const titre = (...alerts: ReturnType<typeof annoncee>[]) => keywordTitle("syndic", alerts, true);

  it("« se confirme » quand aucune position n'est pire que celle déjà annoncée", () => {
    expect(titre(annoncee(56, 100))).toBe("La baisse de « syndic » se confirme et devient critique : mobile 1 → 56");
    expect(titre(annoncee(25, 25))).toContain("se confirme");
    expect(titre(annoncee("non mesuré au-delà du rang 18", 30))).toContain("se confirme");
    expect(titre(annoncee(56, 20))).toContain("s'aggrave");
    expect(titre(annoncee(56, 100), annoncee(56, 20))).toContain("s'aggrave");
    expect(titre(annoncee(56))).toContain("s'aggrave"); // position annoncée inconnue
  });

  it("chute groupée : la somme des positions", () => {
    const lot = (afters: (number | null)[], announcedRank: number) => JSON.stringify({ device: "mobile", announcedRank, items: afters.map((after, i) => ({ label: `m${i}`, before: 2, after })) });
    expect(rankOf(JSON.parse(lot([60, null], 0)))).toBe(160);
    expect(aggravatedBatchTitle(lot([60, 70], 200))).toBe("La chute groupée de 2 mots-clés sur mobile se confirme et devient critique");
    expect(aggravatedBatchTitle(lot([60, null], 130))).toContain("s'aggrave");
  });
});

describe("weekLabel", () => {
  it("date en français, texte inconnu inchangé", () => {
    expect(["2026-12-14", "2026-12-01", "autre", "2026-99-99"].map(weekLabel)).toEqual(["14 décembre 2026", "1er décembre 2026", "autre", "2026-99-99"]);
  });
});
