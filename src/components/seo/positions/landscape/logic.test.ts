import { describe, expect, it } from "vitest";
import type { KeywordMove, KpiSeries, VariationSummary } from "@/lib/seo/rank-metrics-types";
import { SHARE_OF_VOICE_INVITE, competitorsSettingsHref, shareOfVoiceHelp, distributionRows, impactText, kpiAbsolute, kpiRelative, moveItems, moveSentence, onlyGains, onlyLosses, previousCurve, variationNotice, volumeText } from "./logic";

const serie = (value: number | null, previous: number | null): KpiSeries => ({ value, previous, sparkline: [1, 2], previousSparkline: previous === null ? [] : [1] });

const move = (p: Partial<KeywordMove>): KeywordMove => ({
  keywordId: "k",
  query: "q",
  position: 5,
  previousPosition: 9,
  places: 4,
  kind: "up",
  trafficImpact: 10,
  volume: 100,
  url: null,
  week: "2026-10-12",
  previousWeek: "2026-10-05",
  ...p,
});

describe("kpi", () => {
  it("sans période précédente : aucune variation", () => {
    expect(kpiRelative(serie(10, null))).toBeUndefined();
    expect(kpiAbsolute(serie(10, null))).toBeUndefined();
    expect(previousCurve(serie(10, null))).toBeUndefined();
  });
  it("avec comparaison", () => {
    expect(kpiRelative(serie(12, 10))).toBeCloseTo(0.2);
    expect(kpiAbsolute(serie(8.3, 10))).toBe(-1.7);
    expect(previousCurve(serie(12, 10))).toEqual([1]);
  });
  it("valeur inconnue : pas d'exception", () => {
    expect(kpiRelative(serie(null, 10))).toBeNull();
    expect(kpiAbsolute(serie(null, 10))).toBeUndefined();
  });
});

describe("moveItems", () => {
  it("libellés en clair, ordre fixe", () => {
    const items = moveItems({ entered: 1, left: 2, up: 3, down: 4, same: 5, new: 6 });
    expect(items.map((i) => i.label)).toEqual(["entrés dans le top 100", "en hausse", "stables", "en baisse", "sortis du top 100", "nouveaux"]);
    expect(items.map((i) => i.count)).toEqual([1, 3, 5, 4, 2, 6]);
  });
});

describe("distributionRows", () => {
  const dist = {
    buckets: [
      { id: "top3", label: "Top 3", count: 2 },
      { id: "4-10", label: "4 à 10", count: 8 },
    ],
    unranked: 0,
    checked: 10,
  } as never;
  it("barres relatives au maximum, non classés en dernier", () => {
    const rows = distributionRows(dist);
    expect(rows.map((r) => r.width)).toEqual([25, 100, 0]);
    expect(rows[2].label).toBe("Non classés");
    expect(rows[1].share).toBe("80 %");
  });
  it("aucun relevé : pas de part", () => {
    expect(distributionRows({ buckets: [], unranked: 0, checked: 0 })[0].share).toBe("—");
  });
});

describe("variationNotice", () => {
  const v = (days: 7 | 30 | 90, ref: string | null): VariationSummary => ({
    days,
    referenceWeek: ref,
    visibilityPoints: null,
    trafficChange: null,
    averagePositionPlaces: null,
    up: 0,
    down: 0,
    same: 0,
    entered: 0,
    left: 0,
  });
  it("vide si tout est connu", () => expect(variationNotice([v(7, "2026-10-05")])).toBe(""));
  it("liste les durées manquantes", () => expect(variationNotice([v(7, "x"), v(30, null), v(90, null)])).toContain("30, 90 jours"));
});

describe("phrases", () => {
  it("entré / sorti", () => {
    expect(moveSentence(move({ kind: "entered", position: 8, previousPosition: null }))).toBe("Entré dans le top 100 (position 8).");
    expect(moveSentence(move({ kind: "left", position: null, previousPosition: 12 }))).toBe("Sorti du top 100 (il était en position 12).");
  });
  it("hausse", () => expect(moveSentence(move({}))).toBe("Passé de la position 9 à la position 5."));
  it("impact", () => {
    expect(impactText(120.4)).toBe("+120 visites/mois");
    expect(impactText(-1)).toBe("−1 visite/mois");
    expect(impactText(null)).toBe("impact inconnu");
  });
  it("gains et pertes filtrés par signe", () => {
    const list = [move({ trafficImpact: 5 }), move({ trafficImpact: -3 }), move({ trafficImpact: 0 }), move({ trafficImpact: null })];
    expect(onlyGains(list)).toHaveLength(1);
    expect(onlyLosses(list)).toHaveLength(1);
  });
  it("volume inconnu", () => expect(volumeText(null)).toBe("—"));
});

describe("part de voix", () => {
  it("invitation et lien vers la section des concurrents des paramètres", () => {
    expect(SHARE_OF_VOICE_INVITE).toBe("Ajoutez des concurrents pour mesurer votre part de voix");
    expect(competitorsSettingsHref("s 1")).toBe("/seo/s%201/parametres#concurrents");
  });
  it("aide : estimation, nombre de concurrents suivis, accord au singulier", () => {
    expect(shareOfVoiceHelp(3)).toMatch(/vos 3 concurrents suivis/);
    expect(shareOfVoiceHelp(1)).toMatch(/votre concurrent suivi/);
    expect(shareOfVoiceHelp(2)).toMatch(/estimation/);
  });
});
