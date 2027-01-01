import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { KeywordOverview, KeywordSerpOverview } from "@/lib/seo/keywords-research/types";
import type { KeywordsApi } from "./api-types";
import { ExplorerScreen } from "./explorer-screen";
import { KeywordOverviewCards, trendMonthRange } from "./keyword-overview-cards";
import { SearchBar } from "./search-bar";
import { SerpTop10Table } from "./serp-table";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const FULL: KeywordOverview = {
  query: "chaussures de running",
  locationCode: 2250,
  languageCode: "fr",
  volume: 12100,
  globalVolume: 20500,
  trend: [900, 950, 1000, 1100, 1200, 1300, 1250, 1180, 1100, 1050, 1000, 980],
  difficulty: 42,
  difficultyLevel: "doable",
  intent: "commercial",
  cpc: 1.25,
  competition: 0.35,
  serpFeatures: ["featured_snippet", "people_also_ask", "images", "video"],
  trafficPotential: 3400,
  parentTopic: "chaussures de sport",
  collectedAt: "2026-10-22T08:00:00.000Z",
};

const EMPTY: KeywordOverview = {
  query: "mot rare",
  locationCode: 2250,
  languageCode: "fr",
  volume: null,
  globalVolume: null,
  trend: [],
  difficulty: null,
  difficultyLevel: null,
  intent: null,
  cpc: null,
  competition: null,
  serpFeatures: [],
  trafficPotential: null,
  parentTopic: null,
  collectedAt: "2026-10-22T08:00:00.000Z",
};

describe("KeywordOverviewCards", () => {
  it("fiche complète", () => {
    const h = html(createElement(KeywordOverviewCards, { overview: FULL, fromCache: false }));
    expect(h).toContain("12 100");
    expect(h).toContain("Mondial : 20 500");
    expect(h).toContain("42 · Abordable");
    expect(h).toContain("1,25 $");
    expect(h).toContain("0,35");
    expect(h).toContain("Moyenne");
    expect(h).toContain("3 400");
    expect(h).toContain("chaussures de sport");
    expect(h).toContain("Tendance sur 12 mois");
    expect(h).toContain("grid-cols-2");
    expect(h).toContain("lg:grid-cols-4");
    // Six tranches dans la barre de difficulté, sans limite sur les éléments de la page de résultats.
    expect(h).toContain("Aide : Volume mensuel");
    expect(h).toContain("Aide : Difficulté (KD)");
    expect(h).toContain("Aide : Coût par clic (CPC)");
    expect((h.match(/<li /g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(h).not.toMatch(/\+\d+<\/li>/);
  });

  it("fiche presque vide : « — » et jamais 0", () => {
    const h = html(createElement(KeywordOverviewCards, { overview: EMPTY, fromCache: true }));
    expect(h).toContain("Donnée inconnue");
    expect(h).toContain("Difficulté inconnue");
    expect(h).toContain("Tendance indisponible");
    expect(h).toContain("Aucun élément particulier connu");
    expect(h).toContain("données du 22/10/2026");
    expect(h).not.toMatch(/>0</);
    expect(h).not.toContain("0 $");
    expect(h).toContain("Mondial : —");
  });

  it("légende des mois", () => {
    expect(trendMonthRange("2026-10-22T08:00:00.000Z", 12)).toBe("nov. 2025 à oct. 2026");
    expect(trendMonthRange("pas une date", 12)).toBe("");
    expect(trendMonthRange("2026-10-22T08:00:00.000Z", 0)).toBe("");
  });
});

const SERP: KeywordSerpOverview = {
  query: "chaussures de running",
  locationCode: 2250,
  languageCode: "fr",
  collectedAt: "2026-10-22T08:00:00.000Z",
  rows: [
    { position: 1, url: "https://www.exemple.fr/running", domain: "exemple.fr", title: "Les meilleures chaussures", estimatedTraffic: 5400, keywordsCount: 320 },
    { position: 2, url: "javascript:alert(1)", domain: null, title: "Page piégée", estimatedTraffic: null, keywordsCount: null },
    { position: 3, url: null, domain: null, title: null, estimatedTraffic: null, keywordsCount: null },
  ],
};

describe("SerpTop10Table", () => {
  const h = html(createElement(SerpTop10Table, { serp: SERP }));
  it("lien sûr avec noopener noreferrer et nouvel onglet", () => {
    expect(h).toContain('href="https://www.exemple.fr/running"');
    expect(h).toContain('rel="noopener noreferrer"');
    expect(h).toContain('target="_blank"');
    expect(h).toContain("5 400");
    expect(h).toContain("320");
  });
  it("URL dangereuse : texte sans lien", () => {
    expect(h).not.toContain('href="javascript:');
    expect(h).toContain("javascript:alert(1)");
    expect(h).toContain("Page piégée");
    expect((h.match(/<a /g) ?? []).length).toBe(1);
  });
  it("valeurs nulles en « — » et légende accessible", () => {
    expect(h).toContain("<caption");
    expect(h).toContain("premiers résultats de Google");
    expect((h.match(/>—</g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(h).toContain("overflow-x-auto");
  });
  it("aucun résultat", () => {
    expect(html(createElement(SerpTop10Table, { serp: { ...SERP, rows: [] } }))).toContain("Aucun résultat");
  });
  it("affiche la date du relevé et un avertissement quand moins de 10 résultats (Recommandation 8)", () => {
    expect(h).toContain("Recherche Google");
    expect(h).toContain("données du 22/10/2026");
    expect(h).toContain("résultats naturels récupérés sur 10 attendus");
  });
});

describe("SearchBar", () => {
  it("valeurs par défaut", () => {
    const h = html(
      createElement(SearchBar, { defaultQuery: "chat", defaultLocationCode: 2250, defaultLanguageCode: "fr", onSubmit: () => undefined }),
    );
    expect(h).toContain('value="chat"');
    expect(h).toMatch(/<option value="2250" selected="">France<\/option>/);
    expect(h).toMatch(/<option value="fr" selected="">Français<\/option>/);
    expect(h).toContain("Mot-clé");
    expect(h).toContain("Rechercher");
    expect(h).not.toContain('role="alert"');
  });
  it("quatre colonnes seulement à partir de « xl », champ « Mot-clé » d'au moins 15rem ; sur sa propre ligne en dessous", () => {
    const h = html(createElement(SearchBar, { defaultLocationCode: 2250, defaultLanguageCode: "fr", onSubmit: () => undefined }));
    expect(h).toContain("xl:grid-cols-[minmax(15rem,1fr)_");
    expect(h).toMatch(/class="[^"]*sm:col-span-3 xl:col-span-1[^"]*"><label[^>]*>Mot-clé/);
    expect(h).not.toMatch(/\blg:(grid-cols|col-span)/);
  });
  it("libellé du bouton et zone supplémentaire", () => {
    const h = html(
      createElement(SearchBar, {
        defaultLocationCode: 2250,
        defaultLanguageCode: "fr",
        submitLabel: "Trouver des idées",
        onSubmit: () => undefined,
        extra: createElement("p", null, "zone libre"),
      }),
    );
    expect(h).toContain("Trouver des idées");
    expect(h).toContain("zone libre");
  });
});

describe("ExplorerScreen", () => {
  const fakeApi = { demo: true } as unknown as KeywordsApi;
  const context = { siteId: "site-1", locationCode: 2250, languageCode: "fr" };

  it("rendu initial sans erreur : état vide avec trois exemples et aide", () => {
    const h = html(createElement(ExplorerScreen, { context, api: fakeApi }));
    expect(h).toContain("Explorer un mot-clé");
    expect(h).toContain("Quel mot-clé voulez-vous explorer ?");
    expect(h).toContain("chaussures de running");
    expect(h).toContain("assurance auto");
    expect(h).toContain("recette tarte aux pommes");
    expect(h).toContain("Que tape-t-on dans Google ?");
    expect(h).not.toContain('role="alert"');
  });

  it("affiche les requêtes du site à la place des exemples génériques", () => {
    const h = html(createElement(ExplorerScreen, { context: { ...context, exampleQueries: ["abidjan syndic", "gestion locative"] }, api: fakeApi }));
    expect(h).toContain("abidjan syndic");
    expect(h).toContain("gestion locative");
    expect(h).toContain("une requête de votre site");
    expect(h).not.toContain("assurance auto");
    expect(h).not.toContain("recette tarte aux pommes");
  });

  it("liste de requêtes vide : exemples génériques", () => {
    const h = html(createElement(ExplorerScreen, { context: { ...context, exampleQueries: [] }, api: fakeApi }));
    expect(h).toContain("assurance auto");
    expect(h).not.toContain("requête de votre site");
  });

  it("bandeau de démonstration quand api.demo est vrai", () => {
    expect(html(createElement(ExplorerScreen, { context, api: fakeApi }))).toContain("Données de démonstration");
  });

  it("pas de bandeau hors démonstration", () => {
    const real = { demo: false } as unknown as KeywordsApi;
    expect(html(createElement(ExplorerScreen, { context, api: real }))).not.toContain("Données de démonstration");
  });
});
