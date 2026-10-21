import { describe, expect, it } from "vitest";
import type { SerpFeatureKeyword, SerpFeatureRow } from "@/lib/seo/rank-metrics-types";
import {
  HOLDER_UNIDENTIFIED_LABEL,
  HOLDER_UNKNOWN_LABEL,
  OWNER_UNKNOWN_NOTICE,
  featureBar,
  featureCellRank,
  featureCellState,
  featureStatus,
  holderCountText,
  holdersCsv,
  isTrackedCompetitor,
  noFeaturesAtAll,
  orderFeatures,
  otherHoldersText,
  pctText,
  showOwnerNotice,
  sortFeatureKeywords,
} from "./logic";

describe("featureCellState", () => {
  it("occupé / autre site / absent", () => {
    expect(featureCellState(["video", "images"], ["video"], "video")).toBe("owned");
    expect(featureCellState(["video", "images"], ["video"], "images")).toBe("other");
    expect(featureCellState(["video"], [], "local_pack")).toBe("none");
  });
  it("tri : occupé > autre > absent", () => {
    expect(featureCellRank("owned")).toBeGreaterThan(featureCellRank("other"));
    expect(featureCellRank("other")).toBeGreaterThan(featureCellRank("none"));
  });
});

describe("featureStatus", () => {
  it("quatre situations", () => {
    expect(featureStatus({ present: 0, owned: 0 })).toBe("absent");
    expect(featureStatus({ present: 4, owned: 0 })).toBe("to-conquer");
    expect(featureStatus({ present: 4, owned: 1 })).toBe("partly-owned");
    expect(featureStatus({ present: 4, owned: 4 })).toBe("fully-owned");
  });
});

describe("featureBar", () => {
  it("segments relatifs aux mots-clés relevés", () => {
    expect(featureBar({ present: 5, owned: 2 }, 10)).toEqual({ ownedWidth: 20, otherWidth: 30 });
  });
  it("rien de présent ou rien de relevé : barre vide", () => {
    expect(featureBar({ present: 0, owned: 0 }, 10)).toEqual({ ownedWidth: 0, otherWidth: 0 });
    expect(featureBar({ present: 3, owned: 1 }, 0)).toEqual({ ownedWidth: 0, otherWidth: 0 });
  });
  it("occupé supérieur à présent : plafonné", () => {
    expect(featureBar({ present: 2, owned: 5 }, 10)).toEqual({ ownedWidth: 20, otherWidth: 0 });
  });
});

describe("pctText", () => {
  it("formate", () => {
    expect(pctText(23.456)).toBe("23,5 %");
    expect(pctText(null)).toBe("—");
  });
});

describe("tris", () => {
  const k = (query: string, owned: boolean, volume: number | null): SerpFeatureKeyword => ({ keywordId: query, query, position: 1, volume, owned, holders: [], holdersKnown: true });
  it("mots-clés : occupés d'abord, puis volume", () => {
    expect(sortFeatureKeywords([k("a", false, 100), k("b", true, 1), k("c", false, null), k("d", false, 500)]).map((x) => x.query)).toEqual(["b", "d", "a", "c"]);
  });
  const row = (label: string, present: number): SerpFeatureRow => ({ feature: "video", label, present, owned: 0, opportunities: present, presentPct: null, keywords: [], topHolders: [] });
  it("éléments : plus présents d'abord", () => {
    expect(orderFeatures([row("B", 1), row("A", 3), row("C", 1)]).map((r) => r.label)).toEqual(["A", "B", "C"]);
  });
  it("aucun élément nulle part", () => {
    expect(noFeaturesAtAll({ features: [row("A", 0)] })).toBe(true);
    expect(noFeaturesAtAll({ features: [row("A", 1)] })).toBe(false);
  });
});

describe("occupants", () => {
  it("avertissement : seulement si un relevé affiché n'a pas ses occupants", () => {
    expect(showOwnerNotice({ holdersMissing: true })).toBe(true);
    expect(showOwnerNotice({ holdersMissing: false })).toBe(false);
    expect(OWNER_UNKNOWN_NOTICE).toContain("antérieurs à l'enregistrement des occupants");
  });
  it("texte de l'occupant : domaines > non identifié (récent) > autre site (ancien)", () => {
    expect(otherHoldersText(["a.com", "b.com"], true)).toBe("a.com, b.com");
    expect(otherHoldersText([], true)).toBe(HOLDER_UNIDENTIFIED_LABEL);
    expect(otherHoldersText([], false)).toBe(HOLDER_UNKNOWN_LABEL);
  });
  it("concurrent suivi : domaine ou sous-domaine, jamais un domaine voisin", () => {
    expect(isTrackedCompetitor("blog.rival.com", ["rival.com"])).toBe(true);
    expect(isTrackedCompetitor("rival.com", ["rival.com"])).toBe(true);
    expect(isTrackedCompetitor("xrival.com", ["rival.com"])).toBe(false);
    expect(isTrackedCompetitor("a.com", [])).toBe(false);
  });
  it("export CSV : domaines distincts séparés par « | », vide sans occupant", () => {
    expect(holdersCsv({ holders: { images: ["a.com", "b.com"], video: ["a.com"] } })).toBe("a.com | b.com");
    expect(holdersCsv({ holders: {} })).toBe("");
  });
  it("pluriel du nombre de mots-clés", () => {
    expect(holderCountText(1)).toBe("1 mot-clé");
    expect(holderCountText(12)).toBe("12 mots-clés");
  });
});
