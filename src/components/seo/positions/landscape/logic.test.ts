import { describe, expect, it } from "vitest";
import { RANKED_AVERAGE_DEFINITION, rankedBasisLabel } from "@/lib/seo/rank-metrics-average";
import type { KeywordMove, KpiSeries, VariationSummary, ViewFreshness } from "@/lib/seo/rank-metrics-types";
import { GSC_POSITION_LABEL, GSC_POSITION_SHORT_LABEL, NOT_RANKED_LABEL } from "@/lib/seo/rank-types";
import { carriedSummary, hasGscPosition, keywordCheckLabel, keywordDevicesLabel, landscapeFreshnessSentences, staleSummary } from "./logic";
import { SHARE_OF_VOICE_INVITE, competitorsSettingsHref, shareOfVoiceHelp, distributionRows, impactText, kpiAbsolute, kpiPositionGain, kpiRelative, moveItems, moveSentence, onlyGains, onlyLosses, previousCurve, variationNotice, volumeText } from "./logic";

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
    expect(rows[2].label).toBe("Hors top 100");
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

// ── Fraîcheur, appareil, base de la moyenne ─────────────────────

const ASOF = "2026-11-18T08:00:00.000Z";
const fresh = (p: Partial<ViewFreshness> = {}): ViewFreshness => ({
  newestCheckedAt: "2026-11-16T04:00:00.000Z",
  oldestCheckedAt: "2026-11-16T04:00:00.000Z",
  newestAgeDays: 2,
  oldestAgeDays: 2,
  checked: 5,
  carried: 0,
  stale: 0,
  ...p,
});

describe("répartition : Hors top 100", () => {
  it("la dernière barre s'appelle « Hors top 100 »", () => {
    const rows = distributionRows({ buckets: [], unranked: 3, checked: 3 });
    expect(rows[rows.length - 1].label).toBe(NOT_RANKED_LABEL);
    expect(rows[rows.length - 1].label).toBe("Hors top 100");
  });
});

describe("landscapeFreshnessSentences", () => {
  it("vraie date, âge et décompte, sans double point", () => {
    const s = landscapeFreshnessSentences({ freshness: fresh(), asOf: ASOF, checkedKeywords: 5, trackedKeywords: 8 });
    expect(s).toEqual(["Dernier relevé le 16 nov. (il y a 2 j).", "5 mots-clés relevés sur 8 suivis."]);
    expect(s.join(" ")).not.toContain("..");
  });
  it("bornes d'âge quand les dates diffèrent", () => {
    const s = landscapeFreshnessSentences({ freshness: fresh({ oldestCheckedAt: "2026-11-09T04:00:00.000Z", oldestAgeDays: 9 }), asOf: ASOF, checkedKeywords: 1, trackedKeywords: 1 });
    expect(s[0]).toBe("Dernier relevé le 16 nov. (il y a 2 j) ; le plus ancien date du 9 nov. (il y a 9 j).");
    expect(s[1]).toBe("1 mot-clé relevé sur 1 suivi.");
  });
  it("reportés et anciens signalés", () => {
    const s = landscapeFreshnessSentences({ freshness: fresh({ carried: 2, stale: 1 }), asOf: ASOF, checkedKeywords: 5, trackedKeywords: 5 });
    expect(s).toContain("2 mots-clés sont reportés d'une semaine précédente.");
    expect(s).toContain("1 a un relevé de plus de 8 jours (ancien).");
  });
  it("aucune date connue", () => {
    expect(landscapeFreshnessSentences({ freshness: fresh({ newestCheckedAt: null, oldestCheckedAt: null, newestAgeDays: null, oldestAgeDays: null }), asOf: ASOF, checkedKeywords: 0, trackedKeywords: 2 })[0]).toBe(
      "Aucune date de relevé connue.",
    );
  });
});

describe("carriedSummary / staleSummary", () => {
  it("pluriels et zéro", () => {
    expect(carriedSummary(0)).toBe("");
    expect(carriedSummary(1)).toBe("1 mot-clé est reporté d'une semaine précédente");
    expect(staleSummary(0)).toBe("");
    expect(staleSummary(3)).toBe("3 ont un relevé de plus de 8 jours (anciens)");
  });
});

describe("ligne d'un meilleur mot-clé", () => {
  it("date et âge", () => expect(keywordCheckLabel({ checkedAt: "2026-11-16T04:00:00.000Z", ageDays: 2, carried: false }, ASOF)).toBe("16 nov. · il y a 2 j"));
  it("ancien au-delà de 8 jours", () => expect(keywordCheckLabel({ checkedAt: "2026-11-05T04:00:00.000Z", ageDays: 13, carried: false }, ASOF)).toBe("5 nov. · il y a 13 j · ancien"));
  it("reporté : dernier relevé connu", () => {
    expect(keywordCheckLabel({ checkedAt: "2026-11-02T04:00:00.000Z", ageDays: 16, carried: true }, ASOF)).toBe("dernier relevé connu du 2 nov. (il y a 16 j) — ancien");
  });
  it("date inconnue", () => expect(keywordCheckLabel({ checkedAt: null, ageDays: null, carried: false }, ASOF)).toBe("date inconnue"));
  it("comparaison des appareils", () => {
    const other = { device: "mobile" as const, checked: true, position: 1, checkedAt: null };
    expect(keywordDevicesLabel({ position: 4, otherDevice: other }, "desktop")).toBe("Ordinateur 4 · Mobile 1");
    expect(keywordDevicesLabel({ position: 4, otherDevice: { ...other, checked: false, position: null } }, "desktop")).toBe("Ordinateur 4 · Mobile pas relevé");
  });
});

describe("colonne Search Console", () => {
  it("libellé complet, non comparable", () => {
    expect(GSC_POSITION_LABEL).toContain("non comparable au relevé");
    expect(GSC_POSITION_SHORT_LABEL).toBe("Moy. Search Console 28 j");
  });
  it("note visible seulement s'il y a une position GSC", () => {
    expect(hasGscPosition([{ gscPosition: null }, {}])).toBe(false);
    expect(hasGscPosition([{ gscPosition: null }, { gscPosition: 3.2 }])).toBe(true);
  });
});

describe("base de la position moyenne", () => {
  it("« N classés sur M » et définition sans « pénalisée »", () => {
    expect(rankedBasisLabel({ ranked: 3, total: 5 })).toBe("3 classés sur 5");
    expect(RANKED_AVERAGE_DEFINITION).not.toMatch(/pénalis/i);
  });
});

describe("kpiPositionGain (convention : amélioration = + places = en hausse)", () => {
  it("19,3 → 10,4 : +8,9 places (l'ancien calcul donnait −8,9)", () => {
    expect(kpiPositionGain(serie(10.4, 19.3))).toBe(8.9);
    expect(kpiAbsolute(serie(10.4, 19.3))).toBe(-8.9);
  });
  it("dégradation : négatif", () => {
    expect(kpiPositionGain(serie(12, 9))).toBe(-3);
  });
  it("sans comparaison ou sans valeur : undefined", () => {
    expect(kpiPositionGain(serie(10, null))).toBeUndefined();
    expect(kpiPositionGain(serie(null, 10))).toBeUndefined();
  });
});
