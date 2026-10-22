import { describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { IDEAS_DEFAULT_LIMIT, IDEAS_MAX_LIMIT } from "@/lib/seo/keywords-research/cost";
import { ideasFromBody, ideasFromUrl, runFromBody, searchFromUrl, serpDetailFromUrl, serpRunFromBody, type SearchDefaults } from "./recherche-params";

const DEFAULTS: SearchDefaults = { locationCode: 2384, languageCode: "fr" };
const sp = (query: string) => new URLSearchParams(query);

function message(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(400);
    return (err as HttpError).message;
  }
  throw new Error("Aucune erreur levée.");
}

describe("searchFromUrl", () => {
  it("normalise le mot-clé et lit le lieu et la langue", () => {
    expect(searchFromUrl(sp("q=%20Chaussures%20%20Running&lieu=2250&langue=EN"), DEFAULTS)).toEqual({ query: "chaussures running", locationCode: 2250, languageCode: "en" });
  });

  it("reprend le pays et la langue du site quand ils manquent", () => {
    expect(searchFromUrl(sp("q=riz"), DEFAULTS)).toEqual({ query: "riz", locationCode: 2384, languageCode: "fr" });
  });

  it("refuse l'absence de lieu quand le pays du site n'a pas de code", () => {
    expect(message(() => searchFromUrl(sp("q=riz"), { locationCode: undefined, languageCode: "fr" }))).toBe(
      "Choisissez un lieu : le pays de ce site n'a pas de code de lieu connu.",
    );
  });

  it("refuse un mot-clé absent, un lieu illisible et une langue invalide", () => {
    expect(message(() => searchFromUrl(sp(""), DEFAULTS))).toBe("Indiquez un mot-clé.");
    expect(message(() => searchFromUrl(sp("q=riz&lieu=abc"), DEFAULTS))).toMatch(/lieu/);
    expect(message(() => searchFromUrl(sp("q=riz&langue=1"), DEFAULTS))).toMatch(/langue/);
  });
});

describe("corps des fiches et des pages de résultats", () => {
  const body = { query: "Riz", locationCode: 2250, languageCode: "fr" };

  it("lit les champs, refresh et maxCostUsd", () => {
    expect(runFromBody(body)).toEqual({ search: { query: "riz", locationCode: 2250, languageCode: "fr" }, refresh: false, maxCostUsd: undefined });
    expect(runFromBody({ ...body, refresh: true, maxCostUsd: 0.5 })).toMatchObject({ refresh: true, maxCostUsd: 0.5 });
  });

  it("refuse un corps qui n'est pas un objet, un lieu absent, un refresh ou un coût invalides", () => {
    expect(message(() => runFromBody([]))).toBe("Le corps doit être un objet JSON.");
    expect(message(() => runFromBody({ query: "riz", languageCode: "fr" }))).toMatch(/lieu/);
    expect(message(() => runFromBody({ ...body, refresh: "oui" }))).toMatch(/refresh/);
    expect(message(() => runFromBody({ ...body, maxCostUsd: -1 }))).toMatch(/coût maximal/);
    expect(message(() => runFromBody({ ...body, maxCostUsd: "1" }))).toMatch(/coût maximal/);
  });
});

describe("détail de la page de résultats", () => {
  it("vaut traffic par défaut et accepte les trois niveaux", () => {
    expect(serpDetailFromUrl(sp(""))).toBe("traffic");
    expect(serpDetailFromUrl(sp("detail=urls"))).toBe("urls");
    expect(serpRunFromBody({ query: "riz", locationCode: 1, languageCode: "fr", detail: "counts" }).detail).toBe("counts");
    expect(serpRunFromBody({ query: "riz", locationCode: 1, languageCode: "fr" }).detail).toBe("traffic");
  });

  it("refuse un niveau inconnu", () => {
    expect(message(() => serpDetailFromUrl(sp("detail=tout")))).toMatch(/niveau de détail/);
    expect(message(() => serpRunFromBody({ query: "riz", locationCode: 1, languageCode: "fr", detail: 3 }))).toMatch(/niveau de détail/);
  });
});

describe("ideasFromUrl", () => {
  it("applique les défauts", () => {
    const p = ideasFromUrl(sp("q=riz"), DEFAULTS);
    expect(p).toMatchObject({ mode: "broad", limit: IDEAS_DEFAULT_LIMIT, filter: {}, sort: { field: "volume", direction: "desc" }, page: 1, pageSize: 50, clusters: false });
  });

  it("lit mode, limite, tri, page, taille, groupes et filtre", () => {
    const p = ideasFromUrl(sp("q=riz&mode=questions&limite=300&tri=keyword&page=2&taille=20&groupes=1&volMin=100&kdMax=40&intentions=commercial&inclure=bio&exclure=sac"), DEFAULTS);
    expect(p).toMatchObject({
      mode: "questions",
      limit: 300,
      sort: { field: "keyword", direction: "asc" },
      page: 2,
      pageSize: 20,
      clusters: true,
      filter: { volumeMin: 100, difficultyMax: 40, intents: ["commercial"], include: ["bio"], exclude: ["sac"] },
    });
  });

  it("accepte les noms français de mode", () => {
    expect(ideasFromUrl(sp("q=riz&mode=expression"), DEFAULTS).mode).toBe("phrase");
  });

  it("refuse mode, limite, page, taille, tri, groupes et filtre invalides", () => {
    expect(message(() => ideasFromUrl(sp("q=riz&mode=zzz"), DEFAULTS))).toMatch(/mode est invalide/);
    expect(message(() => ideasFromUrl(sp("q=riz&limite=0"), DEFAULTS))).toMatch(/limite/);
    expect(message(() => ideasFromUrl(sp(`q=riz&limite=${IDEAS_MAX_LIMIT + 1}`), DEFAULTS))).toMatch(/limite/);
    expect(message(() => ideasFromUrl(sp("q=riz&limite=abc"), DEFAULTS))).toMatch(/limite/);
    expect(message(() => ideasFromUrl(sp("q=riz&page=0"), DEFAULTS))).toMatch(/page/);
    expect(message(() => ideasFromUrl(sp("q=riz&taille=201"), DEFAULTS))).toMatch(/taille/);
    expect(message(() => ideasFromUrl(sp("q=riz&tri=prix:desc"), DEFAULTS))).toMatch(/tri/);
    expect(message(() => ideasFromUrl(sp("q=riz&groupes=peut-etre"), DEFAULTS))).toMatch(/groupes/);
    expect(message(() => ideasFromUrl(sp("q=riz&volMin=abc"), DEFAULTS))).toMatch(/volMin/);
    expect(message(() => ideasFromUrl(sp("q=riz&volMin=10&volMax=5"), DEFAULTS))).toMatch(/volume minimal/);
  });
});

describe("ideasFromBody", () => {
  const base = { query: "riz", locationCode: 2250, languageCode: "fr" };

  it("applique les défauts", () => {
    expect(ideasFromBody(base)).toMatchObject({ mode: "broad", limit: IDEAS_DEFAULT_LIMIT, page: 1, pageSize: 50, clusters: false, refresh: false });
  });

  it("lit tous les champs du corps", () => {
    const p = ideasFromBody({ ...base, mode: "exact", limit: 100, filter: { volumeMin: 10, include: ["Bio"] }, sort: "difficulty:asc", page: 3, pageSize: 25, clusters: true, refresh: true, maxCostUsd: 1 });
    expect(p).toMatchObject({
      mode: "exact",
      limit: 100,
      filter: { volumeMin: 10, include: ["bio"] },
      sort: { field: "difficulty", direction: "asc" },
      page: 3,
      pageSize: 25,
      clusters: true,
      refresh: true,
      maxCostUsd: 1,
    });
  });

  it("refuse les valeurs invalides", () => {
    expect(message(() => ideasFromBody({ ...base, mode: "x" }))).toMatch(/mode/);
    expect(message(() => ideasFromBody({ ...base, limit: 5000 }))).toMatch(/limite/);
    expect(message(() => ideasFromBody({ ...base, limit: 1.5 }))).toMatch(/limite/);
    expect(message(() => ideasFromBody({ ...base, filter: { volumeMin: -1 } }))).toMatch(/volume minimal/);
    expect(message(() => ideasFromBody({ ...base, filter: "x" }))).toBe("Le filtre est invalide.");
    expect(message(() => ideasFromBody({ ...base, sort: 4 }))).toMatch(/tri/);
    expect(message(() => ideasFromBody({ ...base, clusters: "1" }))).toMatch(/clusters/);
    expect(message(() => ideasFromBody({ ...base, pageSize: 0 }))).toMatch(/taille/);
  });
});
