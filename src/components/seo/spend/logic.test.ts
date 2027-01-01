import { describe, expect, it } from "vitest";
import type { SpendSummary } from "@/lib/seo/spend-summary-core";
import {
  alertTextClass,
  alertWord,
  forecastCoverage,
  forecastSentence,
  NOT_CONFIGURED_TEXT,
  progressTone,
  progressValueText,
  remainingSentence,
  spentSentence,
  stateMessage,
} from "./logic";

const base: SpendSummary = {
  month: "2026-10",
  spentUsd: 12.5,
  capUsd: 50,
  remainingUsd: 37.5,
  percentUsed: 25,
  alertLevel: "ok",
  configured: true,
  forecast: { totalUsd: 5.22, siteUsd: 2.1, trackedKeywords: 100, siteTrackedKeywords: 40, devices: 2, percentOfCap: 10.44, withinCap: true },
  collection: { state: "collecting", message: "x", lastCheckedAt: null, expected: 200, collected: 100, pending: 0 },
  breakdown: null,
};

describe("textes du compteur", () => {
  it("phrase de dépense et reste", () => {
    const nb = " ";
    expect(spentSentence(base)).toBe(`12,50${nb}$ dépensés sur 50${nb}$ ce mois-ci`);
    expect(remainingSentence(base)).toBe(`Il reste 37,50${nb}$ ce mois-ci`);
    expect(remainingSentence({ remainingUsd: 0, alertLevel: "cap_reached" })).toMatch(/Plafond atteint/);
  });

  it("valeur lue par un lecteur d'écran", () => {
    expect(progressValueText({ spentUsd: 12.5, capUsd: 50, percentUsed: 25 })).toMatch(/sur 50.\$ \(25 %\)/);
    expect(progressValueText({ spentUsd: 1, capUsd: 3, percentUsed: 33.3 })).toContain("33,3 %");
  });

  it("coût prévisionnel : part du site seulement si demandée, couverture explicite", () => {
    expect(forecastSentence(base.forecast)).toMatch(/100 mots-clés suivis \(ce site : 2,10.\$\)/);
    expect(forecastSentence({ ...base.forecast, siteUsd: null })).not.toMatch(/ce site/);
    expect(forecastSentence({ ...base.forecast, trackedKeywords: 1, siteUsd: null })).toMatch(/1 mot-clé suivi$/);
    expect(forecastCoverage(2)).toMatch(/2 appareils/);
    expect(forecastCoverage(2)).toMatch(/métriques/);
  });

  it("message d'état : plafond atteint, non configuré, rien à signaler", () => {
    expect(stateMessage(base)).toBeNull();
    expect(stateMessage({ ...base, alertLevel: "cap_reached" })).toMatch(/En pause : plafond atteint, reprise le mois prochain/);
    expect(stateMessage({ ...base, collection: { ...base.collection, state: "not_configured" } })).toBeNull();
  });

  it("le texte « non configuré » ne montre aucun nom de variable", () => {
    expect(NOT_CONFIGURED_TEXT).toContain("DataForSEO");
    expect(NOT_CONFIGURED_TEXT).not.toMatch(/[A-Z0-9]+_[A-Z0-9_]+|\.env/);
  });

  it("tons, couleurs et mots par niveau", () => {
    expect(progressTone("ok")).toBe("default");
    expect(progressTone("warning")).toBe("warning");
    expect(progressTone("cap_reached")).toBe("error");
    expect(alertTextClass("warning")).toBe("text-warning");
    expect(alertTextClass("cap_reached")).toBe("text-destructive");
    expect(alertWord("ok")).toBeNull();
    expect(alertWord("warning")).toBe("Proche du plafond");
    expect(alertWord("cap_reached")).toBe("Plafond atteint");
  });
});
