import { describe, expect, it } from "vitest";
import type { KeywordCluster, KeywordIdea, KeywordIdeasResult } from "@/lib/seo/keywords-research/types";
import {
  buildExportSource,
  emptyModeResults,
  ideasCountLabel,
  modeFromParam,
  resultOriginLabel,
  restrictSelection,
  sameSearch,
  seedFromParam,
  selectedIdeas,
  visibleIdeas,
  withResult,
} from "./ideas-screen-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

function idea(keyword: string, over: Partial<KeywordIdea> = {}): KeywordIdea {
  return { keyword, volume: 100, difficulty: 30, difficultyLevel: null, intent: null, cpc: 1, competition: null, wordCount: 2, serpFeatures: [], ...over };
}

function result(over: Partial<KeywordIdeasResult> = {}): KeywordIdeasResult {
  return {
    mode: "broad",
    seed: "velo",
    locationCode: 2250,
    languageCode: "fr",
    ideas: [],
    total: 0,
    estimatedCostUsd: 0.012,
    actualCostUsd: 0.012,
    fromCache: false,
    collectedAt: "2026-10-22T08:00:00.000Z",
    ...over,
  };
}

function cluster(keywords: string[], children: KeywordCluster[] = []): KeywordCluster {
  return {
    id: "c1",
    level: 1,
    label: "Groupe",
    keywords: keywords.map((keyword) => ({ keyword, volume: 1, difficulty: 1 })),
    totalVolume: 0,
    averageDifficulty: null,
    children,
  };
}

describe("résultats par mode", () => {
  it("départ vide pour les six modes", () => {
    const empty = emptyModeResults();
    expect(Object.keys(empty).sort()).toEqual(["broad", "exact", "phrase", "questions", "related", "suggestions"]);
    expect(Object.values(empty).every((r) => r === undefined)).toBe(true);
  });
  it("un résultat remplace son mode et conserve les autres", () => {
    const broad = result({ mode: "broad" });
    const questions = result({ mode: "questions" });
    const once = withResult(emptyModeResults(), broad);
    const twice = withResult(once, questions);
    expect(twice.broad).toBe(broad);
    expect(twice.questions).toBe(questions);
    expect(twice.exact).toBeUndefined();
    expect(once.questions).toBeUndefined();
  });
  it("recherche identique malgré la casse, différente si le lieu change", () => {
    const a = { seed: "Vélo", locationCode: 2250, languageCode: "fr" };
    expect(sameSearch(a, { ...a, seed: "vélo" })).toBe(true);
    expect(sameSearch(a, { ...a, locationCode: 2056 })).toBe(false);
    expect(sameSearch(a, null)).toBe(false);
    expect(sameSearch(null, null)).toBe(true);
  });
});

describe("visibleIdeas", () => {
  const ideas = [idea("velo route", { volume: 500 }), idea("velo ville", { volume: 50 }), idea("casque velo", { volume: 900 })];

  it("sans filtre ni groupe : tout", () => {
    expect(visibleIdeas(ideas, {}, null)).toHaveLength(3);
  });
  it("filtre seul", () => {
    expect(visibleIdeas(ideas, { volumeMin: 100 }, null).map((i) => i.keyword)).toEqual(["velo route", "casque velo"]);
  });
  it("groupe seul, enfants compris", () => {
    const group = cluster(["velo ville"], [cluster(["casque velo"])]);
    expect(visibleIdeas(ideas, {}, group).map((i) => i.keyword)).toEqual(["velo ville", "casque velo"]);
  });
  it("intersection du filtre et du groupe", () => {
    const group = cluster(["velo ville", "casque velo"]);
    expect(visibleIdeas(ideas, { volumeMin: 100 }, group).map((i) => i.keyword)).toEqual(["casque velo"]);
  });
});

describe("sélection", () => {
  const ideas = [idea("a"), idea("b"), idea("c")];
  it("renvoie le même ensemble quand rien n'est à retirer", () => {
    const sel = new Set(["a", "b"]);
    expect(restrictSelection(sel, ideas)).toBe(sel);
  });
  it("retire les idées qui ne sont plus présentes", () => {
    expect([...restrictSelection(new Set(["a", "zz"]), ideas)]).toEqual(["a"]);
  });
  it("idées sélectionnées dans l'ordre d'affichage", () => {
    expect(selectedIdeas(ideas, new Set(["c", "a"])).map((i) => i.keyword)).toEqual(["a", "c"]);
  });
});

describe("source d'export", () => {
  it("reprend le mode, le mot de départ, le lieu, la langue et le filtre courant", () => {
    const r = result({ mode: "questions", seed: "velo électrique", locationCode: 2056, languageCode: "fr" });
    expect(buildExportSource(r, { volumeMin: 10 })).toEqual({
      mode: "questions",
      seed: "velo électrique",
      locationCode: 2056,
      languageCode: "fr",
      filter: { volumeMin: 10 },
    });
  });
});

describe("paramètres d'adresse", () => {
  it("?mot= : normalisé, première valeur, vide ignoré", () => {
    expect(seedFromParam("  velo   route ")).toBe("velo route");
    expect(seedFromParam(["a b", "c"])).toBe("a b");
    expect(seedFromParam("   ")).toBeUndefined();
    expect(seedFromParam(undefined)).toBeUndefined();
    expect(seedFromParam("x".repeat(300))?.length).toBeLessThanOrEqual(100);
  });
  it("?mode= : seulement un mode valide", () => {
    expect(modeFromParam("questions")).toBe("questions");
    expect(modeFromParam(["related", "exact"])).toBe("related");
    expect(modeFromParam("inconnu")).toBeUndefined();
    expect(modeFromParam(undefined)).toBeUndefined();
  });
});

describe("libellés", () => {
  it("origine : mémoire ou coût réel", () => {
    expect(resultOriginLabel(result({ fromCache: true }))).toBe("Données du 22/10/2026 (en mémoire, gratuit)");
    expect(norm(resultOriginLabel(result({ fromCache: false, actualCostUsd: 0.012 })))).toBe("Coût réel : 0,0120 $");
  });
  it("compteur avec le total du fournisseur", () => {
    expect(norm(ideasCountLabel(312, 700, 1240))).toBe("312 idées sur 700 chargées (1 240 disponibles chez le fournisseur)");
    expect(norm(ideasCountLabel(1, 1, 1))).toBe("1 idée sur 1 chargée");
    expect(norm(ideasCountLabel(0, 50, 50))).toBe("0 idée sur 50 chargées");
  });
});
