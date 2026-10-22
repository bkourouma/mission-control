import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("./ideas-actions", () => ({ IdeasActionBar: () => null }));
import type { KeywordsApi } from "./api-types";
import { IdeasScreen } from "./ideas-screen";
import { IdeasTable } from "./ideas-table";
import { createDemoKeywordsApi } from "./keywords-demo";
import type { KeywordIdea } from "@/lib/seo/keywords-research/types";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

function idea(keyword: string, over: Partial<KeywordIdea> = {}): KeywordIdea {
  return {
    keyword,
    volume: 1200,
    difficulty: 42,
    difficultyLevel: "easy",
    intent: "informational",
    cpc: 1.25,
    competition: 0.3,
    wordCount: 2,
    serpFeatures: ["featured_snippet", "people_also_ask", "video"],
    ...over,
  };
}

const noop = () => {};

describe("IdeasTable", () => {
  const ideas = [idea("velo route", { trend: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }), idea("velo ville")];

  it("table accessible : légende, en-têtes, tri, cases libellées", () => {
    const h = html(createElement(IdeasTable, { ideas, selected: new Set<string>(), onSelectionChange: noop }));
    expect(h).toContain("<caption");
    expect(h).toContain('scope="col"');
    expect(h).toContain('aria-sort="none"');
    expect(h).toContain("Sélectionner « velo route »");
    expect(h).toContain("Sélectionner les idées de cette page");
    expect(h).toContain("<button");
    expect(h).toContain("1 200");
    expect(h).toContain("1,25 $");
  });

  it("n'affiche la tendance que si l'idée en a une", () => {
    const h = html(createElement(IdeasTable, { ideas, selected: new Set<string>(), onSelectionChange: noop }));
    expect(h.match(/<svg[^>]*role="img"/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
  });

  it("barre de sélection et pagination", () => {
    const many = Array.from({ length: 60 }, (_, i) => idea(`mot ${i}`));
    const h = html(createElement(IdeasTable, { ideas: many, selected: new Set(["mot 1", "mot 2"]), onSelectionChange: noop }));
    expect(h).toContain("2 sélectionnés");
    expect(h).toContain("Tout sélectionner (60)");
    expect(h).toContain("Désélectionner");
    expect(h).toContain("1–25 sur 60");
    expect(h).toContain("Suivant");
    expect(h).toContain("Précédent");
    expect(h).toContain("mot 24");
    expect(h).not.toContain("mot 25<");
  });

  it("taille de page personnalisée", () => {
    const many = Array.from({ length: 30 }, (_, i) => idea(`mot ${i}`));
    const h = html(createElement(IdeasTable, { ideas: many, selected: new Set<string>(), onSelectionChange: noop, pageSize: 10 }));
    expect(h).toContain("1–10 sur 30");
  });

  it("valeurs inconnues : tiret, jamais 0", () => {
    const h = html(createElement(IdeasTable, { ideas: [idea("inconnu", { volume: null, difficulty: null, cpc: null, intent: null, serpFeatures: [] })], selected: new Set<string>(), onSelectionChange: noop }));
    expect(h).toContain("—");
    expect(h).not.toContain("0 $");
  });

  it("état vide : message et suggestion de réinitialiser, sans table", () => {
    const h = html(createElement(IdeasTable, { ideas: [], selected: new Set<string>(), onSelectionChange: noop }));
    expect(h).toContain("Aucune idée ne correspond à vos filtres");
    expect(h).toContain("réinitialisez");
    expect(h).not.toContain("<table");
  });
});

describe("IdeasScreen", () => {
  const context = { siteId: "site-1", locationCode: 2250, languageCode: "fr" };
  const api: KeywordsApi = createDemoKeywordsApi({ latencyMs: 0 });

  it("rendu initial : barre, six onglets, bandeau de démonstration, invitation à saisir", () => {
    const h = html(createElement(IdeasScreen, { context, api }));
    expect(h).toContain("Idées de mots-clés");
    expect(h).toContain("Chercher des idées");
    expect(h).toContain('role="tablist"');
    for (const label of ["Large", "Expression", "Exacte", "Termes associés", "Suggestions de saisie", "Questions"]) expect(h).toContain(label);
    expect(h).toContain("Données de démonstration");
    expect(h).toContain("Saisissez un mot de départ");
    expect(h).not.toContain('role="alert"');
  });

  it("l'onglet demandé est ouvert", () => {
    const h = html(createElement(IdeasScreen, { context, api, initialMode: "questions" }));
    expect(h).toMatch(/aria-selected="true"[^>]*>Questions|Questions[^<]*<\/button>/);
    expect(h).toContain("questions que les internautes posent");
  });

  it("avec un mot de départ initial, la barre le reprend", () => {
    const h = html(createElement(IdeasScreen, { context, api, initialSeed: "velo électrique" }));
    expect(h).toContain("velo électrique");
  });

  it("sans api fournie, utilise l'accès par défaut sans erreur", () => {
    expect(() => html(createElement(IdeasScreen, { context }))).not.toThrow();
  });
});
