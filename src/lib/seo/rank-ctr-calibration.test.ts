import { describe, expect, it } from "vitest";
import { ctrAt, standardCurvePoints } from "@/lib/seo/rank-ctr";
import {
  MIN_IMPRESSIONS_PER_POSITION,
  PRIOR_IMPRESSIONS,
  bucketsByPosition,
  calibrateCurve,
  calibrateCurves,
  curveForRankDevice,
  curvePositionOf,
  foldBrandText,
  isBrandQuery,
  isotonicDecreasing,
  parseBrandTerms,
  parseCurvePoints,
  type CtrSampleRow,
  type PositionBuckets,
} from "@/lib/seo/rank-ctr-calibration";

const STD = standardCurvePoints();

/** Seaux : `impressions[i]` et clics = impressions × taux pour la position i + 1. */
function buckets(spec: Record<number, { impressions: number; ctr: number }>): PositionBuckets {
  const out: PositionBuckets = { clicks: new Array(20).fill(0), impressions: new Array(20).fill(0) };
  for (const [p, { impressions, ctr }] of Object.entries(spec)) {
    out.impressions[Number(p) - 1] = impressions;
    out.clicks[Number(p) - 1] = Math.round(impressions * ctr);
  }
  return out;
}

const isNonIncreasing = (values: readonly number[]): boolean => values.every((v, i) => i === 0 || v <= values[i - 1] + 1e-12);

const row = (query: string, position: number, clicks: number, impressions: number, device = "MOBILE"): CtrSampleRow => ({ query, device, position, clicks, impressions });

describe("courbe standard", () => {
  it("20 points égaux à ctrAt(1..20), décroissants", () => {
    expect(STD).toHaveLength(20);
    STD.forEach((v, i) => expect(v).toBe(ctrAt(i + 1)));
    expect(isNonIncreasing(STD)).toBe(true);
  });
});

describe("calibrateCurve", () => {
  it("échantillon suffisant partout : courbe calibrée (taux du site deux fois plus bas que le standard)", () => {
    const spec: Record<number, { impressions: number; ctr: number }> = {};
    for (let p = 1; p <= 20; p++) spec[p] = { impressions: 1000, ctr: ctrAt(p) / 2 };
    const curve = calibrateCurve(buckets(spec));
    expect(curve.calibratedPositions).toBe(20);
    expect(curve.sampleImpressions).toBe(20_000);
    // Retour léger vers le standard : (clics + 50 × standard) ÷ (1 000 + 50).
    const p1 = (Math.round(1000 * 0.15) + PRIOR_IMPRESSIONS * 0.3) / (1000 + PRIOR_IMPRESSIONS);
    expect(curve.points[0]).toBeCloseTo(p1, 3);
    expect(curve.points[0]).toBeLessThan(0.17);
    expect(curve.points[9]).toBeLessThan(ctrAt(10));
    expect(isNonIncreasing(curve.points)).toBe(true);
    expect(curve.points.every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it("aucune position avec assez d'impressions : courbe standard exacte, échantillon 0", () => {
    const spec: Record<number, { impressions: number; ctr: number }> = {};
    for (let p = 1; p <= 20; p++) spec[p] = { impressions: MIN_IMPRESSIONS_PER_POSITION - 1, ctr: 0.9 };
    const curve = calibrateCurve(buckets(spec));
    expect(curve).toEqual({ points: STD, sampleImpressions: 0, calibratedPositions: 0 });
  });

  it("échantillon insuffisant sur certaines positions : repli standard position par position", () => {
    const curve = calibrateCurve(
      buckets({
        1: { impressions: 1000, ctr: 0.36 },
        2: { impressions: 1000, ctr: 0.18 },
        3: { impressions: 1000, ctr: 0.12 },
        4: { impressions: 120, ctr: 0.5 }, // trop peu : ignorée
        8: { impressions: 40, ctr: 0 },
      }),
    );
    expect(curve.calibratedPositions).toBe(3);
    expect(curve.sampleImpressions).toBe(3000);
    for (let p = 4; p <= 20; p++) expect(curve.points[p - 1]).toBe(ctrAt(p));
    expect(curve.points[0]).toBeGreaterThan(0.3);
    expect(curve.points[2]).toBeGreaterThan(ctrAt(4));
    expect(isNonIncreasing(curve.points)).toBe(true);
  });

  it("données non décroissantes : le résultat est décroissant", () => {
    const curve = calibrateCurve(
      buckets({
        1: { impressions: 2000, ctr: 0.25 },
        2: { impressions: 2000, ctr: 0.1 },
        3: { impressions: 2000, ctr: 0.16 }, // remonte
        4: { impressions: 2000, ctr: 0.04 },
        5: { impressions: 2000, ctr: 0.09 }, // remonte encore
        6: { impressions: 2000, ctr: 0.03 },
      }),
    );
    expect(isNonIncreasing(curve.points)).toBe(true);
    // La remontée de la position 3 est absorbée (lissage puis mise en commun), sans dépasser la position 2.
    expect(curve.points[2]).toBeLessThan(0.16);
    expect(curve.points[2]).toBeLessThanOrEqual(curve.points[1]);
    // Celle de la position 5 est mise en commun avec la position 4 : même niveau, entre leurs deux taux.
    expect(curve.points[3]).toBeCloseTo(curve.points[4], 6);
    expect(curve.points[3]).toBeGreaterThan(0.04);
    expect(curve.points[3]).toBeLessThan(0.09);
  });

  it("raccord : une position calibrée très basse ne crée pas de remontée avec les positions standard suivantes", () => {
    const curve = calibrateCurve(buckets({ 3: { impressions: 5000, ctr: 0.01 } }));
    expect(curve.calibratedPositions).toBe(1);
    expect(isNonIncreasing(curve.points)).toBe(true);
    expect(curve.points[2]).toBeLessThan(0.02);
    expect(curve.points[0]).toBe(ctrAt(1)); // avant le raccord : standard intact
    expect(curve.points[1]).toBe(ctrAt(2));
    expect(curve.points[19]).toBe(ctrAt(20)); // loin après : standard intact
  });

  it("raccord : une position profonde calibrée haute relève les positions standard qui la précèdent, jamais l'inverse", () => {
    const curve = calibrateCurve(buckets({ 15: { impressions: 3000, ctr: 0.05 } }));
    expect(isNonIncreasing(curve.points)).toBe(true);
    expect(curve.points[14]).toBeGreaterThan(ctrAt(15));
    expect(curve.points[13]).toBeGreaterThanOrEqual(curve.points[14]);
  });

  it("aucun clic sur un petit échantillon : jamais 0 %, grâce au retour vers le standard", () => {
    const curve = calibrateCurve(buckets({ 9: { impressions: MIN_IMPRESSIONS_PER_POSITION, ctr: 0 } }));
    expect(curve.points[8]).toBeGreaterThan(0);
  });
});

describe("isotonicDecreasing", () => {
  it("met en commun les remontées, pondérées", () => {
    expect(isotonicDecreasing([3, 1, 2], [1, 1, 1])).toEqual([3, 1.5, 1.5]);
    expect(isotonicDecreasing([1, 3], [3, 1])).toEqual([1.5, 1.5]);
    expect(isotonicDecreasing([5, 4, 3], [1, 1, 1])).toEqual([5, 4, 3]);
  });
});

describe("termes de marque", () => {
  it("brandTerms illisible, non tableau ou null : aucun terme", () => {
    expect(parseBrandTerms(null)).toEqual([]);
    expect(parseBrandTerms(undefined)).toEqual([]);
    expect(parseBrandTerms("")).toEqual([]);
    expect(parseBrandTerms("{pas du json")).toEqual([]);
    expect(parseBrandTerms('"alliance"')).toEqual([]);
    expect(parseBrandTerms('{"a":1}')).toEqual([]);
  });

  it("termes repliés (casse, accents, espaces), sans vide ni doublon ni valeur non texte", () => {
    expect(parseBrandTerms('["Alliance  Consultants", "ALLIANCE consultants", 3, "", "  ", "ImmoTopía"]')).toEqual(["alliance consultants", "immotopia"]);
  });

  it("requête de marque : contient un terme, sans tenir compte de la casse ni des accents", () => {
    const terms = parseBrandTerms('["immotopia", "alliance consultants"]');
    expect(isBrandQuery("immotopia location abidjan", terms)).toBe(true);
    expect(isBrandQuery("ÏMMOTOPIA", terms)).toBe(true);
    expect(isBrandQuery("cabinet alliance  consultànts", terms)).toBe(true);
    expect(isBrandQuery("location appartement abidjan", terms)).toBe(false);
    expect(isBrandQuery("immotopia", [])).toBe(false);
    expect(foldBrandText("  Éé  À ")).toBe("ee a");
  });

  it("les requêtes de marque sont exclues de l'échantillon", () => {
    const rows = [row("location abidjan", 1, 100, 1000), row("immotopia", 1, 900, 1000), row("Immotopía avis", 2, 500, 1000)];
    const withBrand = bucketsByPosition(rows, "all", parseBrandTerms('["immotopia"]'));
    expect(withBrand.impressions[0]).toBe(1000);
    expect(withBrand.clicks[0]).toBe(100);
    expect(withBrand.impressions[1]).toBe(0);
    // brandTerms illisible : tout compte (aucune requête n'est classée « de marque »).
    const unreadable = bucketsByPosition(rows, "all", parseBrandTerms("[oups"));
    expect(unreadable.impressions[0]).toBe(2000);
    expect(calibrateCurves(rows, parseBrandTerms('["immotopia"]')).all.sampleImpressions).toBe(1000);
  });
});

describe("agrégation par position et appareils", () => {
  it("position arrondie de 1 à 20 ; au-delà de 20,5 ou en dessous de 0,5 : ignorée", () => {
    expect(curvePositionOf(1.4)).toBe(1);
    expect(curvePositionOf(20.4)).toBe(20);
    expect(curvePositionOf(20.5)).toBeNull();
    expect(curvePositionOf(0.4)).toBeNull();
    expect(curvePositionOf(Number.NaN)).toBeNull();
  });

  it("clics bornés aux impressions, lignes sans impression ignorées", () => {
    const b = bucketsByPosition([row("a", 2, 50, 10), row("b", 2, 3, 0), row("c", 2, -4, 10)], "all");
    expect(b.impressions[1]).toBe(20);
    expect(b.clicks[1]).toBe(10);
  });

  it("all = tous les appareils (tablettes comprises) ; desktop et mobile séparés ; mobile sans données = standard", () => {
    const rows = [row("a", 1, 200, 1000, "DESKTOP"), row("b", 1, 30, 300, "TABLET"), row("c", 1, 10, 100, "MOBILE")];
    const curves = calibrateCurves(rows);
    expect(curves.all.sampleImpressions).toBe(1400);
    expect(curves.desktop.sampleImpressions).toBe(1000);
    expect(curves.mobile).toEqual({ points: STD, sampleImpressions: 0, calibratedPositions: 0 });
  });
});

describe("curveForRankDevice", () => {
  const cal = (device: string, calibrated: boolean) => ({ device, calibrated });
  it("appareil calibré, sinon tous appareils calibré, sinon null (standard)", () => {
    expect(curveForRankDevice({ all: cal("all", true), mobile: cal("mobile", true) }, "mobile")?.device).toBe("mobile");
    expect(curveForRankDevice({ all: cal("all", true), mobile: cal("mobile", false) }, "mobile")?.device).toBe("all");
    expect(curveForRankDevice({ all: cal("all", false), desktop: cal("desktop", false) }, "desktop")).toBeNull();
    expect(curveForRankDevice(undefined, "desktop")).toBeNull();
  });
});

describe("parseCurvePoints", () => {
  it("20 nombres entre 0 et 1, sinon null", () => {
    expect(parseCurvePoints(JSON.stringify(STD))).toEqual(STD);
    expect(parseCurvePoints("[]")).toBeNull();
    expect(parseCurvePoints(JSON.stringify([...STD.slice(0, 19), 1.2]))).toBeNull();
    expect(parseCurvePoints("{oups")).toBeNull();
    expect(parseCurvePoints(null)).toBeNull();
  });
});
