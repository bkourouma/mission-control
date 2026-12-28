import { describe, expect, it } from "vitest";
import { parseRepos, splitByAttention, visibleContainers } from "./board-logic";

const p = (name: string, blocked: number, overdue: number) => ({ name, overdue, blockers: Array.from({ length: blocked }, (_, i) => ({ id: `${name}${i}`, title: "t", blocker: null })) });

describe("splitByAttention", () => {
  it("met les projets bloqués ou en retard devant, sans changer l'ordre interne", () => {
    const { attention, others } = splitByAttention([p("a", 0, 0), p("b", 1, 0), p("c", 0, 0), p("d", 0, 2)]);
    expect(attention.map((x) => x.name)).toEqual(["b", "d"]);
    expect(others.map((x) => x.name)).toEqual(["a", "c"]);
  });
});

describe("parseRepos", () => {
  it("découpe et signale les saisies qui ne sont pas des dépôts", () => {
    expect(parseRepos("bk/immo, https://github.com/bk/seo\nimmotopia")).toEqual({
      repos: ["bk/immo", "https://github.com/bk/seo", "immotopia"],
      invalid: ["immotopia"],
    });
    expect(parseRepos("  ")).toEqual({ repos: [], invalid: [] });
  });
});

describe("visibleContainers", () => {
  it("écarte les colonnes masquées (taille nulle ou non mesurée)", () => {
    const rects = new Map([["TODO", { width: 300, height: 100 }], ["DOING", { width: 0, height: 0 }]]);
    expect(visibleContainers([{ id: "TODO" }, { id: "DOING" }, { id: "DONE" }], rects)).toEqual([{ id: "TODO" }]);
  });
});
