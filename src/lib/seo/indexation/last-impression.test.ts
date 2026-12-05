import { describe, expect, it } from "vitest";
import { lastImpressionNotice } from "./last-impression";

const NOW = new Date("2026-12-05T10:00:00.000Z");
const base = {
  lastImpressionDay: "2026-10-26",
  collectedTo: "2026-12-03",
  lastSuccessAt: "2026-12-05T09:00:00.000Z",
  hasAnyData: true,
  today: "2026-12-05",
  now: NOW,
};

describe("lastImpressionNotice", () => {
  it("collecte à jour, plus aucune impression depuis 7 jours ou plus : la mention donne la date et l'ancienneté", () => {
    expect(lastImpressionNotice(base)).toEqual({
      lastImpressionDay: "2026-10-26",
      daysAgo: 40,
      text: "Dernière impression enregistrée : 26 oct. 2026 (il y a 40 jours)",
    });
  });

  it("rien quand des impressions sont récentes (moins de 7 jours avant la fin de la collecte)", () => {
    expect(lastImpressionNotice({ ...base, lastImpressionDay: "2026-11-27" })).toBeNull();
    expect(lastImpressionNotice({ ...base, lastImpressionDay: "2026-12-03" })).toBeNull();
  });

  it("à partir de 7 jours pile", () => {
    expect(lastImpressionNotice({ ...base, lastImpressionDay: "2026-11-26" })?.text).toBe("Dernière impression enregistrée : 26 nov. 2026 (il y a 9 jours)");
  });

  it("rien quand la collecte n'est pas à jour (le retard de collecte n'est pas une absence d'impression)", () => {
    expect(lastImpressionNotice({ ...base, lastSuccessAt: "2026-11-20T09:00:00.000Z" })).toBeNull();
    expect(lastImpressionNotice({ ...base, lastSuccessAt: null })).toBeNull();
  });

  it("rien sans donnée ni fin de collecte connue", () => {
    expect(lastImpressionNotice({ ...base, hasAnyData: false })).toBeNull();
    expect(lastImpressionNotice({ ...base, collectedTo: null })).toBeNull();
  });

  it("aucune impression sur toute la période collectée", () => {
    expect(lastImpressionNotice({ ...base, lastImpressionDay: null })).toEqual({
      lastImpressionDay: null,
      daysAgo: null,
      text: "Aucune impression enregistrée dans les données collectées.",
    });
  });
});
