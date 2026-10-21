import { describe, expect, it, vi } from "vitest";
import type { PageSpeedReading } from "../audit/types-speed";

// La base n'est jamais ouverte ici : seules les fonctions pures sont testées.
vi.mock("@/lib/db", () => ({ prisma: {} }));

const { clampHistoryDays, rateReading, summarizeRatings } = await import("./read");

const reading = (over: Partial<PageSpeedReading> = {}): PageSpeedReading => ({
  url: "https://exemple.com/",
  device: "MOBILE",
  date: "2026-10-01",
  crux: null,
  lab: null,
  recommendations: [],
  error: null,
  ...over,
});
const crux = (c: { lcpMs?: number | null; inpMs?: number | null; cls?: number | null }) => ({
  lcpMs: c.lcpMs ?? null,
  inpMs: c.inpMs ?? null,
  cls: c.cls ?? null,
  scope: "URL" as const,
});
const lab = (l: { score?: number | null; tbtMs?: number | null }) => ({ score: l.score ?? null, lcpMs: null, cls: null, tbtMs: l.tbtMs ?? null });

describe("rateReading", () => {
  it("CrUX seul : note résumée = pire des notes disponibles", () => {
    const r = rateReading(reading({ crux: crux({ lcpMs: 2000, inpMs: 300, cls: 0.05 }) }));
    expect(r.rating).toBe("needs-improvement");
    expect(r.source).toBe("crux");
    expect(r.labRating).toBeNull();
    expect(r.vitals).toMatchObject({ lcp: "good", inp: "needs-improvement", cls: "good", tbt: null, labScore: null });
  });
  it("la pire note l'emporte, même parmi une seule métrique mauvaise", () => {
    expect(rateReading(reading({ crux: crux({ lcpMs: 1000, inpMs: 100, cls: 0.5 }) })).rating).toBe("poor");
  });
  it("CrUX partiel : seules les métriques présentes comptent", () => {
    const r = rateReading(reading({ crux: crux({ cls: 0.01 }) }));
    expect(r.rating).toBe("good");
    expect(r.source).toBe("crux");
  });
  it("laboratoire seul : note de performance", () => {
    expect(rateReading(reading({ lab: lab({ score: 95 }) }))).toMatchObject({ rating: "good", source: "lab", labRating: "good" });
    expect(rateReading(reading({ lab: lab({ score: 70 }) })).rating).toBe("needs-improvement");
    expect(rateReading(reading({ lab: lab({ score: 30, tbtMs: 900 }) }))).toMatchObject({ rating: "poor", source: "lab" });
  });
  it("sans CrUX, le TBT seul ne donne pas de note résumée", () => {
    const r = rateReading(reading({ lab: lab({ tbtMs: 100 }) }));
    expect(r.rating).toBeNull();
    expect(r.source).toBeNull();
    expect(r.vitals.tbt).toBe("good");
  });
  it("CrUX prioritaire sur le laboratoire, avec la note de labo à part", () => {
    const r = rateReading(reading({ crux: crux({ lcpMs: 1500 }), lab: lab({ score: 20 }) }));
    expect(r).toMatchObject({ rating: "good", source: "crux", labRating: "poor" });
  });
  it("rien : tout est null", () => {
    expect(rateReading(reading())).toEqual({
      rating: null,
      source: null,
      labRating: null,
      vitals: { lcp: null, inp: null, cls: null, tbt: null, labScore: null },
    });
  });
  it("bornes des seuils (inclusives pour bon, exclusives pour mauvais ; note labo 90 bon, 50 à améliorer)", () => {
    const c = (x: Parameters<typeof crux>[0]) => rateReading(reading({ crux: crux(x) })).rating;
    expect(c({ lcpMs: 2500 })).toBe("good");
    expect(c({ lcpMs: 2501 })).toBe("needs-improvement");
    expect(c({ lcpMs: 4000 })).toBe("needs-improvement");
    expect(c({ lcpMs: 4001 })).toBe("poor");
    expect(c({ inpMs: 200 })).toBe("good");
    expect(c({ inpMs: 500 })).toBe("needs-improvement");
    expect(c({ inpMs: 501 })).toBe("poor");
    expect(c({ cls: 0.1 })).toBe("good");
    expect(c({ cls: 0.25 })).toBe("needs-improvement");
    expect(c({ cls: 0.26 })).toBe("poor");
    const l = (score: number) => rateReading(reading({ lab: lab({ score }) })).rating;
    expect(l(90)).toBe("good");
    expect(l(89)).toBe("needs-improvement");
    expect(l(50)).toBe("needs-improvement");
    expect(l(49)).toBe("poor");
    expect(l(0)).toBe("poor");
  });
  it("une valeur 0 est une vraie valeur (CLS = 0 → bon)", () => {
    expect(rateReading(reading({ crux: crux({ cls: 0 }) })).rating).toBe("good");
  });
});

describe("summarizeRatings", () => {
  it("répartition, part de bonnes pages sur les pages notées et moyenne de la note labo", () => {
    const s = summarizeRatings([
      reading({ lab: lab({ score: 95 }) }),
      reading({ lab: lab({ score: 60 }) }),
      reading({ lab: lab({ score: 20 }) }),
      reading({ error: "échec" }),
    ]);
    expect(s.measuredPages).toBe(4);
    expect(s.distribution).toEqual({ good: 1, needsImprovement: 1, poor: 1, unknown: 1 });
    expect(s.goodShare).toBeCloseTo(1 / 3);
    expect(s.averageLabScore).toBe(58.3);
  });
  it("aucune page notée : part et moyenne null", () => {
    expect(summarizeRatings([reading()])).toMatchObject({ measuredPages: 1, goodShare: null, averageLabScore: null });
    expect(summarizeRatings([])).toMatchObject({ measuredPages: 0, goodShare: null });
  });
});

describe("clampHistoryDays", () => {
  it("90 par défaut, borné à 1..365", () => {
    expect(clampHistoryDays(undefined)).toBe(90);
    expect(clampHistoryDays(Number.NaN)).toBe(90);
    expect(clampHistoryDays(0)).toBe(1);
    expect(clampHistoryDays(1000)).toBe(365);
    expect(clampHistoryDays(30.7)).toBe(30);
  });
});
