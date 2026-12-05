import { describe, expect, it } from "vitest";
import { ctrCurveLabel, impressionDemandTitle, impressionsSentence, missingDemandSentence, trafficHint } from "./estimation";

const NBSP = /[\s  ]/g;
const plain = (s: string | null | undefined): string | null | undefined => (typeof s === "string" ? s.replace(NBSP, " ") : s);

describe("libellés de l'estimation", () => {
  it("courbe calibrée avec le nombre d'impressions, sinon courbe standard", () => {
    expect(plain(ctrCurveLabel({ source: "calibrated", device: "all", sampleImpressions: 12_345, computedAt: null }))).toBe("Courbe calibrée sur vos données (12 345 impressions)");
    expect(ctrCurveLabel({ source: "calibrated", device: "mobile", sampleImpressions: 1, computedAt: null })).toBe("Courbe calibrée sur vos données (1 impression)");
    expect(ctrCurveLabel({ source: "standard", device: null, sampleImpressions: 0, computedAt: null })).toBe("Courbe standard");
    expect(ctrCurveLabel(undefined)).toBe("Courbe standard");
  });

  it("indication de l'indicateur Trafic estimé selon l'origine de la demande", () => {
    expect(trafficHint(undefined)).toBeUndefined();
    expect(trafficHint({ keywords: 3, withVolume: 3, fromImpressions: 0, withoutDemand: 0 })).toBeUndefined();
    expect(trafficHint({ keywords: 3, withVolume: 1, fromImpressions: 2, withoutDemand: 0 })).toBe("En partie d'après vos impressions Google");
    expect(trafficHint({ keywords: 3, withVolume: 0, fromImpressions: 2, withoutDemand: 1 })).toBe("D'après vos impressions Google");
  });

  it("mots-clés sans aucune donnée de demande : phrase au singulier ou au pluriel, rien s'il n'y en a pas", () => {
    expect(missingDemandSentence({ keywords: 6, withVolume: 3, fromImpressions: 0, withoutDemand: 3 })).toBe(
      "3 mots-clés sans donnée de demande (ni volume de recherche, ni impressions Google) ne comptent pas dans le trafic estimé.",
    );
    expect(missingDemandSentence({ keywords: 2, withVolume: 1, fromImpressions: 0, withoutDemand: 1 })).toBe(
      "1 mot-clé sans donnée de demande (ni volume de recherche, ni impressions Google) ne compte pas dans le trafic estimé.",
    );
    expect(missingDemandSentence({ keywords: 2, withVolume: 2, fromImpressions: 0, withoutDemand: 0 })).toBeNull();
    expect(missingDemandSentence(undefined)).toBeNull();
  });

  it("part venue des impressions et détail par mot-clé", () => {
    expect(impressionsSentence({ keywords: 6, withVolume: 0, fromImpressions: 6, withoutDemand: 0 })).toBe(
      "Trafic estimé d'après vos impressions Google pour 6 mots-clés sans volume de recherche connu.",
    );
    expect(impressionsSentence({ keywords: 1, withVolume: 0, fromImpressions: 0, withoutDemand: 1 })).toBeNull();
    expect(plain(impressionDemandTitle(1520))).toBe("Volume de recherche inconnu : estimation d'après vos 1 520 impressions Google par mois sur cette requête exacte.");
    expect(impressionDemandTitle(null)).toBeNull();
    expect(impressionDemandTitle(0)).toBeNull();
  });
});
