import { describe, expect, it } from "vitest";
import { competitorsSettingsHref, discoveryHref, domainViewHref, positionsOverviewHref, rankingsEmptyKind, trackedSentence } from "./empty-logic";

const base = { trackedKeywords: 0, archived: false, devicesWithData: [] as ("mobile" | "desktop")[], latestWeek: null, keywordCount: 0 };
const on = { dataForSeoConfigured: true };

describe("rankingsEmptyKind", () => {
  it("aucun mot-clé suivi", () => {
    expect(rankingsEmptyKind(base, on)).toBe("no-keywords");
    // Même si DataForSEO n'est pas configuré ou le site archivé : le vrai manque est l'absence de mots-clés.
    expect(rankingsEmptyKind({ ...base, archived: true }, { dataForSeoConfigured: false })).toBe("no-keywords");
  });
  it("mots-clés suivis mais aucun relevé : en attente", () => {
    expect(rankingsEmptyKind({ ...base, trackedKeywords: 12 }, on)).toBe("pending");
  });
  it("mots-clés suivis, DataForSEO non configuré", () => {
    expect(rankingsEmptyKind({ ...base, trackedKeywords: 3 }, { dataForSeoConfigured: false })).toBe("not-configured");
  });
  it("site archivé avec mots-clés et sans relevé", () => {
    expect(rankingsEmptyKind({ ...base, trackedKeywords: 3, archived: true }, { dataForSeoConfigured: false })).toBe("archived");
  });
  it("des relevés existent ailleurs (autre appareil)", () => {
    expect(rankingsEmptyKind({ ...base, trackedKeywords: 3, devicesWithData: ["desktop"] }, on)).toBe("no-data");
  });
  it("relevés présents : pas de vide", () => {
    expect(rankingsEmptyKind({ ...base, trackedKeywords: 3, devicesWithData: ["mobile"], latestWeek: "2026-10-19", keywordCount: 3 }, on)).toBeNull();
    // Relevés historiques mais plus de mot-clé suivi : on affiche quand même les relevés.
    expect(rankingsEmptyKind({ ...base, devicesWithData: ["mobile"], latestWeek: "2026-10-19", keywordCount: 1 }, on)).toBeNull();
  });
});

describe("textes et liens", () => {
  it("accord du singulier et du pluriel", () => {
    expect(trackedSentence(1)).toBe("1 mot-clé est suivi");
    expect(trackedSentence(8)).toBe("8 mots-clés sont suivis");
  });
  it("liens encodés", () => {
    expect(positionsOverviewHref("s 1")).toBe("/seo/s%201/positions/vue-ensemble");
    expect(competitorsSettingsHref("s1")).toBe("/seo/s1/parametres#concurrents");
    expect(discoveryHref("s1")).toBe("/seo/s1/concurrents?vue=decouverte");
  });
});

describe("domainViewHref", () => {
  it("renvoie vers la vue d'un domaine du site", () => {
    expect(domainViewHref("s 1")).toBe("/seo/s%201/concurrents?vue=domaine");
  });
});
