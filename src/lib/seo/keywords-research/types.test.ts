import { describe, expect, it } from "vitest";
import {
  DIFFICULTY_LEVELS,
  IDEA_MODES,
  KEYWORD_EXPORT_COLUMNS,
  KEYWORD_EXPORT_COLUMN_IDS,
  MAX_ITEMS_PER_REQUEST,
  MAX_SEEDS,
  addListItemsSchema,
  applyKeywordFilter,
  contentStrategyRequestSchema,
  keywordWordCount,
  createKeywordListSchema,
  difficultyLevel,
  keywordHandoffSchema,
  keywordSearchParamsSchema,
  normalizeKeyword,
  normalizeTag,
  parseKeywordFilter,
  updateKeywordListSchema,
  updateListItemSchema,
  type FilterableKeywordRow,
} from "./types";

describe("difficultyLevel", () => {
  it.each([
    [0, "very_easy"], [14, "very_easy"], [15, "easy"], [29, "easy"], [30, "doable"], [49, "doable"],
    [50, "hard"], [69, "hard"], [70, "very_hard"], [84, "very_hard"], [85, "extreme"], [100, "extreme"],
  ])("%s → %s", (kd, id) => {
    expect(difficultyLevel(kd)).toBe(id);
  });

  it("ramène les valeurs hors intervalle et arrondit", () => {
    expect(difficultyLevel(-20)).toBe("very_easy");
    expect(difficultyLevel(250)).toBe("extreme");
    expect(difficultyLevel(Infinity)).toBe("extreme");
    expect(difficultyLevel(14.4)).toBe("very_easy");
    expect(difficultyLevel(14.5)).toBe("easy");
  });

  it("renvoie null pour une valeur inconnue", () => {
    expect(difficultyLevel(null)).toBeNull();
    expect(difficultyLevel(undefined)).toBeNull();
    expect(difficultyLevel(Number.NaN)).toBeNull();
  });

  it("couvre 0 à 100 sans trou ni chevauchement", () => {
    expect(DIFFICULTY_LEVELS).toHaveLength(6);
    expect(DIFFICULTY_LEVELS[0].min).toBe(0);
    expect(DIFFICULTY_LEVELS[5].max).toBe(100);
    for (let i = 1; i < 6; i++) expect(DIFFICULTY_LEVELS[i].min).toBe(DIFFICULTY_LEVELS[i - 1].max + 1);
  });
});

describe("constantes", () => {
  it("modes d'idées et colonnes d'export", () => {
    expect(IDEA_MODES.map((m) => m.id)).toEqual(["broad", "phrase", "exact", "related", "suggestions", "questions"]);
    expect(KEYWORD_EXPORT_COLUMNS.map((c) => c.id)).toEqual([...KEYWORD_EXPORT_COLUMN_IDS]);
    expect(MAX_SEEDS).toBe(5);
  });
});

describe("normalisation", () => {
  it("mot-clé et étiquette", () => {
    expect(normalizeKeyword("  Chaussures   De\tRUNNING ")).toBe("chaussures de running");
    // forme décomposée (NFD) et composée (NFC) donnent la même valeur
    expect(normalizeKeyword("café")).toBe("café");
    expect(normalizeKeyword("CAFÉ ")).toBe(normalizeKeyword("Café"));
    expect(normalizeTag("  Marque   Phare ")).toBe("marque phare");
    expect(normalizeTag("   ")).toBe("");
    expect(keywordWordCount("a  b c")).toBe(3);
    expect(keywordWordCount("")).toBe(0);
  });
});

describe("parseKeywordFilter", () => {
  it("accepte un filtre vide, nul ou complet", () => {
    expect(parseKeywordFilter(undefined)).toEqual({ ok: true, filter: {} });
    expect(parseKeywordFilter({})).toEqual({ ok: true, filter: {} });
    const r = parseKeywordFilter({ volumeMin: 10, volumeMax: null, include: [" Café  Noir "], intents: ["commercial"], serpFeatures: ["video"], serpFeaturesMode: "all" });
    expect(r).toEqual({ ok: true, filter: { volumeMin: 10, include: ["café noir"], intents: ["commercial"], serpFeatures: ["video"], serpFeaturesMode: "all" } });
  });

  it.each([
    [{ volumeMin: 10, volumeMax: 5 }, "Le volume minimal dépasse le volume maximal."],
    [{ difficultyMin: 60, difficultyMax: 20 }, "La difficulté minimale dépasse la difficulté maximale."],
    [{ cpcMin: 3, cpcMax: 1 }, "Le CPC minimal dépasse le CPC maximal."],
    [{ wordsMin: 4, wordsMax: 2 }, "Le nombre de mots minimal dépasse le nombre de mots maximal."],
    [{ difficultyMax: 101 }, "La difficulté maximale doit être comprise entre 0 et 100."],
    [{ volumeMin: -1 }, "Le volume minimal ne peut pas être négatif."],
    [{ intents: ["autre"] }, "Une intention de recherche est invalide."],
    [{ serpFeatures: ["inconnu"] }, "Un élément de la page de résultats est invalide."],
    [{ include: Array.from({ length: 21 }, (_, i) => `m${i}`) }, "Au plus 20 mots à inclure."],
    [{ exclude: ["x".repeat(101)] }, "Un mot à inclure ou à exclure dépasse 100 caractères."],
    [{ include: ["  "] }, "Un mot à inclure ou à exclure est vide."],
    [{ volumeMin: "dix" }, "Le volume minimal est invalide."],
    ["texte", "Le filtre est invalide."],
    [[], "Le filtre est invalide."],
  ])("refuse %j", (input, error) => {
    expect(parseKeywordFilter(input)).toEqual({ ok: false, error });
  });
});

describe("applyKeywordFilter", () => {
  const rows: (FilterableKeywordRow & { id: number })[] = [
    { id: 1, keyword: "café noir moulu", volume: 1000, difficulty: 20, intent: "commercial", cpc: 0.5, wordCount: 3, serpFeatures: ["video", "images"] },
    { id: 2, keyword: "Cafetière italienne", volume: 50, difficulty: 70, intent: "transactional", cpc: 2, serpFeatures: ["local_pack"] },
    { id: 3, keyword: "thé vert", volume: null, difficulty: null, intent: null, cpc: null, serpFeatures: null },
  ];
  const ids = (filter: Parameters<typeof applyKeywordFilter>[1]) => applyKeywordFilter(rows, filter).map((r) => r.id);

  it("sans critère, tout passe", () => {
    expect(ids({})).toEqual([1, 2, 3]);
  });
  it("bornes incluses ; une donnée inconnue ne satisfait pas un critère", () => {
    expect(ids({ volumeMin: 50 })).toEqual([1, 2]);
    expect(ids({ volumeMax: 50 })).toEqual([2]);
    expect(ids({ difficultyMin: 20, difficultyMax: 20 })).toEqual([1]);
    expect(ids({ cpcMin: 1 })).toEqual([2]);
  });
  it("nombre de mots (calculé si absent)", () => {
    expect(ids({ wordsMin: 2, wordsMax: 2 })).toEqual([2, 3]);
    expect(ids({ wordsMin: 3 })).toEqual([1]);
  });
  it("intentions", () => {
    expect(ids({ intents: ["commercial", "transactional"] })).toEqual([1, 2]);
    expect(ids({ intents: [] })).toEqual([1, 2, 3]);
  });
  it("inclure : tous les mots, sans casse ni accents", () => {
    expect(ids({ include: ["CAFE"] })).toEqual([1, 2]);
    expect(ids({ include: ["cafe", "noir"] })).toEqual([1]);
    expect(ids({ include: ["thé"] })).toEqual([3]);
    expect(ids({ include: ["the"] })).toEqual([3]);
  });
  it("exclure : aucun des mots", () => {
    expect(ids({ exclude: ["ITALIENNE"] })).toEqual([1, 3]);
    expect(ids({ exclude: ["cafe", "vert"] })).toEqual([]);
  });
  it("éléments de la page de résultats : au moins un (défaut) ou tous", () => {
    expect(ids({ serpFeatures: ["video", "local_pack"] })).toEqual([1, 2]);
    expect(ids({ serpFeatures: ["video", "images"], serpFeaturesMode: "all" })).toEqual([1]);
    expect(ids({ serpFeatures: ["video", "local_pack"], serpFeaturesMode: "all" })).toEqual([]);
  });
  it("ne modifie pas le tableau d'origine", () => {
    applyKeywordFilter(rows, { volumeMin: 5000 });
    expect(rows).toHaveLength(3);
  });
});

describe("keywordSearchParamsSchema", () => {
  it("normalise", () => {
    const r = keywordSearchParamsSchema.parse({ query: "  Café   NOIR ", locationCode: 2250, languageCode: " FR " });
    expect(r).toEqual({ query: "café noir", locationCode: 2250, languageCode: "fr" });
  });
  it.each([
    [{ query: "   ", locationCode: 1, languageCode: "fr" }, "Indiquez un mot-clé."],
    [{ query: "x".repeat(101), locationCode: 1, languageCode: "fr" }, "Le mot-clé ne doit pas dépasser 100 caractères."],
    [{ query: "a\u0000b", locationCode: 1, languageCode: "fr" }, "Le mot-clé contient des caractères interdits."],
    [{ query: "a", locationCode: 0, languageCode: "fr" }, "Le code du lieu est invalide."],
    [{ query: "a", locationCode: 1.5, languageCode: "fr" }, "Le code du lieu est invalide."],
    [{ query: "a", locationCode: 1, languageCode: "français" }, "Le code de la langue est invalide (ex. fr)."],
  ])("refuse %j", (input, message) => {
    const r = keywordSearchParamsSchema.safeParse(input);
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe(message);
  });
  it("accepte 100 caractères exactement", () => {
    expect(keywordSearchParamsSchema.safeParse({ query: "x".repeat(100), locationCode: 1, languageCode: "fr" }).success).toBe(true);
  });
});

describe("contentStrategyRequestSchema", () => {
  const base = { locationCode: 2250, languageCode: "fr" };
  it("normalise et accepte 1 à 5 mots-clés", () => {
    expect(contentStrategyRequestSchema.parse({ ...base, seeds: [" A  b ", "c"] }).seeds).toEqual(["a b", "c"]);
    expect(contentStrategyRequestSchema.safeParse({ ...base, seeds: ["a", "b", "c", "d", "e"] }).success).toBe(true);
  });
  it("refuse 0, 6, doublons et vides", () => {
    expect(contentStrategyRequestSchema.safeParse({ ...base, seeds: [] }).success).toBe(false);
    const six = contentStrategyRequestSchema.safeParse({ ...base, seeds: ["a", "b", "c", "d", "e", "f"] });
    expect(six.error?.issues[0].message).toBe("Indiquez 1 à 5 mots-clés de départ.");
    const dup = contentStrategyRequestSchema.safeParse({ ...base, seeds: ["Café", "café "] });
    expect(dup.error?.issues[0].message).toBe("Chaque mot-clé de départ ne peut être indiqué qu'une fois.");
    expect(contentStrategyRequestSchema.safeParse({ ...base, seeds: ["a", " "] }).error?.issues[0].message).toBe("Un mot-clé de départ est vide.");
  });
});

describe("schémas de listes", () => {
  it("création", () => {
    expect(createKeywordListSchema.parse({ name: "  Ma   liste ", tags: ["A ", "a", " ", "B"] })).toEqual({ name: "Ma liste", tags: ["a", "b"] });
    expect(createKeywordListSchema.parse({ name: "x" }).tags).toEqual([]);
    expect(createKeywordListSchema.safeParse({ name: " " }).error?.issues[0].message).toBe("Indiquez le nom de la liste.");
    expect(createKeywordListSchema.safeParse({ name: "x".repeat(81) }).error?.issues[0].message).toBe("Le nom de la liste ne doit pas dépasser 80 caractères.");
    expect(createKeywordListSchema.safeParse({ name: "x", tags: ["y".repeat(41)] }).error?.issues[0].message).toBe("Une étiquette ne doit pas dépasser 40 caractères.");
    expect(createKeywordListSchema.safeParse({ name: "x", tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }).error?.issues[0].message).toBe("Au plus 20 étiquettes.");
  });
  it("modification : au moins un champ", () => {
    expect(updateKeywordListSchema.safeParse({}).error?.issues[0].message).toBe("Indiquez le nom ou les étiquettes à modifier.");
    expect(updateKeywordListSchema.parse({ tags: [] })).toEqual({ tags: [] });
  });
  it("ajout d'éléments", () => {
    const ok = addListItemsSchema.parse({ items: [{ keyword: " Café ", locationCode: 2250, languageCode: "FR", tags: ["X"], note: "n" }] });
    expect(ok.items[0]).toMatchObject({ keyword: "café", languageCode: "fr", tags: ["x"], note: "n" });
    expect(addListItemsSchema.parse({ items: [{ keyword: "a", locationCode: 1, languageCode: "fr" }] }).items[0].tags).toEqual([]);
    expect(addListItemsSchema.safeParse({ items: [] }).error?.issues[0].message).toBe("Indiquez au moins un mot-clé à ajouter.");
    const many = Array.from({ length: MAX_ITEMS_PER_REQUEST + 1 }, (_, i) => ({ keyword: `k${i}`, locationCode: 1, languageCode: "fr" }));
    expect(addListItemsSchema.safeParse({ items: many }).error?.issues[0].message).toBe("Au plus 500 mots-clés peuvent être ajoutés à la fois.");
    expect(addListItemsSchema.safeParse({ items: many.slice(0, 500) }).success).toBe(true);
    expect(addListItemsSchema.safeParse({ items: [{ keyword: "a", locationCode: 1, languageCode: "fr", note: "n".repeat(501) }] }).error?.issues[0].message).toBe("La note ne doit pas dépasser 500 caractères.");
  });
  it("accepte une fiche figée avec des chiffres nuls", () => {
    const data = { query: "a", locationCode: 1, languageCode: "fr", volume: null, globalVolume: null, trend: [], difficulty: null, difficultyLevel: null, intent: null, cpc: null, competition: null, serpFeatures: [], trafficPotential: null, parentTopic: null, collectedAt: "2026-10-22T08:00:00.000Z" };
    expect(addListItemsSchema.safeParse({ items: [{ keyword: "a", locationCode: 1, languageCode: "fr", data }] }).success).toBe(true);
  });
  it("modification d'un élément", () => {
    expect(updateListItemSchema.safeParse({}).success).toBe(false);
    expect(updateListItemSchema.parse({ note: null })).toEqual({ note: null });
    expect(updateListItemSchema.parse({ tags: ["Z"] })).toEqual({ tags: ["z"] });
  });
});

describe("keywordHandoffSchema", () => {
  it("valide la destination", () => {
    expect(keywordHandoffSchema.parse({ to: "tracking", keyword: " Café ", locationCode: 1, languageCode: "fr" }).keyword).toBe("café");
    expect(keywordHandoffSchema.safeParse({ to: "autre", keyword: "a", locationCode: 1, languageCode: "fr" }).error?.issues[0].message).toBe("La destination est invalide.");
  });
});
