import { describe, expect, it } from "vitest";
import type { KeywordIdea } from "@/lib/seo/keywords-research/types";
import {
  ariaSortFor,
  clampPage,
  clearSelection,
  countSelected,
  defaultDirection,
  nextSort,
  pageCount,
  pageRange,
  pageSelectionState,
  pageSlice,
  selectAllIdeas,
  selectedLabel,
  sortIdeas,
  toggleKeyword,
  togglePageSelection,
} from "./ideas-table-logic";

function idea(keyword: string, over: Partial<KeywordIdea> = {}): KeywordIdea {
  return {
    keyword,
    volume: 100,
    difficulty: 30,
    difficultyLevel: null,
    intent: null,
    cpc: 1,
    competition: null,
    wordCount: keyword.split(" ").length,
    serpFeatures: [],
    ...over,
  };
}

const keys = (ideas: KeywordIdea[]) => ideas.map((i) => i.keyword);

describe("sortIdeas", () => {
  const ideas = [
    idea("b", { volume: 50, difficulty: null, cpc: null }),
    idea("a", { volume: null, difficulty: 10, cpc: 2 }),
    idea("c", { volume: 300, difficulty: 70, cpc: 0.5 }),
    idea("d", { volume: 50, difficulty: 40, cpc: null }),
  ];

  it("sans tri, garde l'ordre d'origine et ne modifie pas l'entrée", () => {
    const copy = [...ideas];
    expect(keys(sortIdeas(ideas, null))).toEqual(["b", "a", "c", "d"]);
    expect(ideas).toEqual(copy);
  });

  it("volume décroissant : les inconnus en fin, égalités dans l'ordre d'origine", () => {
    expect(keys(sortIdeas(ideas, { key: "volume", direction: "desc" }))).toEqual(["c", "b", "d", "a"]);
  });

  it("volume croissant : les inconnus restent en fin", () => {
    expect(keys(sortIdeas(ideas, { key: "volume", direction: "asc" }))).toEqual(["b", "d", "c", "a"]);
  });

  it("KD et CPC : valeurs nulles toujours en fin quel que soit le sens", () => {
    expect(keys(sortIdeas(ideas, { key: "difficulty", direction: "asc" }))).toEqual(["a", "d", "c", "b"]);
    expect(keys(sortIdeas(ideas, { key: "difficulty", direction: "desc" }))).toEqual(["c", "d", "a", "b"]);
    expect(keys(sortIdeas(ideas, { key: "cpc", direction: "desc" }))).toEqual(["a", "c", "b", "d"]);
  });

  it("nombre de mots", () => {
    const words = [idea("un deux trois"), idea("un"), idea("un deux")];
    expect(keys(sortIdeas(words, { key: "wordCount", direction: "asc" }))).toEqual(["un", "un deux", "un deux trois"]);
  });

  it("mot-clé : ordre alphabétique français (accents et casse)", () => {
    const words = [idea("zèbre"), idea("Étoile"), idea("abeille"), idea("école"), idea("zebra")];
    expect(keys(sortIdeas(words, { key: "keyword", direction: "asc" }))).toEqual(["abeille", "école", "Étoile", "zebra", "zèbre"]);
    expect(keys(sortIdeas(words, { key: "keyword", direction: "desc" }))).toEqual(["zèbre", "zebra", "Étoile", "école", "abeille"]);
  });

  it("reste rapide pour 1 000 idées", () => {
    const many = Array.from({ length: 1000 }, (_, i) => idea(`mot ${(i * 7919) % 1000}`, { volume: i % 9 === 0 ? null : (i * 31) % 977 }));
    const start = performance.now();
    const sorted = sortIdeas(many, { key: "volume", direction: "desc" });
    sortIdeas(many, { key: "keyword", direction: "asc" });
    expect(performance.now() - start).toBeLessThan(500);
    expect(sorted).toHaveLength(1000);
    expect(sorted.at(-1)?.volume).toBeNull();
  });
});

describe("nextSort et aria-sort", () => {
  it("premier clic : sens par défaut de la colonne", () => {
    expect(nextSort(null, "keyword")).toEqual({ key: "keyword", direction: "asc" });
    expect(nextSort(null, "volume")).toEqual({ key: "volume", direction: "desc" });
    expect(defaultDirection("cpc")).toBe("desc");
  });
  it("deuxième clic : inversion ; troisième : retour à l'ordre d'origine", () => {
    const first = nextSort(null, "volume");
    const second = nextSort(first, "volume");
    expect(second).toEqual({ key: "volume", direction: "asc" });
    expect(nextSort(second, "volume")).toBeNull();
  });
  it("changer de colonne repart du sens par défaut", () => {
    expect(nextSort({ key: "volume", direction: "asc" }, "keyword")).toEqual({ key: "keyword", direction: "asc" });
  });
  it("aria-sort", () => {
    const sort = { key: "volume", direction: "desc" } as const;
    expect(ariaSortFor(sort, "volume")).toBe("descending");
    expect(ariaSortFor({ key: "volume", direction: "asc" }, "volume")).toBe("ascending");
    expect(ariaSortFor(sort, "cpc")).toBe("none");
    expect(ariaSortFor(null, "cpc")).toBe("none");
  });
});

describe("pagination", () => {
  it("nombre de pages", () => {
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(25, 25)).toBe(1);
    expect(pageCount(26, 25)).toBe(2);
    expect(pageCount(312, 25)).toBe(13);
    expect(pageCount(10, 0)).toBe(1);
  });
  it("page bornée", () => {
    expect(clampPage(-3, 100, 25)).toBe(0);
    expect(clampPage(99, 100, 25)).toBe(3);
    expect(clampPage(Number.NaN, 100, 25)).toBe(0);
    expect(clampPage(2.9, 100, 25)).toBe(2);
  });
  it("tranche de page, dernière page incomplète", () => {
    const rows = Array.from({ length: 52 }, (_, i) => i);
    expect(pageSlice(rows, 0, 25)).toHaveLength(25);
    expect(pageSlice(rows, 2, 25)).toEqual([50, 51]);
    expect(pageSlice(rows, 9, 25)).toEqual([50, 51]);
  });
  it("bornes « 1–25 sur 312 »", () => {
    expect(pageRange(0, 312, 25)).toEqual({ from: 1, to: 25, total: 312 });
    expect(pageRange(12, 312, 25)).toEqual({ from: 301, to: 312, total: 312 });
    expect(pageRange(0, 0, 25)).toEqual({ from: 0, to: 0, total: 0 });
  });
});

describe("sélection", () => {
  it("bascule d'une ligne sans modifier l'original", () => {
    const base = new Set(["a"]);
    const added = toggleKeyword(base, "b");
    expect([...added]).toEqual(["a", "b"]);
    expect([...base]).toEqual(["a"]);
    expect([...toggleKeyword(added, "a")]).toEqual(["b"]);
  });

  it("état de la case de la page : vide, indéterminé, coché", () => {
    const page = ["a", "b", "c"];
    expect(pageSelectionState(page, new Set())).toBe("empty");
    expect(pageSelectionState(page, new Set(["z"]))).toBe("empty");
    expect(pageSelectionState(page, new Set(["a"]))).toBe("indeterminate");
    expect(pageSelectionState(page, new Set(["a", "b", "c", "z"]))).toBe("checked");
    expect(pageSelectionState([], new Set(["a"]))).toBe("empty");
  });

  it("tout sélectionner sur la page ne touche pas aux autres pages", () => {
    const next = togglePageSelection(new Set(["x"]), ["a", "b"]);
    expect([...next].sort()).toEqual(["a", "b", "x"]);
    const partial = togglePageSelection(new Set(["a", "x"]), ["a", "b"]);
    expect([...partial].sort()).toEqual(["a", "b", "x"]);
  });

  it("une page entièrement cochée se décoche", () => {
    const next = togglePageSelection(new Set(["a", "b", "x"]), ["a", "b"]);
    expect([...next]).toEqual(["x"]);
  });

  it("sélectionner les idées filtrées, tout désélectionner, décompte", () => {
    const ideas = [idea("a"), idea("b"), idea("c")];
    const all = selectAllIdeas(ideas);
    expect([...all]).toEqual(["a", "b", "c"]);
    expect(countSelected(ideas, all)).toBe(3);
    expect(countSelected(ideas, new Set(["a", "ancien"]))).toBe(1);
    expect(countSelected(ideas, new Set())).toBe(0);
    expect(clearSelection().size).toBe(0);
  });

  it("libellé du décompte", () => {
    expect(selectedLabel(0)).toBe("0 sélectionné");
    expect(selectedLabel(1)).toBe("1 sélectionné");
    expect(selectedLabel(12)).toBe("12 sélectionnés");
  });
});
