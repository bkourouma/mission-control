import { describe, expect, it } from "vitest";
import { buildMatrix, computeTrend, scoreByModel, scoreByPrompt, shareOfVoice, summarize } from "./scores";
import type { ScoreRow } from "./types";

function row(p: Partial<ScoreRow> & { promptId: string; model: string }): ScoreRow {
  return { cited: false, kind: "none", sourceRank: null, competitors: [], ...p };
}

describe("summarize", () => {
  it("compte, arrondit et exclut les échecs", () => {
    const rows = [
      row({ promptId: "1", model: "a", cited: true, kind: "source" }),
      row({ promptId: "2", model: "a" }),
      row({ promptId: "3", model: "a" }),
      row({ promptId: "4", model: "a", failed: true, cited: true }),
    ];
    expect(summarize(rows)).toEqual({ total: 3, cited: 1, percent: 33 });
  });
  it("renvoie null sans réponse exploitable", () => {
    expect(summarize([])).toEqual({ total: 0, cited: 0, percent: null });
    expect(summarize([row({ promptId: "1", model: "a", failed: true })]).percent).toBeNull();
  });
});

describe("scoreByModel / scoreByPrompt", () => {
  const rows = [
    row({ promptId: "1", model: "a", cited: true }),
    row({ promptId: "1", model: "b" }),
    row({ promptId: "2", model: "a" }),
  ];
  it("suit l'ordre des modèles donnés, y compris sans ligne", () => {
    const r = scoreByModel(rows, ["c", "b", "a"]);
    expect(r.map((x) => x.model)).toEqual(["c", "b", "a"]);
    expect(r[0]).toEqual({ model: "c", total: 0, cited: 0, percent: null });
    expect(r[2]!.percent).toBe(50);
  });
  it("regroupe par invite", () => {
    const m = scoreByPrompt(rows);
    expect(m.get("1")).toEqual({ total: 2, cited: 1, percent: 50 });
    expect(m.get("2")!.percent).toBe(0);
    expect(m.get("3")).toBeUndefined();
  });
});

describe("shareOfVoice", () => {
  it("compte une présence par réponse, ignore les domaines non suivis et les échecs", () => {
    const rows = [
      row({ promptId: "1", model: "a", cited: true, competitors: [{ domain: "Rival.com" }, { domain: "www.rival.com" }, { domain: "inconnu.org" }] }),
      row({ promptId: "2", model: "a", competitors: [{ domain: "rival.com" }] }),
      row({ promptId: "3", model: "a", failed: true, cited: true, competitors: [{ domain: "rival.com" }] }),
    ];
    const r = shareOfVoice(rows, "https://www.Exemple.com/", ["rival.com", "RIVAL.com", "autre.com", "exemple.com", ""]);
    expect(r).toEqual([
      { domain: "exemple.com", isSite: true, answers: 1, sharePercent: 33.3 },
      { domain: "rival.com", isSite: false, answers: 2, sharePercent: 66.7 },
      { domain: "autre.com", isSite: false, answers: 0, sharePercent: 0 },
    ].sort((a, b) => b.answers - a.answers));
  });
  it("trie par part décroissante avec le site en tête à égalité", () => {
    const rows = [row({ promptId: "1", model: "a", cited: true, competitors: [{ domain: "rival.com" }] })];
    const r = shareOfVoice(rows, "exemple.com", ["rival.com"]);
    expect(r.map((x) => x.domain)).toEqual(["exemple.com", "rival.com"]);
    expect(r[0]!.sharePercent).toBe(50);
  });
  it("ne confond pas un domaine proche", () => {
    const rows = [row({ promptId: "1", model: "a", competitors: [{ domain: "autrerival.com" }] })];
    const r = shareOfVoice(rows, "exemple.com", ["rival.com"]);
    expect(r.every((x) => x.answers === 0 && x.sharePercent === null)).toBe(true);
  });
});

describe("computeTrend", () => {
  it("calcule l'écart et la direction", () => {
    expect(computeTrend(60, 40)).toEqual({ delta: 20, direction: "up" });
    expect(computeTrend(30, 50)).toEqual({ delta: -20, direction: "down" });
    expect(computeTrend(50, 50)).toEqual({ delta: 0, direction: "flat" });
    expect(computeTrend(50, 49.5).direction).toBe("flat");
    expect(computeTrend(51, 50).direction).toBe("up");
  });
  it("renvoie null sans relevé précédent ou valeur invalide", () => {
    expect(computeTrend(50, null)).toEqual({ delta: null, direction: null });
    expect(computeTrend(null, 50)).toEqual({ delta: null, direction: null });
    expect(computeTrend(NaN, 50)).toEqual({ delta: null, direction: null });
  });
});

describe("buildMatrix", () => {
  it("construit une ligne par invite et une cellule par modèle", () => {
    const rows = [
      row({ promptId: "p1", model: "a", cited: true, kind: "both", sourceRank: 2 }),
      row({ promptId: "p1", model: "b", failed: true }),
      row({ promptId: "p2", model: "a" }),
    ];
    const m = buildMatrix({ promptIds: ["p1", "p2", "p3"], models: ["a", "b"], rows });
    expect(m).toHaveLength(3);
    expect(m[0]![0]).toEqual({ promptId: "p1", model: "a", state: "cited", kind: "both", sourceRank: 2, brandRank: null, sentiment: null });
    expect(m[0]![1]!.state).toBe("failed");
    expect(m[1]![0]!.state).toBe("not_cited");
    expect(m[1]![1]!.state).toBe("pending");
    expect(m[2]!.every((c) => c.state === "pending")).toBe(true);
  });
  it("préfère une réponse exploitable à un échec pour un même couple", () => {
    const rows = [row({ promptId: "p", model: "a", cited: true, kind: "text" }), row({ promptId: "p", model: "a", failed: true })];
    expect(buildMatrix({ promptIds: ["p"], models: ["a"], rows })[0]![0]!.state).toBe("cited");
  });
  it("gère les listes vides", () => {
    expect(buildMatrix({ promptIds: [], models: ["a"], rows: [] })).toEqual([]);
    expect(buildMatrix({ promptIds: ["p"], models: [], rows: [] })).toEqual([[]]);
  });
});
