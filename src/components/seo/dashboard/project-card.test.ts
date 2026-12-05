import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildTrafficBlock } from "@/lib/seo/dashboard-logic";
import { shiftDays } from "@/lib/seo/period";
import type { ProjectCard as ProjectCardData, TrafficBlock, VisibilityBlock, HealthBlock as HealthBlockData } from "@/lib/seo/dashboard-types";
import { ProjectCard, trafficEndLabel, trafficPeriodTitle } from "./project-card";

const baseHealth: HealthBlockData = {
  state: "OK",
  score: 85,
  band: "bon",
  previousScore: 80,
  change: 5,
  optimizationScore: null,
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

  it("Parcours complet chargement -> calcul -> rendu : 1 jour courant à 10 clics vs 28 jours précédents à 10 clics/j empêche d'afficher −96,4 %", () => {
    // Cas reproduit : 1 seul jour sur la période courante, 28 jours complets sur la précédente
    const currentDays = [{ date: "2026-10-18", clicks: 10 }];
    const previousDays = Array.from({ length: 28 }, (_, i) => ({ date: shiftDays("2026-08-24", i), clicks: 10 }));
    // Chargement / calcul
    const traffic = buildTrafficBlock(true, [...currentDays, ...previousDays], "2026-10-18");
    // Rendu alimenté par le résultat brut du calcul
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, { state: "NO_KEYWORDS" }) }));

    expect(html).toContain("10");
    expect(html).toContain("clics, 1 j");
    expect(html).toContain("partiel");
    expect(html).not.toContain("-96,4");
    expect(html).not.toContain("−96,4");
    expect(html).not.toContain("−96.4");
    expect(html).toContain("variation indisponible");
  });

  it("Parcours complet : coverageDays = 0 n'est pas affiché comme 28 jours", () => {
    // Seulement des données sur la période précédente, 0 jour disponible sur la période courante
    const previousDays = Array.from({ length: 28 }, (_, i) => ({ date: shiftDays("2026-08-24", i), clicks: 5 }));
    const traffic = buildTrafficBlock(true, previousDays, "2026-10-18");
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, { state: "NO_KEYWORDS" }) }));

    expect(html).toContain("clics, 0 j");
    expect(html).not.toContain("clics, 28 j");
    expect(html).toContain("aucun jour disponible");
  });

  it("Parcours complet : vrais jours à 0 sur deux périodes complètes affiche −100 %", () => {
    const zeroDays = Array.from({ length: 28 }, (_, i) => ({ date: shiftDays("2026-09-21", i), clicks: 0 }));
    const previousDays = Array.from({ length: 28 }, (_, i) => ({ date: shiftDays("2026-08-24", i), clicks: 10 }));
    const traffic = buildTrafficBlock(true, [...zeroDays, ...previousDays], "2026-10-18");
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, { state: "NO_KEYWORDS" }) }));

    expect(html).toContain("clics, 28 j");
    expect(html).not.toContain("partiel");
    expect(html).toContain("−100");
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
    expect(html).toContain("(9 Hors top 100)");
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
    expect(html).toContain("pos. obs. 12,5 (1 Hors top 100)");
  });

  it("Visibilité [10, non classé] : affiche pos. obs. 10,0 et 1 non classé", () => {
    const visibility: VisibilityBlock = {
      state: "OK",
      tracked: 2,
      checked: 2,
      visibility: 5.0,
      change: null,
      top3: 0,
      top10: 1,
      averagePosition: 55.0,
      observedAveragePosition: 10.0,
      unrankedCount: 1,
      estimatedTraffic: 50,
      sparkline: [5],
      device: "desktop",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard({ state: "NO_DATA" }, visibility) }));
    expect(html).toContain("pos. obs. 10,0 (1 Hors top 100)");
  });

  it("Visibilité : tous non classés affiche « aucune position observée » et jamais 100", () => {
    const visibility: VisibilityBlock = {
      state: "OK",
      tracked: 4,
      checked: 4,
      visibility: 0,
      change: null,
      top3: 0,
      top10: 0,
      averagePosition: 100.0,
      observedAveragePosition: null,
      unrankedCount: 4,
      estimatedTraffic: 0,
      sparkline: [0],
      device: "desktop",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard({ state: "NO_DATA" }, visibility) }));
    expect(html).toContain("aucune position observée (4 Hors top 100)");
    expect(html).not.toContain("pos. obs. 100");
  });

  it("Visibilité : un mot-clé réellement classé à 100 affiche pos. obs. 100,0", () => {
    const visibility: VisibilityBlock = {
      state: "OK",
      tracked: 1,
      checked: 1,
      visibility: 0.1,
      change: null,
      top3: 0,
      top10: 0,
      averagePosition: 100.0,
      observedAveragePosition: 100.0,
      unrankedCount: 0,
      estimatedTraffic: 1,
      sparkline: [0.1],
      device: "desktop",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(ProjectCard, { card: makeCard({ state: "NO_DATA" }, visibility) }));
    expect(html).toContain("pos. obs. 100,0");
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

describe("ProjectCard : période finie au dernier jour livré par Google", () => {
  // Fin théorique de la page (trafficRange.to) : 2026-10-18.
  const NOMINAL = "2026-10-18";
  const days = (last: string, count: number) => Array.from({ length: count }, (_, i) => ({ date: shiftDays(last, -i), clicks: 10 }));
  const render = (traffic: TrafficBlock, trafficEnd?: string) =>
    renderToStaticMarkup(createElement(ProjectCard, { card: makeCard(traffic, { state: "NO_KEYWORDS" }), trafficEnd })).replace(/&#x27;/g, "'");
  /** Texte visible du libellé sous le nombre de clics (balises retirées). */
  const label = (html: string) => (/<span>(clics,[^<]*)<\/span>/.exec(html) ?? [])[1];
  const title = (html: string) => (/title="(Période du [^"]*)"/.exec(html) ?? [])[1];
  const withoutTitles = (html: string) => html.replace(/ title="Période du [^"]*"/g, "");

  it("données à jour : libellé « clics, 28 j » sans date, rendu identique avec ou sans la fin théorique", () => {
    const traffic = buildTrafficBlock(true, days(NOMINAL, 70), NOMINAL);
    const html = render(traffic, NOMINAL);
    expect(label(html)).toBe("clics, 28 j");
    expect(html).not.toContain("jusqu'au");
    expect(html).toBe(render(traffic));
    // Seule l'infobulle change par rapport à avant : dates lisibles au lieu de AAAA-MM-JJ.
    expect(withoutTitles(html)).toBe(withoutTitles(render(traffic)));
    expect(title(html)).toBe("Période du 21 sept. au 18 oct. 2026");
  });

  it("période reculée d'un jour : « clics, 28 j jusqu'au 17 oct. », variation affichée, sans pastille « partiel »", () => {
    const traffic = buildTrafficBlock(true, days("2026-10-17", 70), "2026-10-17");
    expect(traffic).toMatchObject({ state: "OK", change: 0, isPartial: false, endDate: "2026-10-17" });
    const html = render(traffic, NOMINAL);
    expect(label(html)).toBe("clics, 28 j jusqu'au 17 oct.");
    expect(html).not.toContain("partiel");
    expect(title(html)).toBe("Période du 20 sept. au 17 oct. 2026");
    expect(html).not.toContain("—");
  });

  it("fin théorique inconnue (appelant qui ne la passe pas) : aucune date ajoutée", () => {
    const html = render(buildTrafficBlock(true, days("2026-10-17", 70), "2026-10-17"));
    expect(label(html)).toBe("clics, 28 j");
  });

  it("source arrêtée depuis 10 jours (période théorique gardée) : partielle, sans date ajoutée, comme avant", () => {
    const html = render(buildTrafficBlock(true, days("2026-10-08", 70), NOMINAL), NOMINAL);
    expect(label(html)).toBe("clics, 18 j");
    expect(html).toContain("partiel");
    expect(title(html)).toBe("Période du 21 sept. au 18 oct. 2026");
  });

  it("infobulle : année du début si elle diffère, dates brutes gardées si elles sont illisibles", () => {
    expect(trafficPeriodTitle("2025-12-10", "2026-01-06")).toBe("Période du 10 déc. 2025 au 6 janv. 2026");
    expect(trafficPeriodTitle("x", "2026-01-06")).toBe("Période du x au 2026-01-06");
    expect(trafficPeriodTitle(undefined, "2026-01-06")).toBeUndefined();
    expect(trafficEndLabel("2026-12-02", "2026-12-03")).toBe("jusqu'au 2 déc.");
    expect(trafficEndLabel("2026-12-03", "2026-12-03")).toBeUndefined();
    expect(trafficEndLabel("2026-12-02", undefined)).toBeUndefined();
  });
});
