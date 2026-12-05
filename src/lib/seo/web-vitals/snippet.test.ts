import { describe, expect, it } from "vitest";
import { buildVitalsSnippet, normalizeSampleRate, vitalsScriptUrl } from "./snippet";

describe("balise à coller", () => {
  it("adresse du script à partir de APP_URL", () => {
    expect(vitalsScriptUrl("https://tableau.exemple.com")).toBe("https://tableau.exemple.com/mc-vitals.js");
    expect(vitalsScriptUrl("https://tableau.exemple.com//")).toBe("https://tableau.exemple.com/mc-vitals.js");
  });

  it("balise complète, échantillonnage réglable", () => {
    const key = "abcdefghijklmnopqrstuvwxyz012345";
    const scriptUrl = "https://tableau.exemple.com/mc-vitals.js";
    expect(buildVitalsSnippet({ scriptUrl, key })).toBe(`<script src="${scriptUrl}" data-key="${key}" data-sample="1" defer></script>`);
    expect(buildVitalsSnippet({ scriptUrl, key, sample: 0.25 })).toContain('data-sample="0.25"');
  });

  it("échappe les attributs", () => {
    expect(buildVitalsSnippet({ scriptUrl: 'https://x/"><img>', key: "k" })).toContain('src="https://x/&quot;&gt;&lt;img&gt;"');
  });

  it("taux d'échantillonnage borné entre 0 et 1, 4 décimales, invalide → 1", () => {
    expect(normalizeSampleRate(0.5)).toBe(0.5);
    expect(normalizeSampleRate("0.1")).toBe(0.1);
    expect(normalizeSampleRate(2)).toBe(1);
    expect(normalizeSampleRate(-1)).toBe(0);
    expect(normalizeSampleRate(0.123456)).toBe(0.1235);
    expect(normalizeSampleRate("abc")).toBe(1);
    expect(normalizeSampleRate(Number.NaN)).toBe(1);
    expect(normalizeSampleRate(undefined)).toBe(1);
  });
});
