import { describe, expect, it, vi } from "vitest";
import { rateVital, type CruxData, type PageSpeedReading } from "@/lib/seo/audit/types-speed";
import { READINGS_FIXTURE, RECOMMENDATIONS_FIXTURE } from "./fixtures-speed";
import {
  deviceAfterKey,
  distributionOf,
  goodShareOf,
  formatGain,
  formatMeasureDate,
  formatVital,
  labScoreColor,
  plainSpeedMessage,
  ratePageReading,
  scalePosition,
  scaleSegments,
  scopeLabel,
  shortUrlPath,
  sortRecommendations,
  splitDescription,
  vitalTone,
  worstCruxRating,
} from "./speed-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const withCrux = (crux: CruxData | null): PageSpeedReading => ({ ...READINGS_FIXTURE[0], crux });

describe("seuils aux bornes", () => {
  it("LCP 2500 / 4000", () => {
    expect(rateVital("lcp", 2500)).toBe("good");
    expect(rateVital("lcp", 2501)).toBe("needs-improvement");
    expect(rateVital("lcp", 4000)).toBe("needs-improvement");
    expect(rateVital("lcp", 4001)).toBe("poor");
  });
  it("INP 200 / 500", () => {
    expect(rateVital("inp", 200)).toBe("good");
    expect(rateVital("inp", 500)).toBe("needs-improvement");
    expect(rateVital("inp", 501)).toBe("poor");
  });
  it("CLS 0,1 / 0,25", () => {
    expect(rateVital("cls", 0.1)).toBe("good");
    expect(rateVital("cls", 0.25)).toBe("needs-improvement");
    expect(rateVital("cls", 0.26)).toBe("poor");
  });
  it("note labo 89 / 90 / 49 / 50 : couleurs Lighthouse", () => {
    expect(labScoreColor(90)).toBe("var(--ok)");
    expect(labScoreColor(100)).toBe("var(--ok)");
    expect(labScoreColor(89)).toBe("var(--high)");
    expect(labScoreColor(50)).toBe("var(--high)");
    expect(labScoreColor(49)).toBe("var(--urgent)");
    expect(labScoreColor(0)).toBe("var(--urgent)");
  });
  it("tons", () => {
    expect(vitalTone("good")).toBe("good");
    expect(vitalTone("needs-improvement")).toBe("warn");
    expect(vitalTone("poor")).toBe("bad");
  });
});

describe("formatVital", () => {
  it("formats par métrique", () => {
    expect(norm(formatVital("lcp", 2400))).toBe("2,4 s");
    expect(norm(formatVital("inp", 180))).toBe("180 ms");
    expect(formatVital("cls", 0.08)).toBe("0,08");
    expect(norm(formatVital("tbt", 350))).toBe("350 ms");
    expect(formatVital("labScore", 87)).toBe("87");
  });
  it("absent : tiret", () => {
    expect(formatVital("lcp", null)).toBe("—");
    expect(formatVital("cls", Number.NaN)).toBe("—");
  });
});

describe("scopeLabel", () => {
  it("page ou site entier", () => {
    expect(scopeLabel("URL")).toBe("Page");
    expect(scopeLabel("ORIGINE")).toBe("Site entier (origine)");
  });
});

describe("distributionOf", () => {
  it("prend la pire des trois mesures, sans donnée à part", () => {
    const d = distributionOf(READINGS_FIXTURE);
    // bonne ; à améliorer (LCP 3200) ; mauvaise ; sans CrUX, labo 88 (à améliorer) ; origine (CLS 0,12 : à améliorer) ; erreur (sans donnée)
    expect(d).toEqual({ good: 1, needsImprovement: 3, poor: 1, none: 1, total: 6 });
  });
  it("une seule mesure mauvaise suffit", () => {
    expect(worstCruxRating(withCrux({ lcpMs: 1000, inpMs: 100, cls: 0.5, scope: "URL" }))).toBe("poor");
  });
  it("mesures partielles : seules les disponibles comptent", () => {
    expect(worstCruxRating(withCrux({ lcpMs: 1000, inpMs: null, cls: null, scope: "URL" }))).toBe("good");
  });
  it("CrUX sans aucune mesure : sans donnée", () => {
    expect(worstCruxRating(withCrux({ lcpMs: null, inpMs: null, cls: null, scope: "URL" }))).toBeNull();
    expect(distributionOf([{ ...withCrux({ lcpMs: null, inpMs: null, cls: null, scope: "URL" }), lab: null }]).none).toBe(1);
  });
  it("liste vide", () => {
    expect(distributionOf([])).toEqual({ good: 0, needsImprovement: 0, poor: 0, none: 0, total: 0 });
  });
});

const withLab = (score: number | null, crux: CruxData | null = null): PageSpeedReading => ({
  ...READINGS_FIXTURE[0],
  crux,
  lab: score === null ? null : { score, lcpMs: null, cls: null, tbtMs: null },
});

describe("ratePageReading (règle unique)", () => {
  it("CrUX mauvais mais labo bon : mauvaise, source CrUX", () => {
    const r = withLab(95, { lcpMs: 5000, inpMs: 100, cls: 0.01, scope: "URL" });
    expect(ratePageReading(r)).toEqual({ rating: "poor", source: "crux" });
    expect(distributionOf([r]).poor).toBe(1);
  });
  it("sans CrUX : la note de laboratoire (95 bonne, 70 à améliorer, 30 mauvaise)", () => {
    expect(ratePageReading(withLab(95))).toEqual({ rating: "good", source: "lab" });
    expect(ratePageReading(withLab(70))).toEqual({ rating: "needs-improvement", source: "lab" });
    expect(ratePageReading(withLab(30))).toEqual({ rating: "poor", source: "lab" });
    expect(distributionOf([withLab(95), withLab(70), withLab(30)])).toEqual({ good: 1, needsImprovement: 1, poor: 1, none: 0, total: 3 });
  });
  it("CrUX sans mesure : on retombe sur le laboratoire", () => {
    expect(ratePageReading(withLab(95, { lcpMs: null, inpMs: null, cls: null, scope: "URL" }))).toEqual({ rating: "good", source: "lab" });
  });
  it("ni CrUX ni laboratoire : sans donnée", () => {
    expect(ratePageReading(withLab(null))).toEqual({ rating: null, source: null });
    expect(distributionOf([withLab(null)]).none).toBe(1);
  });
  it("part de bonnes pages = bonnes ÷ pages notées", () => {
    expect(goodShareOf(distributionOf([withLab(95), withLab(30), withLab(null)]))).toBe(0.5);
    expect(goodShareOf(distributionOf([withLab(null)]))).toBeNull();
  });
});

describe("formatGain", () => {
  it("ms, octets, les deux, rien", () => {
    expect(norm(formatGain({ ms: 1200, bytes: null }))).toBe("gain estimé : 1,2 s");
    expect(norm(formatGain({ ms: 450, bytes: null }))).toBe("gain estimé : 450 ms");
    expect(norm(formatGain({ ms: null, bytes: 348_160 }))).toBe("gain estimé : 340 Ko");
    expect(norm(formatGain({ ms: 1200, bytes: 348_160 }))).toBe("gain estimé : 1,2 s et 340 Ko");
    expect(norm(formatGain({ ms: null, bytes: 2 * 1024 * 1024 }))).toBe("gain estimé : 2,0 Mo");
    expect(formatGain({ ms: null, bytes: null })).toBe("—");
    expect(formatGain({ ms: 0, bytes: 0 })).toBe("—");
  });
});

describe("sortRecommendations", () => {
  it("par ms décroissant, puis octets, sans modifier l'entrée", () => {
    const input = [...RECOMMENDATIONS_FIXTURE];
    const ids = sortRecommendations(input).map((r) => r.id);
    expect(ids).toEqual(["render-blocking-resources", "unused-javascript", "uses-optimized-images", "dom-size"]);
    expect(input.map((r) => r.id)).toEqual(RECOMMENDATIONS_FIXTURE.map((r) => r.id));
  });
});

describe("splitDescription", () => {
  it("court : pas de suite", () => {
    expect(splitDescription("Court.", 160)).toEqual({ head: "Court.", tail: "" });
  });
  it("long : coupe à un mot et conserve tout le texte", () => {
    const text = "mot ".repeat(100).trim();
    const { head, tail } = splitDescription(text, 50);
    expect(head.length).toBeLessThanOrEqual(50);
    expect(`${head} ${tail}`).toBe(text);
  });
});

describe("shortUrlPath", () => {
  it("chemin et paramètres", () => {
    expect(shortUrlPath("https://exemple.test/")).toBe("/");
    expect(shortUrlPath("https://exemple.test")).toBe("/");
    expect(shortUrlPath("https://exemple.test/blog/a?p=2")).toBe("/blog/a?p=2");
    expect(shortUrlPath("/deja/court")).toBe("/deja/court");
    expect(shortUrlPath("")).toBe("/");
  });
});

describe("échelle", () => {
  it("segments sur 100 %", () => {
    const s = scaleSegments("lcp");
    expect(s.good + s.mid + s.poor).toBeCloseTo(100);
    expect(s.good).toBeCloseTo((2500 / 6000) * 100);
  });
  it("repère borné", () => {
    expect(scalePosition("lcp", 99_999)).toBe(100);
    expect(scalePosition("lcp", -5)).toBe(0);
  });
});

describe("deviceAfterKey", () => {
  it("flèches circulaires, Début, Fin, autre touche", () => {
    expect(deviceAfterKey("MOBILE", "ArrowRight")).toBe("DESKTOP");
    expect(deviceAfterKey("DESKTOP", "ArrowRight")).toBe("MOBILE");
    expect(deviceAfterKey("MOBILE", "ArrowLeft")).toBe("DESKTOP");
    expect(deviceAfterKey("DESKTOP", "Home")).toBe("MOBILE");
    expect(deviceAfterKey("MOBILE", "End")).toBe("DESKTOP");
    expect(deviceAfterKey("MOBILE", "a")).toBeNull();
  });
});

describe("formatMeasureDate", () => {
  it("met la date au format français long", () => {
    expect(formatMeasureDate("2026-10-21")).toBe("21 octobre 2026");
    expect(formatMeasureDate("2026-02-05")).toBe("5 février 2026");
    expect(formatMeasureDate("2026-12-31")).toBe("31 décembre 2026");
  });
  it("écrit 1er pour le premier du mois", () => {
    expect(formatMeasureDate("2026-03-01")).toBe("1er mars 2026");
  });
  it("renvoie le texte d'origine quand la valeur est illisible", () => {
    expect(formatMeasureDate("n'importe quoi")).toBe("n'importe quoi");
    expect(formatMeasureDate("")).toBe("");
    expect(formatMeasureDate("2026-13-01")).toBe("2026-13-01");
    expect(formatMeasureDate("2026-02-30")).toBe("2026-02-30");
    expect(formatMeasureDate("2026-10-21T10:00:00Z")).toBe("2026-10-21T10:00:00Z");
  });
});

describe("plainSpeedMessage (messages réels de pagespeed-client.ts)", () => {
  const plain = (raw: string) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const out = plainSpeedMessage(raw);
    const calls = warn.mock.calls.map((c) => c[1]);
    warn.mockRestore();
    return { out, calls };
  };
  it("quota sans clé : reste un quota atteint, sans nom de variable ; origine en console", () => {
    const raw = "Le quota PageSpeed est atteint. Renseignez la variable d'environnement PAGESPEED_API_KEY du serveur pour obtenir un quota plus large ; la série reprendra plus tard.";
    const { out, calls } = plain(raw);
    expect(out).toContain("La limite de mesures gratuites de Google est atteinte");
    expect(out).not.toContain("PAGESPEED_API_KEY");
    expect(calls).toEqual([raw]);
  });
  it("clé absente : reste une configuration manquante", () => {
    const raw = "Aucune clé PageSpeed n'est renseignée : les mesures fonctionnent, mais avec un quota réduit. Pour l'élargir, renseignez la variable d'environnement PAGESPEED_API_KEY du serveur.";
    expect(plain(raw).out).toMatch(/^Aucune clé PageSpeed n'est renseignée.*prestataire technique/);
  });
  it("réponse illisible", () => {
    expect(plain("La réponse de PageSpeed est illisible (corps non JSON).").out).toBe("La réponse de PageSpeed est illisible.");
  });
  it.each([
    "Le quota journalier de la clé PageSpeed est atteint : la série reprendra plus tard.",
    "La clé PageSpeed est refusée par Google (code 403) : API key not valid.",
    "PageSpeed est momentanément indisponible (code 503)",
    "PageSpeed n'a pas pu analyser cette page (code 400)",
    "PageSpeed est injoignable : Connexion impossible à PageSpeed",
    "Variable PAGESPEED_API_KEY : cas inconnu",
  ])("inchangé : %s", (raw) => {
    expect(plain(raw)).toEqual({ out: raw, calls: [] });
  });
});
