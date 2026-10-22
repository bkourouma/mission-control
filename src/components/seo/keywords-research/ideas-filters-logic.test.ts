import { describe, expect, it } from "vitest";
import type { KeywordFilter } from "@/lib/seo/keywords-research/types";
import {
  EMPTY_FILTER,
  EMPTY_FORM,
  addWords,
  countActiveFilters,
  filterSignature,
  filterToForm,
  formToFilter,
  parseNumberText,
  parseWordList,
  removeWord,
  toggleInList,
} from "./ideas-filters-logic";

const form = (patch: Partial<typeof EMPTY_FORM>) => ({ ...EMPTY_FORM, ...patch });

describe("parseNumberText", () => {
  it("vide : aucun filtre", () => {
    expect(parseNumberText("")).toBeUndefined();
    expect(parseNumberText("   ")).toBeUndefined();
  });
  it("espaces des milliers et virgule décimale", () => {
    expect(parseNumberText("12 400")).toBe(12400);
    expect(parseNumberText("12 400")).toBe(12400);
    expect(parseNumberText("1 000")).toBe(1000);
    expect(parseNumberText("1,25")).toBe(1.25);
    expect(parseNumberText("0.5")).toBe(0.5);
  });
  it("texte non numérique : NaN", () => {
    expect(parseNumberText("abc")).toBeNaN();
    expect(parseNumberText("1,2,3")).toBeNaN();
    expect(parseNumberText("1e3")).toBeNaN();
  });
});

describe("filterToForm", () => {
  it("filtre vide : formulaire vide", () => {
    expect(filterToForm(EMPTY_FILTER)).toEqual(EMPTY_FORM);
  });
  it("nombres en texte avec virgule décimale", () => {
    const f = filterToForm({ volumeMin: 100, cpcMax: 2.5, intents: ["commercial"], include: ["prix"], serpFeatures: ["video"], serpFeaturesMode: "all" });
    expect(f).toMatchObject({ volumeMin: "100", cpcMax: "2,5", intents: ["commercial"], include: ["prix"], serpFeatures: ["video"], serpFeaturesMode: "all" });
    expect(f.volumeMax).toBe("");
  });
});

describe("formToFilter", () => {
  it("formulaire vide : filtre vide", () => {
    expect(formToFilter(EMPTY_FORM)).toEqual({ ok: true, filter: {} });
  });
  it("accepte la virgule décimale du CPC et les espaces des milliers", () => {
    const r = formToFilter(form({ cpcMin: "0,50", cpcMax: "2,5", volumeMin: "1 000" }));
    expect(r).toEqual({ ok: true, filter: { cpcMin: 0.5, cpcMax: 2.5, volumeMin: 1000 } });
  });
  it("aller-retour avec filterToForm", () => {
    const filter: KeywordFilter = {
      volumeMin: 10,
      volumeMax: 5000,
      difficultyMin: 0,
      difficultyMax: 49,
      cpcMax: 1.2,
      wordsMin: 2,
      intents: ["informational", "commercial"],
      include: ["prix"],
      exclude: ["gratuit"],
      serpFeatures: ["video", "images"],
      serpFeaturesMode: "all",
    };
    const result = formToFilter(filterToForm(filter));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.filter).toEqual(filter);
  });
  it("le mode « au moins un » n'est pas écrit (valeur par défaut) et n'existe pas sans éléments", () => {
    const r = formToFilter(form({ serpFeatures: ["video"], serpFeaturesMode: "any" }));
    expect(r).toEqual({ ok: true, filter: { serpFeatures: ["video"] } });
    expect(formToFilter(form({ serpFeaturesMode: "all" }))).toEqual({ ok: true, filter: {} });
  });
  it("erreurs par champ avec les messages du contrat", () => {
    const r = formToFilter(form({ volumeMin: "abc", difficultyMax: "150", wordsMin: "0" }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.volumeMin).toBe("Le volume minimal est invalide.");
      expect(r.errors.difficultyMax).toBe("La difficulté maximale doit être comprise entre 0 et 100.");
      expect(r.errors.wordsMin).toBe("Le nombre de mots minimal doit valoir au moins 1.");
    }
  });
  it("minimum supérieur au maximum : erreur sur le champ minimum", () => {
    const r = formToFilter(form({ cpcMin: "5", cpcMax: "1" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.cpcMin).toBe("Le CPC minimal dépasse le CPC maximal.");
  });
  it("nombre de mots non entier et valeur négative", () => {
    const r = formToFilter(form({ wordsMax: "2,5", volumeMax: "-3" }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.wordsMax).toBe("Le nombre de mots maximal doit être entier.");
      expect(r.errors.volumeMax).toBe("Le volume maximal ne peut pas être négatif.");
    }
  });
  it("trop de mots à inclure", () => {
    const words = Array.from({ length: 21 }, (_, i) => `mot${i}`);
    const r = formToFilter(form({ include: words }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.include).toBe("Au plus 20 mots à inclure.");
  });
});

describe("countActiveFilters", () => {
  it("vide : 0", () => expect(countActiveFilters({})).toBe(0));
  it("un filtre par critère, minimum et maximum comptant pour un seul", () => {
    expect(countActiveFilters({ volumeMin: 1, volumeMax: 2 })).toBe(1);
    expect(countActiveFilters({ volumeMin: 0 })).toBe(1);
    expect(
      countActiveFilters({
        volumeMin: 1,
        difficultyMax: 10,
        cpcMin: 0,
        wordsMax: 3,
        intents: ["commercial"],
        include: ["a"],
        exclude: ["b"],
        serpFeatures: ["video"],
        serpFeaturesMode: "all",
      }),
    ).toBe(8);
  });
  it("listes vides et mode seul : rien", () => {
    expect(countActiveFilters({ intents: [], include: [], exclude: [], serpFeatures: [], serpFeaturesMode: "all" })).toBe(0);
  });
});

describe("parseWordList", () => {
  it("virgules, sauts de ligne, normalisation, doublons et vides", () => {
    expect(parseWordList("Prix, TARIF\n  prix  ,, avis  client \r\n")).toEqual(["prix", "tarif", "avis client"]);
    expect(parseWordList("")).toEqual([]);
    expect(parseWordList(" , \n ")).toEqual([]);
  });
  it("20 au plus", () => {
    const text = Array.from({ length: 30 }, (_, i) => `m${i}`).join(",");
    const out = parseWordList(text);
    expect(out).toHaveLength(20);
    expect(out[19]).toBe("m19");
  });
});

describe("addWords, removeWord, toggleInList", () => {
  it("ajoute sans doublon et respecte la limite de 20", () => {
    expect(addWords(["a"], "A, b")).toEqual(["a", "b"]);
    const full = Array.from({ length: 20 }, (_, i) => `m${i}`);
    expect(addWords(full, "nouveau")).toEqual(full);
  });
  it("retire un mot", () => {
    expect(removeWord(["a", "b"], "a")).toEqual(["b"]);
    expect(removeWord(["a"], "z")).toEqual(["a"]);
  });
  it("coche et décoche en gardant l'ordre du vocabulaire", () => {
    const vocab = ["x", "y", "z"] as const;
    expect(toggleInList(["z"], "x", vocab)).toEqual(["x", "z"]);
    expect(toggleInList(["x", "z"], "x", vocab)).toEqual(["z"]);
  });
});

describe("filterSignature", () => {
  it("indépendante de l'ordre des clés", () => {
    expect(filterSignature({ volumeMin: 1, cpcMax: 2 })).toBe(filterSignature({ cpcMax: 2, volumeMin: 1 }));
    expect(filterSignature({ volumeMin: 1 })).not.toBe(filterSignature({ volumeMin: 2 }));
    expect(filterSignature({})).toBe("{}");
  });
});
