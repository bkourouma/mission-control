import { describe, expect, it } from "vitest";
import { buildTrafficBlock, groupByFolder, speedBlockFromCompact, trafficRanges, visibilityBlockFromRank } from "@/lib/seo/dashboard-logic";
import { cardMatches, countCards, filterCards, hideArchived, normalizeSearch } from "@/lib/seo/dashboard-filter";
import type { ProjectCard, ProjectGroup } from "@/lib/seo/dashboard-types";
import { shiftDays } from "@/lib/seo/period";
import type { HomeSpeedCompact } from "@/lib/seo/speed/read-types";
import type { SiteRankBlockData } from "@/lib/seo/rank-metrics-types";

const TO = "2026-10-18";

/** Une ligne par jour à partir de `from`, `count` jours, avec la valeur donnée. */
function days(from: string, count: number, clicks: number) {
  return Array.from({ length: count }, (_, i) => ({ date: shiftDays(from, i), clicks }));
}

describe("trafficRanges", () => {
  it("28 jours finissant à `to`, puis les 28 jours d'avant", () => {
    const r = trafficRanges(TO);
    expect(r.current).toEqual({ from: "2026-09-21", to: TO });
    expect(r.previous).toEqual({ from: "2026-08-24", to: "2026-09-20" });
  });
});

describe("buildTrafficBlock", () => {
  it("sans propriété : NO_PROPERTY, même s'il existe des lignes", () => {
    expect(buildTrafficBlock(false, days("2026-09-21", 28, 5), TO)).toEqual({ state: "NO_PROPERTY" });
  });

  it("aucune donnée : NO_DATA", () => {
    expect(buildTrafficBlock(true, [], TO)).toEqual({ state: "NO_DATA" });
  });

  it("données hors des deux périodes : NO_DATA", () => {
    expect(buildTrafficBlock(true, days("2026-01-01", 10, 3), TO)).toEqual({ state: "NO_DATA" });
  });

  it("somme les 28 jours, compare aux 28 d'avant et donne une courbe de 28 valeurs", () => {
    const rows = [...days("2026-09-21", 28, 10), ...days("2026-08-24", 28, 8)];
    const b = buildTrafficBlock(true, rows, TO);
    expect(b).toMatchObject({ state: "OK", clicks: 280, previousClicks: 224 });
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.change).toBeCloseTo(0.25, 5);
    expect(b.sparkline).toHaveLength(28);
    expect(b.sparkline.every((v) => v === 10)).toBe(true);
  });

  it("période précédente vide : previousClicks et change à null", () => {
    const b = buildTrafficBlock(true, days("2026-09-21", 28, 4), TO);
    expect(b).toMatchObject({ state: "OK", clicks: 112, previousClicks: null, change: null });
  });

  it("période précédente à zéro clic : change à null (pas de division par zéro)", () => {
    const b = buildTrafficBlock(true, [...days("2026-09-21", 28, 4), ...days("2026-08-24", 28, 0)], TO);
    expect(b).toMatchObject({ state: "OK", previousClicks: 0, change: null });
  });

  it("jours manquants laissés à null dans la courbe, jours réels à zéro préservés", () => {
    const b = buildTrafficBlock(true, [{ date: TO, clicks: 9 }, { date: "2026-09-21", clicks: 2 }, { date: "2026-09-25", clicks: 0 }], TO);
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.sparkline[0]).toBe(2);
    expect(b.sparkline[27]).toBe(9);
    expect(b.sparkline[4]).toBe(0); // vrai jour à 0
    expect(b.sparkline[10]).toBeNull(); // jour non collecté / manquant
    expect(b.clicks).toBe(11);
    expect(b.coverageDays).toBe(3);
    expect(b.isPartial).toBe(true);
  });

  it("clics actuels absents (0 jour disponible) : isPartial à true, coverageDays 0 et change à null", () => {
    const b = buildTrafficBlock(true, days("2026-08-24", 28, 5), TO);
    expect(b).toMatchObject({ state: "OK", clicks: 0, coverageDays: 0, previousClicks: 140, change: null, isPartial: true });
  });

  it("vrais jours importés à zéro clic sur 28 jours : comparables et variation de −100 %", () => {
    const rows = [...days("2026-09-21", 28, 0), ...days("2026-08-24", 28, 10)];
    const b = buildTrafficBlock(true, rows, TO);
    expect(b).toMatchObject({ state: "OK", clicks: 0, coverageDays: 28, previousClicks: 280, previousCoverageDays: 28, isPartial: false });
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.change).toBe(-1);
  });

  it("1 jour courant à 10 clics vs 28 jours précédents à 10 clics/j : bloque le faux −96,4 % (change à null)", () => {
    const rows = [{ date: TO, clicks: 10 }, ...days("2026-08-24", 28, 10)];
    const b = buildTrafficBlock(true, rows, TO);
    expect(b).toMatchObject({
      state: "OK",
      clicks: 10,
      previousClicks: 280,
      coverageDays: 1,
      previousCoverageDays: 28,
      isPartial: true,
      change: null, // Bloqué : évite d'afficher −96,4 % trompeur sur une période incomplète
    });
  });

  it("ignore les lignes des jours trop récents ou trop anciens", () => {
    const rows = [{ date: "2026-10-19", clicks: 999 }, { date: "2026-08-23", clicks: 999 }, { date: TO, clicks: 1 }];
    expect(buildTrafficBlock(true, rows, TO)).toMatchObject({ state: "OK", clicks: 1, previousClicks: null });
  });

  it("bloque la comparaison de variation (change à null) si la période précédente est partielle", () => {
    // 28 jours actuels complets, mais seulement 5 jours enregistrés pour la période précédente
    const rows = [...days("2026-09-21", 28, 10), ...days("2026-08-24", 5, 10)];
    const b = buildTrafficBlock(true, rows, TO);
    expect(b).toMatchObject({
      state: "OK",
      clicks: 280,
      previousClicks: 50,
      change: null, // comparaison bloquée car 5 != 28 jours
      previousCoverageDays: 5,
      isPartial: false,
    });
  });

  it("signale une couverture partielle (isPartial: true) si la période courante a des jours manquants", () => {
    const rows = [{ date: TO, clicks: 5 }];
    const b = buildTrafficBlock(true, rows, TO);
    expect(b).toMatchObject({
      state: "OK",
      clicks: 5,
      coverageDays: 1,
      isPartial: true,
    });
  });
});

const rank = (over: Partial<SiteRankBlockData> = {}): SiteRankBlockData => ({
  siteId: "s1",
  hasData: true,
  trackedKeywords: 4,
  lastWeek: "2026-10-12",
  visibilityPct: 12.5,
  previousVisibilityPct: null,
  averagePosition: 7.4,
  previousAveragePosition: null,
  estimatedTraffic: 320,
  checkedKeywords: 3,
  top3: 1,
  top10: 2,
  sparkline: [12.5],
  device: "mobile",
  ...over,
});

describe("visibilityBlockFromRank", () => {
  it("aucun résumé ou aucun mot-clé suivi : NO_KEYWORDS", () => {
    expect(visibilityBlockFromRank(undefined)).toEqual({ state: "NO_KEYWORDS" });
    expect(visibilityBlockFromRank(rank({ trackedKeywords: 0, hasData: false, lastWeek: null, visibilityPct: null }))).toEqual({ state: "NO_KEYWORDS" });
  });

  it("mots-clés suivis sans relevé : NO_CHECK avec le nombre suivi", () => {
    expect(visibilityBlockFromRank(rank({ trackedKeywords: 2, hasData: false, lastWeek: null, visibilityPct: null }))).toEqual({ state: "NO_CHECK", tracked: 2 });
  });

  it("premier relevé sans précédent : OK, écart null, lundi de la dernière semaine", () => {
    const b = visibilityBlockFromRank(rank());
    expect(b).toEqual({
      state: "OK",
      tracked: 4,
      checked: 3,
      visibility: 12.5,
      change: null,
      top3: 1,
      top10: 2,
      averagePosition: 7.4,
      observedAveragePosition: null,
      unrankedCount: 0,
      estimatedTraffic: 320,
      sparkline: [12.5],
      device: "mobile",
      lastCheckAt: "2026-10-12T00:00:00.000Z",
    });
  });

  it("variation : visibilité moins la semaine précédente, arrondie à 1 décimale (négative possible)", () => {
    const up = visibilityBlockFromRank(rank({ visibilityPct: 12.5, previousVisibilityPct: 9.1 }));
    const down = visibilityBlockFromRank(rank({ visibilityPct: 8, previousVisibilityPct: 8.3 }));
    expect(up).toMatchObject({ state: "OK", change: 3.4 });
    expect(down).toMatchObject({ state: "OK", change: -0.3 });
  });

  it("position moyenne et trafic estimé inconnus restent null ; courbe limitée à 12 semaines", () => {
    const b = visibilityBlockFromRank(rank({ averagePosition: null, estimatedTraffic: null, sparkline: Array.from({ length: 14 }, (_, i) => i) }));
    if (b.state !== "OK") throw new Error("état inattendu");
    expect(b.averagePosition).toBeNull();
    expect(b.estimatedTraffic).toBeNull();
    expect(b.sparkline).toEqual(Array.from({ length: 12 }, (_, i) => i + 2));
  });
});

const card = (over: Partial<ProjectCard> & { id: string; name: string }): ProjectCard => ({
  domain: `${over.id}.com`,
  folderId: null,
  archived: false,
  hasGsc: true,
  hasUmami: true,
  health: { state: "NO_AUDIT" },
  traffic: { state: "NO_DATA" },
  visibility: { state: "NO_KEYWORDS" },
  speed: { state: "NO_DATA" },
  openAlerts: 0,
  ...over,
});

describe("groupByFolder", () => {
  const folders = [
    { id: "f2", name: "Zèbre", position: 1 },
    { id: "f1", name: "Alpha", position: 0 },
    { id: "f3", name: "Vide", position: 2 },
  ];

  it("dossiers par position, « Sans dossier » en dernier, dossiers vides omis, cartes triées par nom (fr)", () => {
    const groups = groupByFolder(
      [
        card({ id: "a", name: "Zeta", folderId: "f1" }),
        card({ id: "b", name: "Élan", folderId: "f1" }),
        card({ id: "c", name: "Écho", folderId: "f1" }),
        card({ id: "d", name: "Orphelin" }),
        card({ id: "e", name: "Beta", folderId: "f2" }),
      ],
      folders,
    );
    expect(groups.map((g) => g.name)).toEqual(["Alpha", "Zèbre", "Sans dossier"]);
    expect(groups[0].cards.map((c) => c.name)).toEqual(["Écho", "Élan", "Zeta"]);
    expect(groups[2].folderId).toBeNull();
  });

  it("dossier inconnu : la carte va dans « Sans dossier »", () => {
    const groups = groupByFolder([card({ id: "a", name: "A", folderId: "disparu" })], folders);
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe("Sans dossier");
  });

  it("aucune carte : aucun groupe", () => {
    expect(groupByFolder([], folders)).toEqual([]);
  });
});

describe("filtre texte", () => {
  const groups: ProjectGroup[] = [
    {
      folderId: "f1",
      name: "Santé",
      cards: [card({ id: "c1", name: "Clinique Étoile", domain: "clinique-etoile.ci" }), card({ id: "c2", name: "Pharmacie", domain: "pharma.ci", archived: true })],
    },
    { folderId: null, name: "Sans dossier", cards: [card({ id: "c3", name: "Boutique", domain: "boutique.com" })] },
  ];
  const ids = (gs: ProjectGroup[]) => gs.flatMap((g) => g.cards.map((c) => c.id));

  it("normalise casse, accents et espaces", () => {
    expect(normalizeSearch("  ÉTOILE   Clinique ")).toBe("etoile clinique");
  });

  it("insensible à la casse et aux accents, sur le nom", () => {
    expect(ids(filterCards(groups, "ETOILE"))).toEqual(["c1"]);
    expect(ids(filterCards(groups, "étoile"))).toEqual(["c1"]);
  });

  it("porte aussi sur le domaine ; plusieurs mots = tous requis", () => {
    expect(ids(filterCards(groups, "boutique.com"))).toEqual(["c3"]);
    expect(cardMatches(groups[0].cards[0], "clinique ci")).toBe(true);
    expect(cardMatches(groups[0].cards[0], "clinique com")).toBe(false);
  });

  it("recherche vide : groupes inchangés ; aucun résultat : liste vide ; dossiers vidés omis", () => {
    expect(filterCards(groups, "   ")).toBe(groups);
    expect(filterCards(groups, "zzz")).toEqual([]);
    expect(filterCards(groups, "boutique").map((g) => g.name)).toEqual(["Sans dossier"]);
  });

  it("hideArchived retire les archivés et les dossiers qui n'en contiennent que ; countCards compte", () => {
    expect(countCards(groups)).toBe(3);
    expect(countCards(hideArchived(groups))).toBe(2);
    const onlyArchived: ProjectGroup[] = [{ folderId: "x", name: "X", cards: [card({ id: "z", name: "Z", archived: true })] }];
    expect(hideArchived(onlyArchived)).toEqual([]);
  });
});

const compact = (over: Partial<HomeSpeedCompact> = {}): HomeSpeedCompact => ({
  siteId: "s1",
  date: "2026-10-18",
  lcpMs: 2400,
  inpMs: 180,
  cls: 0.08,
  scope: "URL",
  labScore: 87,
  rating: "good",
  ratingSource: "crux",
  error: null,
  ...over,
});

describe("speedBlockFromCompact", () => {
  it("aucune mesure : NO_DATA si la clé est configurée, NO_KEY sinon", () => {
    expect(speedBlockFromCompact(null, true)).toEqual({ state: "NO_DATA" });
    expect(speedBlockFromCompact(null, false)).toEqual({ state: "NO_KEY" });
  });
  it("dernière mesure en échec : FAILED avec le message, même sans clé", () => {
    expect(speedBlockFromCompact(compact({ error: "Google n'a pas répondu." }), true)).toEqual({ state: "FAILED", message: "Google n'a pas répondu." });
    expect(speedBlockFromCompact(compact({ error: "  " }), false)).toEqual({ state: "FAILED", message: "La dernière mesure de vitesse a échoué." });
  });
  it("mesure réussie : OK avec les indicateurs, la note et sa source (même sans clé)", () => {
    const expected = { state: "OK", date: "2026-10-18", rating: "good", ratingSource: "crux", labScore: 87, lcpMs: 2400, inpMs: 180, cls: 0.08, scope: "URL" };
    expect(speedBlockFromCompact(compact(), true)).toEqual(expected);
    expect(speedBlockFromCompact(compact(), false)).toEqual(expected);
  });
  it("sans CrUX : note de laboratoire, valeurs nulles conservées", () => {
    const b = speedBlockFromCompact(compact({ lcpMs: null, inpMs: null, cls: null, scope: null, rating: "needs-improvement", ratingSource: "lab" }), true);
    expect(b).toMatchObject({ state: "OK", rating: "needs-improvement", ratingSource: "lab", lcpMs: null, scope: null, labScore: 87 });
  });
});
