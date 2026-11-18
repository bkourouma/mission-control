import { describe, expect, it } from "vitest";
import type { PageKeyword, TargetRow } from "@/lib/seo/rank-metrics-types";
import { filterOptions, filterTargets, keywordCountLabel, sortPageKeywords, TARGET_STATE_LABELS } from "./logic";

const row = (id: string, state: TargetRow["state"]): TargetRow => ({ keywordId: id, query: id, targetPage: null, rankedUrl: null, position: null, state, volume: null, checkedAt: null, ageDays: null });

describe("filterTargets", () => {
  const rows = [row("a", "match"), row("b", "mismatch"), row("c", "match"), row("d", "unranked")];
  it("tous", () => expect(filterTargets(rows, "all")).toHaveLength(4));
  it("par état", () => {
    expect(filterTargets(rows, "match").map((r) => r.keywordId)).toEqual(["a", "c"]);
    expect(filterTargets(rows, "no-target")).toEqual([]);
  });
});

describe("filterOptions", () => {
  it("Tous + chaque état, avec total", () => {
    const o = filterOptions({ match: 3, mismatch: 2, "no-target": 0, unranked: 1 });
    expect(o.map((x) => x.value)).toEqual(["all", "match", "mismatch", "no-target", "unranked"]);
    expect(o[0].count).toBe(6);
    expect(o[1].label).toBe(TARGET_STATE_LABELS.match);
  });
  it("compteurs manquants = 0", () => {
    expect(filterOptions({} as never)[0].count).toBe(0);
  });
});

describe("sortPageKeywords", () => {
  const k = (query: string, position: number, volume: number | null): PageKeyword => ({ keywordId: query, query, position, places: null, volume, estimatedTraffic: null, isTarget: false });
  it("position, puis volume décroissant, volume inconnu en dernier", () => {
    const sorted = sortPageKeywords([k("c", 5, null), k("b", 5, 100), k("a", 2, 10), k("d", 5, 500)]);
    expect(sorted.map((x) => x.query)).toEqual(["a", "d", "b", "c"]);
  });
  it("ne modifie pas l'entrée", () => {
    const input = [k("b", 3, 1), k("a", 1, 1)];
    sortPageKeywords(input);
    expect(input[0].query).toBe("b");
  });
});

describe("keywordCountLabel", () => {
  it("accorde au pluriel", () => {
    expect(keywordCountLabel(1)).toBe("1 mot-clé");
    expect(keywordCountLabel(0)).toBe("0 mot-clé");
    expect(keywordCountLabel(3)).toBe("3 mots-clés");
  });
});

describe("libellé de l'état non classé", () => {
  it("« Hors top 100 »", () => {
    expect(TARGET_STATE_LABELS.unranked).toBe("Hors top 100");
  });
});
