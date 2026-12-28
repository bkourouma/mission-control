import { describe, expect, it } from "vitest";
import { OVERVIEW_INDICATORS, type OverviewRow, type WeeklyIndicators } from "@/lib/seo/rank-metrics-types";
import {
  availableIndicators,
  checkedLine,
  comparedToLabel,
  competitorPosition,
  devicesText,
  effectiveIndicator,
  featuresText,
  filteredCountLabel,
  formatIndicator,
  hasEnoughWeeks,
  indicatorSeries,
  intentLabel,
  keywordDescription,
  keywordDetailLabel,
  lastWeekBasisLabel,
  otherDeviceText,
  placeText,
  positionCsv,
  quotedQueryWithPlace,
  rowCarriedText,
  rowCheckedCsv,
  rowCheckedLabel,
  rowStaleText,
  tagsText,
  targetPageLabel,
  trackedCountLabel,
} from "./logic";

const week = (w: string, over: Partial<WeeklyIndicators> = {}): WeeklyIndicators => ({
  week: w,
  checked: 10,
  visibilityPct: 12.5,
  estimatedTraffic: 300,
  averagePosition: 14.2,
  shareOfVoicePct: null,
  ranked: 8,
  top3: 2,
  top10: 5,
  ...over,
});

const row = (over: Partial<OverviewRow> = {}): OverviewRow => ({
  keywordId: "k",
  query: "q",
  tags: ["a", "b"],
  position: 3,
  checked: true,
  previousPosition: null,
  places: null,
  kind: null,
  competitorPositions: { "x.com": 4 },
  volume: null,
  difficulty: null,
  intent: "commercial",
  cpc: null,
  features: ["images", "video"],
  ownFeatures: [],
  url: null,
  targetPage: null,
  estimatedTraffic: null,
  week: null,
  ...over,
});

describe("indicatorSeries", () => {
  it("une série par indicateur, valeurs nulles omises", () => {
    const [s] = indicatorSeries("shareOfVoice", [week("2026-10-05"), week("2026-10-12", { shareOfVoicePct: 20 })], []);
    expect(s.points).toEqual([{ date: "2026-10-12", value: 20 }]);
    expect(s.previous).toBeUndefined();
  });
  it("période précédente en pointillé quand elle existe", () => {
    const [s] = indicatorSeries("top3", [week("2026-10-05"), week("2026-10-12")], [week("2026-09-28", { top3: 1 })]);
    expect(s.points.map((p) => p.value)).toEqual([2, 2]);
    expect(s.previous).toEqual([{ date: "2026-09-28", value: 1 }]);
  });
  it("hasEnoughWeeks : deux semaines minimum", () => {
    expect(hasEnoughWeeks([week("a")])).toBe(false);
    expect(hasEnoughWeeks([week("a"), week("b")])).toBe(true);
  });
});

describe("formatIndicator", () => {
  it("formate selon l'unité", () => {
    expect(formatIndicator("visibility", 12.5).replace(/ /g, " ")).toBe("12,5 %");
    expect(formatIndicator("position", 7.44)).toBe("7,4");
    expect(formatIndicator("traffic", 1234).replace(/[  ]/g, " ")).toBe("1 234");
    expect(formatIndicator("top3", null)).toBe("—");
  });
});

describe("valeurs du tableau", () => {
  it("positionCsv", () => {
    expect(positionCsv(row())).toBe(3);
    expect(positionCsv(row({ position: null }))).toBe("Hors top 100");
    expect(positionCsv(row({ checked: false, position: null }))).toBe("pas relevé");
  });
  it("libellés d'export", () => {
    expect(intentLabel(row())).toBe("Commerciale");
    expect(intentLabel(row({ intent: null }))).toBeNull();
    expect(featuresText(row())).toBe("Images, Vidéos");
    expect(tagsText(row())).toBe("a, b");
  });
  it("concurrent absent = null", () => {
    expect(competitorPosition(row(), "x.com")).toBe(4);
    expect(competitorPosition(row(), "y.com")).toBeNull();
  });
  it("compteurs", () => {
    expect(trackedCountLabel(12, 500)).toBe("12 / 500 mots-clés suivis");
    expect(trackedCountLabel(3, 3)).toBe("3 / 3 mots-clés suivis");
    expect(filteredCountLabel(1, 5)).toBe("1 mot-clé sur 5");
    expect(filteredCountLabel(3, 5)).toBe("3 mots-clés sur 5");
  });
});

describe("part de voix : disponibilité de l'indicateur", () => {
  it("sans concurrent suivi, la part de voix est retirée de la liste de choix", () => {
    expect(availableIndicators(OVERVIEW_INDICATORS, false)).not.toContain("shareOfVoice");
    expect(availableIndicators(OVERVIEW_INDICATORS, false)).toHaveLength(OVERVIEW_INDICATORS.length - 1);
    expect(availableIndicators(OVERVIEW_INDICATORS, true)).toEqual([...OVERVIEW_INDICATORS]);
  });
  it("un emplacement sur « Part de voix » retombe sur la visibilité quand elle est masquée", () => {
    expect(effectiveIndicator("shareOfVoice", false)).toBe("visibility");
    expect(effectiveIndicator("shareOfVoice", true)).toBe("shareOfVoice");
    expect(effectiveIndicator("top3", false)).toBe("top3");
  });
  it("le libellé d'aide dit que c'est une estimation entre le site et ses concurrents suivis", async () => {
    const { INDICATOR_DEFS } = await import("./logic");
    expect(INDICATOR_DEFS.shareOfVoice.hint).toMatch(/concurrents suivis/);
    expect(INDICATOR_DEFS.shareOfVoice.hint).toMatch(/estimation/);
    expect(INDICATOR_DEFS.shareOfVoice.hint).not.toMatch(/toute la page de résultats/);
  });
});

const ASOF = "2026-11-18T10:00:00.000Z";

describe("indicateur « Position moyenne »", () => {
  it("n'utilise que la moyenne des classés, sans repli sur la moyenne pénalisée", async () => {
    const { INDICATOR_DEFS } = await import("./logic");
    expect(INDICATOR_DEFS.position.pick(week("2026-11-16", { averagePosition: 80, observedAveragePosition: 7.5 }))).toBe(7.5);
    expect(INDICATOR_DEFS.position.pick(week("2026-11-16", { averagePosition: 80 }))).toBeNull();
    expect(INDICATOR_DEFS.position.pick(week("2026-11-16", { averagePosition: 80, observedAveragePosition: null }))).toBeNull();
  });
  it("la définition est celle de la position moyenne des classés", async () => {
    const { INDICATOR_DEFS } = await import("./logic");
    const { RANKED_AVERAGE_DEFINITION } = await import("@/lib/seo/rank-metrics-average");
    expect(INDICATOR_DEFS.position.hint).toBe(RANKED_AVERAGE_DEFINITION);
  });
  it("base de la dernière semaine : classés sur relevés", () => {
    expect(lastWeekBasisLabel([week("a"), week("b", { ranked: 3, checked: 5 })])).toBe("3 classés sur 5");
    expect(lastWeekBasisLabel([week("a", { ranked: 0, checked: 4 })])).toBe("aucun classé sur 4");
    expect(lastWeekBasisLabel([])).toBeNull();
  });
});

describe("fraîcheur d'une ligne", () => {
  const fresh = row({ checkedAt: "2026-11-16T03:00:00.000Z", ageDays: 2, stale: false });
  it("date réelle et âge", () => {
    expect(rowCheckedLabel(fresh, ASOF)).toBe("16 nov. · il y a 2 j");
    expect(rowCheckedLabel(row({ checked: false }), ASOF)).toBe("pas relevé");
    expect(rowCheckedLabel(row({ checkedAt: null }), ASOF)).toBe("date inconnue");
  });
  it("« ancien » en texte seulement quand le relevé est ancien", () => {
    expect(rowStaleText(fresh)).toBeNull();
    expect(rowStaleText(row({ checkedAt: "2026-11-02T03:00:00.000Z", ageDays: 16, stale: true }))).toBe("ancien");
    expect(rowStaleText(row({ ageDays: 9 }))).toBe("ancien");
  });
  it("relevé reporté", () => {
    expect(rowCarriedText(fresh, ASOF)).toBeNull();
    expect(rowCarriedText(row({ checkedAt: "2026-11-02T03:00:00.000Z", ageDays: 16, stale: true, carried: true }), ASOF)).toBe("dernier relevé connu du 2 nov. (il y a 16 j) — ancien");
  });
  it("CSV : date ISO", () => {
    expect(rowCheckedCsv(fresh)).toBe("2026-11-16T03:00:00.000Z");
    expect(rowCheckedCsv(row({ checked: false, checkedAt: "2026-11-16T03:00:00.000Z" }))).toBeNull();
  });
  it("ligne des tableaux Pages et Éléments SERP", () => {
    expect(checkedLine("2026-11-16T03:00:00.000Z", 2)).toEqual({ text: "16 nov. · il y a 2 j", stale: false });
    expect(checkedLine("2026-11-02T03:00:00.000Z", 9)?.stale).toBe(true);
    expect(checkedLine("2026-11-02T03:00:00.000Z", 8)?.stale).toBe(false);
    expect(checkedLine(null, null)).toBeNull();
  });
});

describe("comparaison des appareils", () => {
  const other = (over = {}) => ({ device: "desktop" as const, checked: true, position: 4, checkedAt: null, ...over });
  it("Ordinateur puis Mobile, quel que soit l'appareil affiché", () => {
    expect(devicesText(row({ position: 1, otherDevice: other() }), "mobile")).toBe("Ordinateur 4 · Mobile 1");
    expect(devicesText(row({ position: 4, otherDevice: other({ device: "mobile", position: 1 }) }), "desktop")).toBe("Ordinateur 4 · Mobile 1");
  });
  it("hors top 100, pas relevé et absent", () => {
    expect(devicesText(row({ position: null, otherDevice: other() }), "mobile")).toBe("Ordinateur 4 · Mobile Hors top 100");
    expect(otherDeviceText(row({ otherDevice: other({ checked: false, position: null }) }))).toBe("pas relevé");
    expect(otherDeviceText(row({ otherDevice: other({ position: null }) }))).toBe("Hors top 100");
    expect(otherDeviceText(row({ otherDevice: other() }))).toBe("4");
    expect(otherDeviceText(row())).toBeNull();
    expect(devicesText(row(), "mobile")).toBe("");
  });
});

describe("description de la fiche", () => {
  it("date réelle, âge et appareil, sans double point final", () => {
    const text = keywordDescription(row({ checkedAt: "2026-11-16T03:00:00.000Z", ageDays: 2 }), "mobile", ASOF);
    expect(text).toBe("Dernier relevé le 16 nov. (il y a 2 j), Mobile.");
    expect(text).not.toContain("..");
  });
  it("repli sur la semaine sans double point", () => {
    const text = keywordDescription(row({ week: "2026-11-16", checkedAt: null }), "desktop", ASOF);
    expect(text).toMatch(/\.$/);
    expect(text).not.toContain("..");
  });
  it("jamais relevé", () => {
    expect(keywordDescription(row({ checked: false }), "mobile", ASOF)).toBe("Ce mot-clé n'a pas encore été relevé.");
  });
  it("reporté et ancien", () => {
    const text = keywordDescription(row({ checkedAt: "2026-11-02T03:00:00.000Z", ageDays: 16, stale: true, carried: true }), "mobile", ASOF);
    expect(text).toContain("Dernier relevé connu du 2 nov. (il y a 16 j)");
    expect(text).toContain("Ce relevé est ancien (plus de 8 jours).");
    expect(text).not.toContain("..");
  });
  it("comparé au relevé précédent", () => {
    expect(comparedToLabel(row({ previousWeek: "2026-11-09" }), ASOF)).toBe("comparé à la semaine du 9 nov.");
    expect(comparedToLabel(row({ previousWeek: null }), ASOF)).toBeNull();
    expect(comparedToLabel(row(), ASOF)).toBeNull();
  });
});

describe("targetPageLabel", () => {
  it("cible définie : l'adresse", () => {
    expect(targetPageLabel(row({ targetPage: "https://x.com/offre?a=1" }))).toBe("/offre?a=1");
  });
  it("sans cible et classé : aucune cible définie (+ page classée)", () => {
    expect(targetPageLabel(row({ position: 3, url: "https://x.com/blog" }))).toBe("Aucune page cible définie (classé sur /blog)");
    expect(targetPageLabel(row({ position: 3, url: null }))).toBe("Aucune page cible définie");
  });
  it("sans cible et non classé : page à créer", () => {
    expect(targetPageLabel(row({ position: null }))).toBe("Page à créer");
    expect(targetPageLabel(row({ checked: false, position: null }))).toBe("Page à créer");
  });
  it("jamais « Page à créer » pour un mot-clé classé", () => {
    expect(targetPageLabel(row({ position: 50, url: null }))).not.toBe("Page à créer");
  });
});

describe("lieu d'une ligne (même requête suivie dans deux lieux)", () => {
  it("placeText : lieu propre, sinon nom du lieu du site, sinon « Lieu du site »", () => {
    expect(placeText({ place: "Abidjan, Côte d'Ivoire" }, "Côte d'Ivoire")).toBe("Abidjan, Côte d'Ivoire");
    expect(placeText({ place: null }, "Côte d'Ivoire")).toBe("Côte d'Ivoire");
    expect(placeText({}, undefined)).toBe("Lieu du site");
  });

  it("nom accessible du bouton de détail : dit le lieu propre", () => {
    expect(keywordDetailLabel({ query: "agence web", place: "Abidjan, Côte d'Ivoire" })).toBe("Détails du mot-clé « agence web », suivi pour Abidjan, Côte d'Ivoire");
    expect(keywordDetailLabel({ query: "agence web" })).toBe("Détails du mot-clé « agence web »");
  });

  it("requête citée avec son lieu (boutons et messages des propositions et des retirés)", () => {
    expect(quotedQueryWithPlace("agence web", "Abidjan, Côte d'Ivoire")).toBe("« agence web » pour Abidjan, Côte d'Ivoire");
    expect(quotedQueryWithPlace("agence web", null)).toBe("« agence web »");
  });
});
