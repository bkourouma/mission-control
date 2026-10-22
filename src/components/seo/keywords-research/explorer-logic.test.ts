import { describe, expect, it, vi } from "vitest";
import {
  RECENT_LIMIT,
  RECENT_STORAGE_KEY,
  addRecent,
  difficultyBar,
  ideasHref,
  initialQueryFromParam,
  loadRecents,
  parseRecents,
  refreshLabel,
  saveRecents,
  textOrDash,
} from "./explorer-logic";

describe("parseRecents", () => {
  it("ignore un JSON corrompu ou d'un autre type", () => {
    expect(parseRecents("{pas du json")).toEqual([]);
    expect(parseRecents('{"a":1}')).toEqual([]);
    expect(parseRecents(null)).toEqual([]);
    expect(parseRecents("")).toEqual([]);
  });
  it("filtre les éléments invalides, normalise et dédoublonne", () => {
    expect(parseRecents(JSON.stringify(["Chat", 3, "", "chat ", null, "chien"]))).toEqual(["chat", "chien"]);
  });
  it("limite à 8", () => {
    const many = Array.from({ length: 20 }, (_, i) => `mot ${i}`);
    expect(parseRecents(JSON.stringify(many))).toHaveLength(RECENT_LIMIT);
  });
});

describe("addRecent", () => {
  it("place en tête sans doublon", () => {
    expect(addRecent(["a", "b", "c"], "B")).toEqual(["b", "a", "c"]);
  });
  it("limite la liste", () => {
    let list: string[] = [];
    for (let i = 0; i < 12; i++) list = addRecent(list, `mot ${i}`);
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]).toBe("mot 11");
  });
  it("ignore un mot-clé vide", () => {
    expect(addRecent(["a"], "   ")).toEqual(["a"]);
  });
});

describe("stockage", () => {
  it("lecture : stockage qui lève une erreur", () => {
    const storage = {
      getItem: vi.fn(() => {
        throw new Error("bloqué");
      }),
    };
    expect(loadRecents(storage)).toEqual([]);
    expect(loadRecents(null)).toEqual([]);
  });
  it("écriture : échec silencieux, sinon clé propre", () => {
    expect(() =>
      saveRecents(
        {
          setItem: () => {
            throw new Error("plein");
          },
        },
        ["a"],
      ),
    ).not.toThrow();
    const setItem = vi.fn();
    saveRecents({ setItem }, ["a", "b"]);
    expect(setItem).toHaveBeenCalledWith(RECENT_STORAGE_KEY, '["a","b"]');
  });
});

describe("liens et paramètres", () => {
  it("encode le mot-clé", () => {
    expect(ideasHref("site 1", "café & thé")).toBe("/seo/site%201/mots-cles/idees?mot=caf%C3%A9%20%26%20th%C3%A9");
  });
  it("lit ?mot=", () => {
    expect(initialQueryFromParam("  Chat  Noir ")).toBe("chat noir");
    expect(initialQueryFromParam(["a", "b"])).toBe("a");
    expect(initialQueryFromParam(undefined)).toBeUndefined();
    expect(initialQueryFromParam("   ")).toBeUndefined();
    expect(initialQueryFromParam("x".repeat(300))).toHaveLength(100);
  });
  it("libellé d'actualisation", () => {
    expect(refreshLabel(0.012).replace(/[  ]/g, " ")).toBe("Actualiser (≈ 0,0120 $)");
  });
  it("texte facultatif", () => {
    expect(textOrDash(null)).toBe("—");
    expect(textOrDash("  ")).toBe("—");
    expect(textOrDash("sujet")).toBe("sujet");
  });
});

describe("difficultyBar", () => {
  it("six tranches dont la somme des largeurs vaut 100", () => {
    const bar = difficultyBar(42);
    expect(bar.segments).toHaveLength(6);
    expect(bar.segments.reduce((s, x) => s + x.widthPercent, 0)).toBeCloseTo(100, 5);
  });
  it("remplit les tranches inférieures et laisse les suivantes vides", () => {
    const bar = difficultyBar(42);
    expect(bar.segments[0].fillPercent).toBe(100);
    expect(bar.segments[1].fillPercent).toBe(100);
    expect(bar.segments[2].fillPercent).toBeGreaterThan(0);
    expect(bar.segments[2].fillPercent).toBeLessThan(100);
    expect(bar.segments[3].fillPercent).toBe(0);
    expect(bar.markerPercent).toBe(42);
  });
  it("difficulté inconnue : barre vide sans repère (jamais zéro)", () => {
    const bar = difficultyBar(null);
    expect(bar.markerPercent).toBeNull();
    expect(bar.segments.every((s) => s.fillPercent === 0)).toBe(true);
  });
  it("valeurs hors intervalle ramenées dans 0-100", () => {
    expect(difficultyBar(250).markerPercent).toBe(100);
    expect(difficultyBar(-5).markerPercent).toBe(0);
  });
});
