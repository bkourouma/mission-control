import { describe, expect, it } from "vitest";
import {
  DEFAULT_SORT,
  FilterInputError,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  filterFromSearchParams,
  filterSortPaginate,
  filterToSearchParams,
  formatSort,
  listItemToRow,
  paginate,
  parseSort,
  sortRows,
} from "./filters";
import type { KeywordFilter, KeywordListItemDto, KeywordOverview } from "./types";

interface Row {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  intent: "informational" | "commercial" | null;
  cpc: number | null;
  competition: number | null;
  serpFeatures: ("images" | "video" | "local_pack")[];
}

const row = (keyword: string, p: Partial<Row> = {}): Row => ({
  keyword,
  volume: null,
  difficulty: null,
  intent: null,
  cpc: null,
  competition: null,
  serpFeatures: [],
  ...p,
});

const ROWS: Row[] = [
  row("chaussures de running", { volume: 1000, difficulty: 40, intent: "commercial", cpc: 1.5, competition: 0.8, serpFeatures: ["images", "video"] }),
  row("running", { volume: 5000, difficulty: 80, intent: "informational", cpc: 0.5, competition: 0.2, serpFeatures: ["video"] }),
  row("éco running tips", { volume: 300, difficulty: 10, intent: "informational", cpc: 0, competition: 0, serpFeatures: [] }),
  row("inconnu", {}),
];

const keywords = (rows: { keyword: string }[]) => rows.map((r) => r.keyword);
const run = (filter: KeywordFilter) => filterSortPaginate(ROWS, { filter, sort: { field: "keyword", direction: "asc" } });

describe("filterSortPaginate : critères du filtre", () => {
  it("sans filtre, tout passe et total = filtered", () => {
    const out = filterSortPaginate(ROWS);
    expect(out.total).toBe(4);
    expect(out.filtered).toBe(4);
  });
  it("volume : l'inconnu ne satisfait jamais un critère renseigné", () => {
    expect(keywords(run({ volumeMin: 500 }).rows)).toEqual(["chaussures de running", "running"]);
    expect(keywords(run({ volumeMax: 400 }).rows)).toEqual(["éco running tips"]);
  });
  it("difficulté, cpc (0 est une vraie valeur), mots", () => {
    expect(keywords(run({ difficultyMin: 30, difficultyMax: 60 }).rows)).toEqual(["chaussures de running"]);
    expect(keywords(run({ cpcMax: 0 }).rows)).toEqual(["éco running tips"]);
    expect(keywords(run({ wordsMin: 3 }).rows)).toEqual(["chaussures de running", "éco running tips"]);
    expect(keywords(run({ wordsMax: 1 }).rows)).toEqual(["inconnu", "running"]);
  });
  it("intentions", () => {
    expect(keywords(run({ intents: ["commercial"] }).rows)).toEqual(["chaussures de running"]);
  });
  it("inclure et exclure, sans accents ni casse", () => {
    expect(keywords(run({ include: ["ECO"] }).rows)).toEqual(["éco running tips"]);
    expect(keywords(run({ include: ["running"], exclude: ["Chaussures"] }).rows)).toEqual(["éco running tips", "running"]);
  });
  it("éléments de la page de résultats, modes all et any", () => {
    expect(keywords(run({ serpFeatures: ["images", "video"], serpFeaturesMode: "all" }).rows)).toEqual(["chaussures de running"]);
    expect(keywords(run({ serpFeatures: ["images", "video"], serpFeaturesMode: "any" }).rows)).toEqual(["chaussures de running", "running"]);
  });
  it("total compte avant filtre, filtered après", () => {
    const out = run({ volumeMin: 500 });
    expect(out.total).toBe(4);
    expect(out.filtered).toBe(2);
  });
  it("ne modifie pas l'entrée", () => {
    const copy = JSON.stringify(ROWS);
    filterSortPaginate(ROWS, { filter: { volumeMin: 1 }, sort: { field: "volume", direction: "asc" } });
    expect(JSON.stringify(ROWS)).toBe(copy);
  });
});

describe("sortRows", () => {
  it("volume décroissant par défaut, inconnu en dernier", () => {
    expect(keywords(sortRows(ROWS, DEFAULT_SORT))).toEqual(["running", "chaussures de running", "éco running tips", "inconnu"]);
  });
  it("les nuls restent en dernier en croissant aussi", () => {
    expect(keywords(sortRows(ROWS, { field: "volume", direction: "asc" }))).toEqual(["éco running tips", "chaussures de running", "running", "inconnu"]);
  });
  it("un zéro n'est pas un inconnu", () => {
    expect(keywords(sortRows(ROWS, { field: "cpc", direction: "asc" }))[0]).toBe("éco running tips");
  });
  it("accents et casse ignorés : « éco » avant « zèbre »", () => {
    const rows = [row("zèbre"), row("Éco"), row("abc")];
    expect(keywords(sortRows(rows, { field: "keyword", direction: "asc" }))).toEqual(["abc", "Éco", "zèbre"]);
    expect(keywords(sortRows(rows, { field: "keyword", direction: "desc" }))).toEqual(["zèbre", "Éco", "abc"]);
  });
  it("tri stable : l'ordre d'origine départage les égalités, dans les deux sens", () => {
    const rows = [row("b", { volume: 1 }), row("a", { volume: 1 }), row("c", { volume: 1 }), row("é", { volume: null }), row("d", { volume: null })];
    expect(keywords(sortRows(rows, { field: "volume", direction: "asc" }))).toEqual(["b", "a", "c", "é", "d"]);
    expect(keywords(sortRows(rows, { field: "volume", direction: "desc" }))).toEqual(["b", "a", "c", "é", "d"]);
    const same = [row("Éco"), row("eco"), row("ECO")];
    expect(keywords(sortRows(same, { field: "keyword", direction: "asc" }))).toEqual(["Éco", "eco", "ECO"]);
  });
  it("wordCount calculé quand il manque", () => {
    expect(keywords(sortRows(ROWS, { field: "wordCount", direction: "desc" }))[0]).toBe("chaussures de running");
  });
  it("ne modifie pas l'entrée", () => {
    const before = keywords(ROWS);
    sortRows(ROWS, { field: "keyword", direction: "desc" });
    expect(keywords(ROWS)).toEqual(before);
  });
});

describe("parseSort / formatSort", () => {
  it("valeur absente → tri par défaut", () => {
    expect(parseSort(undefined)).toEqual(DEFAULT_SORT);
    expect(parseSort(null)).toEqual(DEFAULT_SORT);
    expect(parseSort("  ")).toEqual(DEFAULT_SORT);
  });
  it("round-trip pour tous les champs et sens", () => {
    for (const field of ["keyword", "volume", "difficulty", "cpc", "competition", "wordCount"] as const) {
      for (const direction of ["asc", "desc"] as const) {
        expect(parseSort(formatSort({ field, direction }))).toEqual({ field, direction });
      }
    }
  });
  it("sens omis : défaut raisonnable", () => {
    expect(parseSort("keyword")).toEqual({ field: "keyword", direction: "asc" });
    expect(parseSort("cpc")).toEqual({ field: "cpc", direction: "desc" });
  });
  it("champ ou sens invalide → erreur française", () => {
    expect(() => parseSort("prix:asc")).toThrow(FilterInputError);
    expect(() => parseSort("prix:asc")).toThrow(/champ de tri/);
    expect(() => parseSort("volume:haut")).toThrow(/sens du tri/);
    expect(() => parseSort("volume:asc:x")).toThrow(FilterInputError);
    expect(() => parseSort("__proto__:asc")).toThrow(FilterInputError);
    expect(() => parseSort("v".repeat(5000))).toThrow(FilterInputError);
  });
});

describe("paginate", () => {
  const rows = Array.from({ length: 120 }, (_, i) => i);
  it("valeurs par défaut", () => {
    const p = paginate(rows, undefined, undefined);
    expect(p.pageSize).toBe(PAGE_SIZE_DEFAULT);
    expect(p.pageCount).toBe(3);
    expect(p.rows).toHaveLength(50);
    expect(p.total).toBe(120);
  });
  it("dernière page partielle", () => {
    expect(paginate(rows, 3, 50).rows).toHaveLength(20);
  });
  it("hors bornes ramenée dans les bornes", () => {
    expect(paginate(rows, 99, 50).page).toBe(3);
    expect(paginate(rows, 0, 50).page).toBe(1);
    expect(paginate(rows, -4, 50).page).toBe(1);
    expect(paginate(rows, Number.NaN, 50).page).toBe(1);
    expect(paginate(rows, 1.9, 50).page).toBe(1);
  });
  it("taille bornée", () => {
    expect(paginate(rows, 1, 100000).pageSize).toBe(PAGE_SIZE_MAX);
    expect(paginate(rows, 1, 0).pageSize).toBe(1);
    expect(paginate(rows, 1, Number.NaN).pageSize).toBe(PAGE_SIZE_DEFAULT);
    expect(paginate(rows, 1, Number.POSITIVE_INFINITY).pageSize).toBe(PAGE_SIZE_DEFAULT);
  });
  it("zéro ligne : une page vide", () => {
    const p = paginate([], 5, 50);
    expect(p).toMatchObject({ rows: [], page: 1, pageCount: 1, total: 0 });
  });
  it("combinée au filtre", () => {
    const many = Array.from({ length: 130 }, (_, i) => row(`mot ${i}`, { volume: i }));
    const out = filterSortPaginate(many, { filter: { volumeMin: 30 }, sort: { field: "volume", direction: "asc" }, page: 2, pageSize: 40 });
    expect(out).toMatchObject({ total: 130, filtered: 100, page: 2, pageSize: 40, pageCount: 3 });
    expect(out.rows[0]?.keyword).toBe("mot 70");
  });
});

describe("filtre ↔ URL", () => {
  const FILTERS: KeywordFilter[] = [
    {},
    { volumeMin: 100 },
    { volumeMin: 100, volumeMax: 10000 },
    { difficultyMin: 0, difficultyMax: 29.5 },
    { intents: ["commercial", "transactional"] },
    { cpcMin: 0.25, cpcMax: 12 },
    { wordsMin: 2, wordsMax: 6 },
    { include: ["chaussures", "pas cher"], exclude: ["occasion", "a,b"] },
    { serpFeatures: ["images", "video"], serpFeaturesMode: "all" },
    { serpFeatures: ["local_pack"], serpFeaturesMode: "any" },
    {
      volumeMin: 10,
      volumeMax: 99999,
      difficultyMin: 5,
      difficultyMax: 70,
      intents: ["informational"],
      cpcMin: 0,
      cpcMax: 3.14,
      wordsMin: 1,
      wordsMax: 9,
      include: ["a", "éè"],
      exclude: ["zz"],
      serpFeatures: ["ai_overview", "people_also_ask"],
      serpFeaturesMode: "any",
    },
  ];

  it("round-trip exact sur une dizaine de filtres", () => {
    for (const filter of FILTERS) {
      const sp = filterToSearchParams(filter);
      const reparsed = new URLSearchParams(sp.toString());
      const out = filterFromSearchParams(reparsed);
      expect(out).toEqual({ ok: true, filter });
    }
  });
  it("utilise les noms de paramètres français", () => {
    const sp = filterToSearchParams({ volumeMin: 1, difficultyMax: 2, cpcMin: 3, wordsMax: 4, include: ["a", "b"], exclude: ["c"], intents: ["commercial", "informational"], serpFeatures: ["video"], serpFeaturesMode: "all" });
    expect(sp.get("volMin")).toBe("1");
    expect(sp.get("kdMax")).toBe("2");
    expect(sp.get("cpcMin")).toBe("3");
    expect(sp.get("motsMax")).toBe("4");
    expect(sp.getAll("inclure")).toEqual(["a", "b"]);
    expect(sp.getAll("exclure")).toEqual(["c"]);
    expect(sp.get("intentions")).toBe("commercial,informational");
    expect(sp.get("elements")).toBe("video");
    expect(sp.get("elementsMode")).toBe("all");
  });
  it("conserve les autres paramètres et remplace les anciens filtres", () => {
    const into = new URLSearchParams("page=2&volMin=5&inclure=vieux");
    filterToSearchParams({ volumeMax: 9 }, into);
    expect(into.get("page")).toBe("2");
    expect(into.has("volMin")).toBe(false);
    expect(into.has("inclure")).toBe(false);
    expect(into.get("volMax")).toBe("9");
  });
  it("ignore les paramètres vides", () => {
    const out = filterFromSearchParams(new URLSearchParams("volMin=&inclure=&intentions=,&elements=&elementsMode="));
    expect(out).toEqual({ ok: true, filter: {} });
  });
  it("nombre illisible → erreur française", () => {
    const out = filterFromSearchParams(new URLSearchParams("volMin=abc"));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error).toMatch(/volMin/);
    expect(filterFromSearchParams(new URLSearchParams("cpcMax=0x10")).ok).toBe(false);
    expect(filterFromSearchParams(new URLSearchParams("kdMin=Infinity")).ok).toBe(false);
  });
  it("le premier message de parseKeywordFilter est renvoyé tel quel", () => {
    expect(filterFromSearchParams(new URLSearchParams("volMin=10&volMax=5"))).toEqual({ ok: false, error: "Le volume minimal dépasse le volume maximal." });
    const bad = filterFromSearchParams(new URLSearchParams("intentions=magique"));
    expect(bad).toEqual({ ok: false, error: "Une intention de recherche est invalide." });
    expect(filterFromSearchParams(new URLSearchParams("elements=zzz")).ok).toBe(false);
    expect(filterFromSearchParams(new URLSearchParams("elements=video&elementsMode=tous")).ok).toBe(false);
  });
  it("entrées hostiles : très longues, caractères de contrôle, __proto__", () => {
    const long = "x".repeat(100_000);
    expect(filterFromSearchParams(new URLSearchParams({ inclure: long })).ok).toBe(false);
    expect(filterFromSearchParams(new URLSearchParams({ volMin: "9".repeat(100_000) })).ok).toBe(false);
    const control = filterFromSearchParams(new URLSearchParams({ inclure: "a\u0000b\u0007\n\tc" }));
    expect(control.ok).toBe(true);
    const many = new URLSearchParams();
    for (let i = 0; i < 100; i++) many.append("exclure", `m${i}`);
    expect(filterFromSearchParams(many).ok).toBe(false);
    const proto = filterFromSearchParams(new URLSearchParams("__proto__=1&constructor=2&inclure=__proto__&intentions=__proto__"));
    expect(proto.ok).toBe(false);
    const protoWord = filterFromSearchParams(new URLSearchParams("inclure=__proto__"));
    expect(protoWord).toEqual({ ok: true, filter: { include: ["__proto__"] } });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(Object.prototype)).toEqual([]);
  });
});

describe("listItemToRow", () => {
  const overview: KeywordOverview = {
    query: "running",
    locationCode: 2250,
    languageCode: "fr",
    volume: 900,
    globalVolume: null,
    trend: [],
    difficulty: 33,
    difficultyLevel: "doable",
    intent: "commercial",
    cpc: 1.2,
    competition: 0.4,
    serpFeatures: ["video"],
    trafficPotential: null,
    parentTopic: null,
    collectedAt: "2026-10-01T00:00:00.000Z",
  };
  const item = (keyword: string, data: KeywordOverview | null): KeywordListItemDto => ({
    id: "i1",
    listId: "l1",
    keyword,
    locationCode: 2250,
    locationLabel: null,
    languageCode: "fr",
    data,
    dataAt: data ? data.collectedAt : null,
    tags: [],
    note: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  });

  it("reprend les chiffres figés", () => {
    expect(listItemToRow(item("chaussures de running", overview))).toEqual({
      keyword: "chaussures de running",
      volume: 900,
      difficulty: 33,
      intent: "commercial",
      cpc: 1.2,
      competition: 0.4,
      wordCount: 3,
      serpFeatures: ["video"],
    });
  });
  it("données absentes → champs nuls (jamais 0)", () => {
    const r = listItemToRow(item("sans chiffres", null));
    expect(r).toMatchObject({ volume: null, difficulty: null, intent: null, cpc: null, competition: null, wordCount: 2 });
    expect(filterSortPaginate([r], { filter: { volumeMax: 100 } }).filtered).toBe(0);
  });
});
