import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SeverityBadge } from "./badges";
import { EventCard } from "./event-card";
import { FiltersBar } from "./filters-bar";
import { JournalView, type JournalViewProps } from "./journal-view";
import { DEFAULT_FILTERS } from "./logic";
import type { JournalEventDto } from "./types";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const noop = () => {};

const event = (over: Partial<JournalEventDto> = {}): JournalEventDto => ({
  id: "e1",
  createdAt: "2026-10-31T14:05:00.000Z",
  siteId: "s1",
  siteName: "Alpha",
  recommendationId: "r1",
  type: "MERGED",
  actor: "AUTOPILOT",
  rule: null,
  severity: "INFO",
  message: "Pull request fusionnée.",
  detail: null,
  costUsd: null,
  prUrl: null,
  ...over,
});

const view = (over: Partial<JournalViewProps> = {}) =>
  html(
    createElement(JournalView, {
      loaded: true,
      error: null,
      items: [event()],
      total: 1,
      monthCostUsd: 0,
      hasMore: false,
      loadingMore: false,
      moreError: null,
      filtered: false,
      onRetry: noop,
      onLoadMore: noop,
      onReset: noop,
      ...over,
    }),
  );

describe("EventCard", () => {
  it("affiche date, site, type, acteur, gravité, message et coût vide", () => {
    const h = html(createElement(EventCard, { event: event() }));
    expect(h).toContain('dateTime="2026-10-31T14:05:00.000Z"');
    expect(h).toContain("31 oct. 2026 à 14:05");
    expect(h).toContain('href="/seo/s1"');
    expect(h).toContain(">Alpha<");
    expect(h).toContain("Proposition de modification (PR) fusionnée");
    expect(h).toContain("Autopilote");
    expect(h).toContain("Information");
    expect(h).toContain("Pull request fusionnée.");
    expect(h).toContain('href="/seo/superviseur?site=s1&amp;etape=tout"');
    expect(h).not.toContain("<details");
  });

  it("lien de pull request dans un nouvel onglet, sans opener", () => {
    const h = html(createElement(EventCard, { event: event({ prUrl: "https://github.com/o/r/pull/3" }) }));
    expect(h).toMatch(/<a href="https:\/\/github.com\/o\/r\/pull\/3" target="_blank" rel="noopener noreferrer"/);
  });

  it("refuse une adresse non http(s) et n'ajoute pas de lien superviseur sans recommandation", () => {
    const h = html(createElement(EventCard, { event: event({ prUrl: "javascript:alert(1)", recommendationId: null }) }));
    expect(h).not.toContain("javascript:");
    expect(h).not.toContain("/seo/superviseur");
  });

  it("événement sans site : « Tous les sites », pas de lien", () => {
    const h = html(createElement(EventCard, { event: event({ siteId: null, siteName: null, recommendationId: null }) }));
    expect(h).toContain("Tous les sites");
    expect(h).not.toContain('href="/seo/');
  });

  it("coût renseigné", () => {
    expect(html(createElement(EventCard, { event: event({ costUsd: 0.42 }) }))).toContain("0,42 $");
  });

  it("détail replié, échappé, jamais en HTML", () => {
    const h = html(createElement(EventCard, { event: event({ detail: '{"x":"<img src=x onerror=alert(1)>"}' }) }));
    expect(h).toContain("<details");
    expect(h).not.toMatch(/<details[^>]* open/);
    expect(h).toContain(">Détail<");
    expect(h).not.toContain("<img");
    expect(h).toContain("&lt;img");
  });

  it("règle appliquée en libellé français", () => {
    const h = html(createElement(EventCard, { event: event({ rule: "CAP_OPEN_PRS" }) }));
    expect(h).toContain("Plafond de propositions de modification (PR) ouvertes atteint pour ce site");
  });
});

describe("SeverityBadge", () => {
  it("libellés français", () => {
    expect(html(createElement(SeverityBadge, { severity: "WARNING" }))).toContain("À surveiller");
    expect(html(createElement(SeverityBadge, { severity: "CRITICAL" }))).toContain("Critique");
  });
});

describe("FiltersBar", () => {
  const sites = [{ id: "s1", name: "Alpha", domain: "alpha.test" }];
  const bar = (filters = DEFAULT_FILTERS) => html(createElement(FiltersBar, { filters, sites, onChange: noop, onReset: noop }));

  it("quatre listes étiquetées, pas de dates ni de réinitialisation par défaut", () => {
    const h = bar();
    for (const label of ["Site", "Type d'action", "Gravité", "Période"]) expect(h).toContain(`>${label}</label>`);
    expect(h).toContain("Tous les sites");
    expect(h).toContain("Information");
    expect(h).toContain("7 derniers jours");
    expect(h).not.toContain('type="date"');
    expect(h).not.toContain("Réinitialiser");
  });

  it("période personnalisée : champs de dates ; filtre actif : réinitialisation", () => {
    const h = bar({ ...DEFAULT_FILTERS, periode: "perso", du: "2026-10-01" });
    expect(h).toContain('type="date"');
    expect(h).toContain('value="2026-10-01"');
    expect(h).toContain("Réinitialiser les filtres");
  });
});

describe("JournalView", () => {
  it("liste et compteur", () => {
    const h = view({ total: 3 });
    expect(h).toContain("Journal des actions");
    expect(h).toContain("3 actions");
    expect(h).toContain("1 affichées");
    expect(h).not.toContain("Voir plus");
  });

  it("« Voir plus » quand il reste des pages, désactivé pendant le chargement", () => {
    expect(view({ hasMore: true })).toContain("Voir plus");
    const h = view({ hasMore: true, loadingMore: true });
    expect(h).toContain("Chargement…");
    expect(h).toMatch(/ disabled(=|>| )/);
  });

  it("état vide soigné", () => {
    const h = view({ items: [], total: 0, filtered: true });
    expect(h).toContain("Aucune action enregistrée pour ces filtres");
    expect(h).toContain("Réinitialiser les filtres");
  });

  it("état d'erreur avec « Réessayer »", () => {
    const h = view({ error: "Le journal n'a pas pu être chargé.", items: [] });
    expect(h).toContain('role="alert"');
    expect(h).toContain("Réessayer");
  });

  it("chargement initial : squelette occupé", () => {
    const h = view({ loaded: false, items: [] });
    expect(h).toContain('aria-busy="true"');
    expect(h).not.toContain("Aucune action");
  });

  it("coût du mois à zéro affiché", () => {
    expect(view({ monthCostUsd: 0 })).toContain("0,00 $");
    expect(view({ monthCostUsd: 3.5 })).toContain("3,50 $");
  });
});

describe("FiltersBar : aucun filtre caché sur ordinateur", () => {
  it("grille à partir de « lg » (2 colonnes, puis 3 et 5), dates personnalisées comprises", () => {
    const h = html(
      createElement(FiltersBar, { filters: { ...DEFAULT_FILTERS, periode: "perso", du: "2026-12-01", au: "2026-12-27" }, sites: [], onChange: noop, onReset: noop }),
    );
    for (const n of ["lg:[&amp;_[data-slot=scroll-row-content]]:grid-cols-2", "min-[70rem]:[&amp;_[data-slot=scroll-row-content]]:grid-cols-3"]) expect(h).toContain(n);
    for (const label of ["Site", "Type d'action", "Gravité", "Période", "Du", "Au (inclus)"]) expect(h).toContain(`>${label}</label>`);
  });
});
