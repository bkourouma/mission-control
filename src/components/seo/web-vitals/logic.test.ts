import { describe, expect, it } from "vitest";
import type { WebVitalsKeyStateDto, WebVitalsPageSummaryDto, WebVitalsTrendPointDto } from "@/lib/seo/web-vitals/api-types";
import { apiErrorMessage, goodShareLabel, orderPages, originOf, pageLabel, panelPhase, parseSamplePercent, percentToRate, rateLimitAdvice, ratingTone, samplesLabel, settingsPhase, snippetForPercent, speedSettingStatus, speedSettingsHref, trendDaysWithData, trendSeriesFor } from "./logic";

const on: WebVitalsKeyStateDto = { enabled: true, key: "abc", scriptUrl: "https://t.example.com/mc-vitals.js", snippet: "x" };
const off: WebVitalsKeyStateDto = { enabled: false, key: null, scriptUrl: on.scriptUrl, snippet: null };
const page = (path: string, samples: number, isOther = false): WebVitalsPageSummaryDto => ({ path, isOther, samples, metrics: [] });
const nulls = { LCP: null, INP: null, CLS: null, FCP: null, TTFB: null };
const zeros = { LCP: 0, INP: 0, CLS: 0, FCP: 0, TTFB: 0 };

describe("échantillonnage", () => {
  it("lit un pourcentage entier entre 1 et 100", () => {
    expect(parseSamplePercent("25")).toBe(25);
    expect(parseSamplePercent(" 12,6 ")).toBe(13);
    for (const bad of ["", "abc", "0", "0,4", "101", "-5"]) expect(parseSamplePercent(bad)).toBeNull();
  });
  it("convertit en taux de balise", () => {
    expect(percentToRate(100)).toBe(1);
    expect(percentToRate(25)).toBe(0.25);
  });
  it("recalcule la balise selon l'échantillonnage", () => {
    expect(snippetForPercent(on, 25)).toBe('<script src="https://t.example.com/mc-vitals.js" data-key="abc" data-sample="0.25" defer></script>');
    expect(snippetForPercent(on, 100)).toContain('data-sample="1"');
    expect(snippetForPercent(off, 50)).toBeNull();
  });
});

describe("libellés", () => {
  it("mesures et part", () => {
    expect(samplesLabel(0)).toBe("Aucune mesure");
    expect(samplesLabel(1)).toBe("1 mesure");
    expect(samplesLabel(1250)).toBe("1 250 mesures");
    expect(goodShareLabel(null)).toBe("—");
    expect(goodShareLabel(0.824)).toBe("82 % de mesures bonnes");
  });
  it("tons de note, null compris", () => {
    expect(ratingTone("good")).toBe("good");
    expect(ratingTone("needs-improvement")).toBe("warn");
    expect(ratingTone("poor")).toBe("poor");
    expect(ratingTone(null)).toBe("none");
  });
  it("conseil de limite et origine", () => {
    expect(rateLimitAdvice(600)).toContain("600 envois par minute");
    expect(originOf(on.scriptUrl)).toBe("https://t.example.com");
    expect(originOf("n'importe quoi")).toBeNull();
    expect(originOf("javascript:alert(1)")).toBeNull();
  });
});

describe("pages et tendance", () => {
  it("trie par mesures et met « autres pages » en dernier, avec son libellé", () => {
    const rows = orderPages([page("(autres pages)", 900, true), page("/a", 10), page("/b", 50)]);
    expect(rows.map((r) => r.path)).toEqual(["/b", "/a", "(autres pages)"]);
    expect(pageLabel(rows[2])).toContain("Autres pages");
    expect(pageLabel(rows[0])).toBe("/b");
  });
  it("saute les jours sans mesure", () => {
    const trend: WebVitalsTrendPointDto[] = [
      { day: "2026-12-01", p75: { ...nulls, LCP: 2000 }, samples: { ...zeros, LCP: 5 } },
      { day: "2026-12-02", p75: nulls, samples: zeros },
      { day: "2026-12-03", p75: { ...nulls, LCP: 2400 }, samples: { ...zeros, LCP: 3 } },
    ];
    expect(trendSeriesFor(trend, "LCP", "x").points).toEqual([
      { date: "2026-12-01", value: 2000 },
      { date: "2026-12-03", value: 2400 },
    ]);
    expect(trendSeriesFor(trend, "INP", "x").points).toEqual([]);
    expect(trendDaysWithData(trend, "LCP")).toBe(2);
  });
});

describe("états", () => {
  it("réglage", () => {
    expect(settingsPhase(on)).toBe("active");
    expect(settingsPhase(off)).toBe("disabled");
  });
  it("panneau", () => {
    expect(panelPhase(off, false)).toBe("no-key");
    expect(panelPhase(on, false)).toBe("waiting");
    expect(panelPhase(on, true)).toBe("data");
    expect(panelPhase(off, true)).toBe("data"); // clé révoquée mais mesures conservées
  });
  it("messages d'erreur", () => {
    expect(apiErrorMessage(409, { code: "site_archived" })).toContain("archivé");
    expect(apiErrorMessage(409, { code: "key_exists" })).toContain("existe déjà");
    expect(apiErrorMessage(401, null)).toContain("session");
    expect(apiErrorMessage(500, null)).toContain("Réessayez");
  });
});

describe("état du réglage dans l'audit", () => {
  it("activée, désactivée, sans donnée", () => {
    expect(speedSettingStatus(on, true)).toEqual({ label: "Mesure chez les visiteurs : activée", note: null });
    expect(speedSettingStatus(on, false).note).toContain("Aucune donnée reçue");
    expect(speedSettingStatus(off, false)).toEqual({ label: "Mesure chez les visiteurs : désactivée", note: null });
  });
  it("lien vers Paramètres", () => {
    expect(speedSettingsHref("abc")).toBe("/seo/abc/parametres#vitesse-reelle");
  });
});
