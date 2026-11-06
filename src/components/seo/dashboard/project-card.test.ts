import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ProjectCard as ProjectCardData, TrafficBlock, VisibilityBlock, HealthBlock as HealthBlockData } from "@/lib/seo/dashboard-types";
import { ProjectCard } from "./project-card";

const baseHealth: HealthBlockData = {
  state: "OK",
  score: 85,
  band: "bon",
  previousScore: 80,
  change: 5,
  errors: 2,
  warnings: 10,
  notices: 5,
  pagesCrawled: 50,
  finishedAt: "2026-10-20T10:00:00.000Z",
  running: false,
};

const makeCard = (traffic: TrafficBlock, visibility: VisibilityBlock, health: HealthBlockData = baseHealth): ProjectCardData => ({
  id: "site-1",
  name: "Alliance Consultants",
  domain: "allianceconsultants.net",
  folderId: null,
  archived: false,
  hasGsc: true,
  hasUmami: true,
  health,
  traffic,
  visibility,
  speed: { state: "NO_DATA" },
  openAlerts: 0,
});

describe("ProjectCard - Rendu d'affichage et chargement des métriques", () => {
  it("Trafic complet (28 j) : affiche clics et 28 j sans badge partiel", () => {
    const traffic: TrafficBlock = {
      state: "OK",
      clicks: 1250,
      previousClicks: 1100,
      change: 0.136,
      sparkline: [10, 20, 30],
      coverageDays: 28,
      previousCoverageDays: 28,
      isPartial: false,
    };
    const visibility: VisibilityBlock = { state: "NO_KEYWORDS" };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, visibility) }));
    expect(html).toContain("1 250");
    expect(html).toContain("clics, 28 j");
    expect(html).not.toContain("partiel");
  });

  it("Trafic avec couverture partielle : affiche les jours réels et la pastille « partiel »", () => {
    const traffic: TrafficBlock = {
      state: "OK",
      clicks: 430,
      previousClicks: null,
      change: null,
      sparkline: [5, 15],
      coverageDays: 14,
      previousCoverageDays: 0,
      isPartial: true,
    };
    const visibility: VisibilityBlock = { state: "NO_KEYWORDS" };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, visibility) }));
    expect(html).toContain("430");
    expect(html).toContain("clics, 14 j");
    expect(html).toContain("partiel");
  });

  it("Trafic sans propriété Search Console : invite à configurer la propriété", () => {
    const traffic: TrafficBlock = { state: "NO_PROPERTY" };
    const visibility: VisibilityBlock = { state: "NO_KEYWORDS" };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, visibility) }));
    expect(html).toContain("Aucune propriété Search Console");
    expect(html).toContain("Ajouter la propriété");
    expect(html).toContain("href=\"/seo/site-1/parametres\"");
  });

  it("Trafic sans données importées : informe de la collecte en attente", () => {
    const traffic: TrafficBlock = { state: "NO_DATA" };
    const visibility: VisibilityBlock = { state: "NO_KEYWORDS" };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, visibility) }));
    expect(html).toContain("Collecte en attente");
    expect(html).toContain("Les premiers clics apparaîtront après la prochaine collecte.");
  });

  it("Visibilité avec positions observées et non classés : affiche pos. obs. et nombre de non classés", () => {
    const traffic: TrafficBlock = { state: "NO_DATA" };
    const visibility: VisibilityBlock = {
      state: "OK",
      tracked: 10,
      checked: 10,
      visibility: 18.5,
      change: 1.2,
      top3: 1,
      top10: 4,
      averagePosition: 91.5,
      observedAveragePosition: 15.0,
      unrankedCount: 9,
      estimatedTraffic: 120,
      sparkline: [15, 18],
      device: "desktop",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, visibility) }));
    expect(html).toContain("18,5 %");
    expect(html).toContain("10 mots-clés");
    expect(html).toContain("pos. obs. 15,0");
    expect(html).toContain("(9 non classés)");
    expect(html).toContain("top 3 : 1 · top 10 : 4");
  });

  it("Visibilité avec un seul non classé : accord au singulier", () => {
    const traffic: TrafficBlock = { state: "NO_DATA" };
    const visibility: VisibilityBlock = {
      state: "OK",
      tracked: 3,
      checked: 3,
      visibility: 25.0,
      change: null,
      top3: 1,
      top10: 2,
      averagePosition: 35.0,
      observedAveragePosition: 12.5,
      unrankedCount: 1,
      estimatedTraffic: 200,
      sparkline: [25],
      device: "mobile",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, visibility) }));
    expect(html).toContain("pos. obs. 12,5 (1 non classé)");
  });

  it("Santé avec échec récent : affiche l'avertissement de tentative récente en échec", () => {
    const healthWithFailure: HealthBlockData = {
      ...baseHealth,
      recentFailureMessage: "Erreur de connexion base de données",
    };
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard({ state: "NO_DATA" }, { state: "NO_KEYWORDS" }, healthWithFailure) }));
    expect(html).toContain("85");
    expect(html).toContain("Dernière tentative en échec : Erreur de connexion base de données");
  });
});
