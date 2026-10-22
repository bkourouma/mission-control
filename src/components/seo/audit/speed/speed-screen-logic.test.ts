import { describe, expect, it } from "vitest";
import { rateVital } from "@/lib/seo/audit/types-speed";
import { SUMMARY_EMPTY, SUMMARY_FIXTURE, historyPoint } from "./fixtures-screen";
import { READINGS_FIXTURE, READING_ERROR, READING_GOOD } from "./fixtures-speed";
import { distributionOf, goodShareOf, ratePageReading } from "./speed-logic";
import type { PageSpeedReading, VitalRating } from "@/lib/seo/audit/types-speed";
import type { SpeedSummary } from "@/lib/seo/speed/read-types";
import {
  MAX_PAGE_PARAM,
  buildSpeedRows,
  hasEnoughSpeedPoints,
  isKnownSpeedPage,
  isSpeedEmpty,
  labScoreSeries,
  lcpSeries,
  parseSpeedSearch,
  readingsForDevice,
  speedHref,
} from "./speed-screen-logic";

describe("parseSpeedSearch", () => {
  it("défaut : mobile, sans page", () => {
    expect(parseSpeedSearch({})).toEqual({ device: "MOBILE", page: null });
  });
  it("ordinateur et page valides", () => {
    expect(parseSpeedSearch({ appareil: "ordinateur", page: "https://exemple.test/a" })).toEqual({ device: "DESKTOP", page: "https://exemple.test/a" });
  });
  it("valeurs invalides ignorées", () => {
    expect(parseSpeedSearch({ appareil: "tablette", page: "  " })).toEqual({ device: "MOBILE", page: null });
    expect(parseSpeedSearch({ appareil: "desktop" }).device).toBe("MOBILE");
  });
  it("page trop longue ignorée, limite incluse acceptée", () => {
    expect(parseSpeedSearch({ page: "x".repeat(MAX_PAGE_PARAM + 1) }).page).toBeNull();
    expect(parseSpeedSearch({ page: "x".repeat(MAX_PAGE_PARAM) }).page).toHaveLength(MAX_PAGE_PARAM);
  });
  it("première valeur d'un paramètre répété", () => {
    expect(parseSpeedSearch({ appareil: ["ordinateur", "mobile"], page: ["a", "b"] })).toEqual({ device: "DESKTOP", page: "a" });
  });
});

describe("speedHref", () => {
  it("conserve la page et encode les paramètres", () => {
    expect(speedHref("s 1", "DESKTOP", "https://e.test/a?b=1")).toBe("/seo/s%201/audit/vitesse?appareil=ordinateur&page=https%3A%2F%2Fe.test%2Fa%3Fb%3D1");
    expect(speedHref("s", "MOBILE")).toBe("/seo/s/audit/vitesse?appareil=mobile");
  });
});

describe("buildSpeedRows", () => {
  const mobile = buildSpeedRows(SUMMARY_FIXTURE, "MOBILE");
  it("filtre l'appareil, accueil en premier", () => {
    expect(mobile).toHaveLength(4);
    expect(mobile[0].isHome).toBe(true);
    expect(mobile[0].path).toBe("/");
    expect(mobile.slice(1).every((r) => !r.isHome)).toBe(true);
    expect(buildSpeedRows(SUMMARY_FIXTURE, "DESKTOP")).toHaveLength(2);
  });
  it("note, source, note labo et lien", () => {
    expect(mobile[0]).toMatchObject({ rating: "good", ratingSource: "crux", labScore: 96, scope: "URL" });
    expect(mobile[0].href).toContain("appareil=mobile&page=");
  });
  it("erreur de mesure sans note", () => {
    const err = mobile.find((r) => r.url === READING_ERROR.url);
    expect(err).toMatchObject({ rating: null, labScore: null, error: READING_ERROR.error });
  });
  it("portée Site entier sur l'origine", () => {
    expect(buildSpeedRows(SUMMARY_FIXTURE, "DESKTOP").find((r) => !r.isHome)?.scope).toBe("ORIGINE");
  });
  it("sérialisable", () => {
    expect(JSON.parse(JSON.stringify(mobile))).toEqual(mobile);
  });
  it("une mesure absente de perPage reste affichée", () => {
    const rows = buildSpeedRows({ ...SUMMARY_FIXTURE, perPage: [] }, "MOBILE");
    expect(rows.map((r) => r.url)).toContain(READING_ERROR.url);
    expect(rows[0].isHome).toBe(true);
  });
  it("synthèse vide : aucune ligne", () => {
    expect(buildSpeedRows(SUMMARY_EMPTY, "MOBILE")).toEqual([]);
  });
});

describe("autres aides", () => {
  it("readingsForDevice : accueil puis pages de l'appareil", () => {
    const m = readingsForDevice(SUMMARY_FIXTURE, "MOBILE");
    expect(m[0].url).toBe(READING_GOOD.url);
    expect(m).toHaveLength(4);
    expect(readingsForDevice(SUMMARY_FIXTURE, "DESKTOP")).toHaveLength(2);
  });
  it("isKnownSpeedPage et isSpeedEmpty", () => {
    expect(isKnownSpeedPage(SUMMARY_FIXTURE, READING_GOOD.url)).toBe(true);
    expect(isKnownSpeedPage(SUMMARY_FIXTURE, "https://autre.test/")).toBe(false);
    expect(isSpeedEmpty(SUMMARY_EMPTY)).toBe(true);
    expect(isSpeedEmpty(SUMMARY_FIXTURE)).toBe(false);
  });
});

describe("séries de l'historique", () => {
  const pts = [historyPoint("2026-10-02"), historyPoint("2026-10-01", { labScore: 70 }), historyPoint("2026-10-03", { labScore: null, cruxLcpMs: null })];
  it("note de laboratoire triée, valeurs nulles ignorées", () => {
    const [s] = labScoreSeries(pts);
    expect(s.points).toEqual([
      { date: "2026-10-01", value: 70 },
      { date: "2026-10-02", value: 80 },
    ]);
  });
  it("LCP : deux séries, les vides omises", () => {
    expect(lcpSeries(pts).map((s) => s.id)).toEqual(["lab-lcp", "crux-lcp"]);
    expect(lcpSeries([historyPoint("2026-10-01", { cruxLcpMs: null })]).map((s) => s.id)).toEqual(["lab-lcp"]);
  });
  it("assez de points : deux jours distincts", () => {
    expect(hasEnoughSpeedPoints(labScoreSeries([historyPoint("2026-10-01")]))).toBe(false);
    expect(hasEnoughSpeedPoints(labScoreSeries(pts))).toBe(true);
    expect(hasEnoughSpeedPoints([])).toBe(false);
  });
});

/** Règle serveur de `rateReading` (lot 3), recopiée ici pour ne pas tirer Prisma dans le test. */
function serverRule(r: PageSpeedReading): VitalRating | null {
  const rank: Record<VitalRating, number> = { good: 0, "needs-improvement": 1, poor: 2 };
  const crux = r.crux;
  const c: VitalRating[] = [];
  if (crux?.lcpMs != null) c.push(rateVital("lcp", crux.lcpMs));
  if (crux?.inpMs != null) c.push(rateVital("inp", crux.inpMs));
  if (crux?.cls != null) c.push(rateVital("cls", crux.cls));
  if (c.length > 0) return c.reduce((a, b) => (rank[b] > rank[a] ? b : a));
  return r.lab?.score != null ? rateVital("labScore", r.lab.score) : null;
}

describe("cohérence répartition, lignes du tableau et règle serveur", () => {
  const mixed: PageSpeedReading[] = [
    ...READINGS_FIXTURE.map((r) => ({ ...r, device: "MOBILE" as const })),
    { ...READING_GOOD, url: "https://exemple.test/p1", crux: { lcpMs: 5000, inpMs: 100, cls: 0, scope: "URL" }, lab: { score: 99, lcpMs: null, cls: null, tbtMs: null } },
    { ...READING_GOOD, url: "https://exemple.test/p2", crux: null, lab: { score: 40, lcpMs: null, cls: null, tbtMs: null } },
    { ...READING_GOOD, url: "https://exemple.test/p3", crux: null, lab: null },
  ];
  const [home, ...pages] = mixed;
  const summary: SpeedSummary = {
    ...SUMMARY_FIXTURE,
    overview: { home: { mobile: home, desktop: null }, pages },
    perPage: [],
  };
  const rows = buildSpeedRows(summary, "MOBILE");

  it("même décompte pour distributionOf, les lignes et la règle serveur", () => {
    const readings = readingsForDevice(summary, "MOBILE");
    const d = distributionOf(readings);
    const count = (ratings: (VitalRating | null)[]) => ({
      good: ratings.filter((r) => r === "good").length,
      needsImprovement: ratings.filter((r) => r === "needs-improvement").length,
      poor: ratings.filter((r) => r === "poor").length,
      none: ratings.filter((r) => r === null).length,
    });
    const expected = count(readings.map(serverRule));
    expect(readings.map((r) => ratePageReading(r).rating)).toEqual(readings.map(serverRule));
    expect({ good: d.good, needsImprovement: d.needsImprovement, poor: d.poor, none: d.none }).toEqual(expected);
    expect(count(rows.map((r) => r.rating))).toEqual(expected);
    expect(rows).toHaveLength(readings.length);
  });
  it("part de bonnes pages = bonnes ÷ notées", () => {
    const d = distributionOf(readingsForDevice(summary, "MOBILE"));
    expect(goodShareOf(d)).toBe(d.good / (d.good + d.needsImprovement + d.poor));
  });
});
