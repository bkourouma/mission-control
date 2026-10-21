import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_RECOMMENDATIONS, parsePagespeedResponse } from "./parse";
import { localizeAudit } from "./recommendations-fr";

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, "fixtures", name), "utf8"));
}

function audit(extra: Record<string, unknown>) {
  return { title: "Titre", score: 0.3, scoreDisplayMode: "metricSavings", ...extra };
}

function withAudits(audits: Record<string, unknown>, perf: unknown = 0.5) {
  return {
    lighthouseResult: { audits, categories: { performance: { score: perf } } },
  };
}

describe("parsePagespeedResponse : fixtures", () => {
  it("mobile avec CrUX de la page : crux URL, labo et recommandations triées", () => {
    const r = parsePagespeedResponse(fixture("psi-mobile-crux-url.json"));
    expect(r.error).toBeNull();
    expect(r.crux).toEqual({ lcpMs: 3200, inpMs: 310, cls: 0.08, scope: "URL" });
    expect(r.lab).toEqual({ score: 47, lcpMs: 4121, cls: 0.083, tbtMs: 612 });
    expect(r.recommendations.map((x) => x.id)).toEqual([
      "render-blocking-resources",
      "unused-javascript", // 850 ms, plus d'octets
      "uses-optimized-images",
      "modern-image-formats",
      "unused-css-rules",
      "dom-size", // sans gain chiffré, après ceux qui en ont
      "third-party-summary",
      "bootup-time",
    ]);
    const first = r.recommendations[0];
    expect(first.title).toBe(localizeAudit("render-blocking-resources", "Eliminate render-blocking resources").title);
    expect(first.description).toBe(localizeAudit("render-blocking-resources", "Eliminate render-blocking resources").description);
    expect(first.estimatedGain).toEqual({ ms: 1240, bytes: null });
    expect(r.recommendations[1].estimatedGain).toEqual({ ms: 850, bytes: 412300 });
    expect(r.recommendations[5].estimatedGain).toEqual({ ms: null, bytes: null });
  });

  it("exclut les audits réussis, hors performance, informatifs et les diagnostics bien notés", () => {
    const ids = parsePagespeedResponse(fixture("psi-mobile-crux-url.json")).recommendations.map((x) => x.id);
    for (const absent of ["server-response-time", "uses-text-compression", "image-alt", "meta-description", "font-display", "viewport", "mainthread-work-breakdown", "largest-contentful-paint"]) {
      expect(ids).not.toContain(absent);
    }
  });

  it("origin_fallback: les métriques de loadingExperience sont de portée ORIGINE (INP sous son nom expérimental, FID ignoré)", () => {
    const r = parsePagespeedResponse(fixture("psi-origin-fallback.json"));
    expect(r.crux).toEqual({ lcpMs: 2300, inpMs: 180, cls: 0.04, scope: "ORIGINE" });
    expect(r.lab?.score).toBe(78);
    expect(r.error).toBeNull();
  });

  it("repli sur originLoadingExperience quand les métriques côté URL sont vides", () => {
    const base = fixture("psi-origin-fallback.json") as Record<string, unknown>;
    const r = parsePagespeedResponse({ ...base, loadingExperience: { id: "https://www.exemple.test/contact", metrics: {} } });
    expect(r.crux).toEqual({ lcpMs: 2300, inpMs: 180, cls: 0.04, scope: "ORIGINE" });
  });

  it("origin_fallback absent ou faux : portée URL", () => {
    const m = { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2000 } };
    expect(parsePagespeedResponse({ loadingExperience: { metrics: m, origin_fallback: false } }).crux?.scope).toBe("URL");
    expect(parsePagespeedResponse({ loadingExperience: { metrics: m, origin_fallback: true } }).crux?.scope).toBe("ORIGINE");
  });

  it("sans aucune donnée CrUX : crux null mais labo présent", () => {
    const r = parsePagespeedResponse(fixture("psi-no-crux.json"));
    expect(r.crux).toBeNull();
    expect(r.lab).toEqual({ score: 62, lcpMs: 3300, cls: 0.12, tbtMs: 340 });
    expect(r.recommendations.map((x) => x.id)).toEqual(["unused-javascript", "uses-long-cache-ttl"]);
  });

  it("erreur Lighthouse : labo null, message français sans secret ni adresse", () => {
    const r = parsePagespeedResponse(fixture("psi-lighthouse-error.json"));
    expect(r.lab).toBeNull();
    expect(r.crux).toBeNull();
    expect(r.recommendations).toEqual([]);
    expect(r.error).toMatch(/^Lighthouse n'a pas pu mesurer cette page : FAILED_DOCUMENT_REQUEST/);
    expect(r.error).not.toContain("SECRET123");
    expect(r.error).not.toContain("exemple.test");
    expect((r.error ?? "").length).toBeLessThan(260);
  });

  it("ordinateur, tout est bon : peu de recommandations", () => {
    const r = parsePagespeedResponse(fixture("psi-desktop-good.json"));
    expect(r.crux).toEqual({ lcpMs: 1400, inpMs: 90, cls: 0.01, scope: "URL" });
    expect(r.lab).toEqual({ score: 99, lcpMs: 820, cls: 0.004, tbtMs: 0 });
    expect(r.recommendations.map((x) => x.id)).toEqual(["unused-css-rules"]);
  });
});

describe("parsePagespeedResponse : CrUX", () => {
  const block = (metrics: Record<string, unknown>) => ({ metrics });

  it("divise le CLS par 100", () => {
    const r = parsePagespeedResponse({ loadingExperience: block({ CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 25 } }) });
    expect(r.crux).toEqual({ lcpMs: null, inpMs: null, cls: 0.25, scope: "URL" });
  });

  it("accepte l'INP sous les deux noms, le nom définitif d'abord", () => {
    const a = parsePagespeedResponse({ loadingExperience: block({ INTERACTION_TO_NEXT_PAINT: { percentile: 150 } }) });
    const b = parsePagespeedResponse({ loadingExperience: block({ EXPERIMENTAL_INTERACTION_TO_NEXT_PAINT: { percentile: 220 } }) });
    const c = parsePagespeedResponse({
      loadingExperience: block({ INTERACTION_TO_NEXT_PAINT: { percentile: 150 }, EXPERIMENTAL_INTERACTION_TO_NEXT_PAINT: { percentile: 220 } }),
    });
    expect(a.crux?.inpMs).toBe(150);
    expect(b.crux?.inpMs).toBe(220);
    expect(c.crux?.inpMs).toBe(150);
  });

  it("ignore le FID seul : pas de donnée exploitable", () => {
    const r = parsePagespeedResponse({ loadingExperience: block({ FIRST_INPUT_DELAY_MS: { percentile: 10 } }) });
    expect(r.crux).toBeNull();
  });

  it("garde la portée URL avec une seule métrique, sans compléter par l'origine", () => {
    const r = parsePagespeedResponse({
      loadingExperience: block({ LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2000 } }),
      originLoadingExperience: block({ LARGEST_CONTENTFUL_PAINT_MS: { percentile: 9000 }, INTERACTION_TO_NEXT_PAINT: { percentile: 100 } }),
    });
    expect(r.crux).toEqual({ lcpMs: 2000, inpMs: null, cls: null, scope: "URL" });
  });

  it("un champ inattendu donne null", () => {
    const r = parsePagespeedResponse({
      loadingExperience: block({ LARGEST_CONTENTFUL_PAINT_MS: { percentile: "vite" }, INTERACTION_TO_NEXT_PAINT: null, CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 5 } }),
    });
    expect(r.crux).toEqual({ lcpMs: null, inpMs: null, cls: 0.05, scope: "URL" });
  });
});

describe("parsePagespeedResponse : laboratoire", () => {
  it("garde les valeurs présentes et met null ailleurs", () => {
    const r = parsePagespeedResponse({
      lighthouseResult: { categories: { performance: { score: 0.555 } }, audits: { "total-blocking-time": { numericValue: 120.4 } } },
    });
    expect(r.lab).toEqual({ score: 56, lcpMs: null, cls: null, tbtMs: 120 });
    expect(r.error).toBeNull();
  });

  it("score de performance null : labo null et erreur générique", () => {
    const r = parsePagespeedResponse({ lighthouseResult: { categories: { performance: { score: null } }, audits: {} } });
    expect(r.lab).toBeNull();
    expect(r.error).toMatch(/^Lighthouse n'a pas pu mesurer cette page/);
  });

  it("lighthouseResult absent : labo null et erreur", () => {
    const r = parsePagespeedResponse({ loadingExperience: { metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 1000 } } } });
    expect(r.lab).toBeNull();
    expect(r.error).toMatch(/Lighthouse/);
    expect(r.crux?.lcpMs).toBe(1000);
  });

  it("runtimeError sans détail : message générique ; message trop long tronqué", () => {
    const sans = parsePagespeedResponse({ lighthouseResult: { runtimeError: {} } });
    expect(sans.error).toBe("Lighthouse n'a pas pu mesurer cette page.");
    const long = parsePagespeedResponse({ lighthouseResult: { runtimeError: { code: "NO_FCP", message: "x".repeat(2000) } } });
    expect(long.error?.startsWith("Lighthouse n'a pas pu mesurer cette page : NO_FCP : ")).toBe(true);
    expect((long.error ?? "").length).toBeLessThan(260);
  });
});

describe("parsePagespeedResponse : recommandations", () => {
  it("trie par gain en ms, puis octets, puis id", () => {
    const r = parsePagespeedResponse(
      withAudits({
        b: audit({ details: { overallSavingsMs: 100, overallSavingsBytes: 10 } }),
        a: audit({ details: { overallSavingsMs: 100, overallSavingsBytes: 10 } }),
        c: audit({ details: { overallSavingsMs: 100, overallSavingsBytes: 500 } }),
        d: audit({ details: { overallSavingsMs: 900 } }),
        e: audit({ details: { overallSavingsBytes: 99999 } }), // octets seuls : après ceux qui ont des ms
      }),
    );
    expect(r.recommendations.map((x) => x.id)).toEqual(["d", "c", "a", "b", "e"]);
    expect(r.recommendations[4].estimatedGain).toEqual({ ms: null, bytes: 99999 });
  });

  it("plafonne à MAX_RECOMMENDATIONS en gardant les plus gros gains", () => {
    const audits: Record<string, unknown> = {};
    for (let i = 1; i <= 15; i++) audits[`audit-${String(i).padStart(2, "0")}`] = audit({ details: { overallSavingsMs: i * 10 } });
    const r = parsePagespeedResponse(withAudits(audits));
    expect(MAX_RECOMMENDATIONS).toBe(10);
    expect(r.recommendations).toHaveLength(MAX_RECOMMENDATIONS);
    expect(r.recommendations[0].id).toBe("audit-15");
    expect(r.recommendations[9].id).toBe("audit-06");
  });

  it("exclut l'audit réussi, le gain nul et l'opportunité sans gain", () => {
    const r = parsePagespeedResponse(
      withAudits({
        ok: audit({ score: 1, details: { overallSavingsMs: 500 } }),
        zero: audit({ details: { type: "opportunity", overallSavingsMs: 0, overallSavingsBytes: 0 } }),
        info: audit({ score: null, scoreDisplayMode: "informative" }),
        na: audit({ score: null, scoreDisplayMode: "notApplicable", details: { overallSavingsMs: 300 } }),
        gain: audit({ details: { overallSavingsMs: 5 } }),
      }),
    );
    // « na » a un gain chiffré malgré son mode : seul « gain » et « na » sont retenus, jamais les trois autres
    expect(r.recommendations.map((x) => x.id)).toEqual(["na", "gain"]);
  });

  it("diagnostic sans gain : retenu seulement sous 0,9, après les audits à gain, avec metricSavings en ms", () => {
    const r = parsePagespeedResponse(
      withAudits({
        "dom-size": audit({ score: 0.2, scoreDisplayMode: "numeric", numericValue: 3000 }),
        "bootup-time": audit({ score: 0.9, scoreDisplayMode: "numeric" }),
        "long-tasks": audit({ score: 0.5, scoreDisplayMode: "metricSavings", metricSavings: { TBT: 250, LCP: 0 } }),
        "network-requests": audit({ score: 0.8, scoreDisplayMode: "numeric" }),
      }),
    );
    expect(r.recommendations.map((x) => x.id)).toEqual(["long-tasks", "dom-size", "network-requests"]);
    expect(r.recommendations[0].estimatedGain).toEqual({ ms: 250, bytes: null });
  });

  it("filtre par auditRefs de la catégorie performance (hors metrics, hidden, budgets)", () => {
    const r = parsePagespeedResponse({
      lighthouseResult: {
        categories: {
          performance: {
            score: 0.5,
            auditRefs: [
              { id: "dedans", group: "load-opportunities" },
              { id: "sans-groupe" },
              { id: "metrique", group: "metrics" },
              { id: "cache", group: "hidden" },
              { id: "budget", group: "budgets" },
            ],
          },
        },
        audits: {
          dedans: audit({ details: { overallSavingsMs: 100 } }),
          "sans-groupe": audit({ details: { overallSavingsMs: 90 } }),
          metrique: audit({ details: { overallSavingsMs: 80 } }),
          cache: audit({ details: { overallSavingsMs: 70 } }),
          budget: audit({ details: { overallSavingsMs: 60 } }),
          dehors: audit({ details: { overallSavingsMs: 500 } }),
        },
      },
    });
    expect(r.recommendations.map((x) => x.id)).toEqual(["dedans", "sans-groupe"]);
  });

  it("utilise localizeAudit pour le titre et la description", () => {
    const r = parsePagespeedResponse(withAudits({ "unused-javascript": audit({ title: "Reduce unused JavaScript", details: { overallSavingsMs: 10 } }) }));
    const expected = localizeAudit("unused-javascript", "Reduce unused JavaScript");
    expect(r.recommendations[0]).toMatchObject({ id: "unused-javascript", title: expected.title, description: expected.description });
  });
});

describe("parsePagespeedResponse : entrées invalides", () => {
  it.each([[null], [undefined], ["texte"], [42], [[]], [{}], [{ error: { code: 500, message: "Erreur interne" } }]])("%j : rien d'exploitable, erreur en français", (input) => {
    const r = parsePagespeedResponse(input);
    expect(r.crux).toBeNull();
    expect(r.lab).toBeNull();
    expect(r.recommendations).toEqual([]);
    expect(r.error).toMatch(/PageSpeed Insights/);
  });

  it("ne lève pas d'exception sur des formes aberrantes", () => {
    const bad = { loadingExperience: 5, originLoadingExperience: [], lighthouseResult: { audits: [1, 2], categories: "x", runtimeError: "oups" } };
    expect(() => parsePagespeedResponse(bad)).not.toThrow();
    const r = parsePagespeedResponse(bad);
    expect(r.crux).toBeNull();
    expect(r.lab).toBeNull();
    expect(r.error).not.toBeNull();
  });
});
