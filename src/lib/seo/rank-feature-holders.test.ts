import { describe, expect, it } from "vitest";
import {
  competitorsHoldingFeature, featuresOccupiedBy, holdersKnown, holdersOf, occupiedFeatureTotal, topHoldersByFeature, unidentifiedFeatures,
  type HoldersCheck,
} from "./rank-feature-holders";

const nouveau = (keywordId: string, holders: HoldersCheck["featureHolders"], features: HoldersCheck["features"]): HoldersCheck => ({ keywordId, features, featureHolders: holders });
const ancien: HoldersCheck = { keywordId: "old", features: ["images", "video"], featureHolders: {} };

describe("holdersOf / featuresOccupiedBy", () => {
  const holders = { images: ["a.com", "blog.exemple.com"], video: ["youtube.com"], local_pack: ["exemple.com.evil.net"] };
  it("holdersOf renvoie une copie, vide si inconnu", () => {
    expect(holdersOf(holders, "images")).toEqual(["a.com", "blog.exemple.com"]);
    expect(holdersOf(holders, "ai_overview")).toEqual([]);
  });
  it("sous-domaine accepté, faux positif refusé, ordre de SERP_FEATURES", () => {
    expect(featuresOccupiedBy(holders, "exemple.com")).toEqual(["images"]);
    expect(featuresOccupiedBy({ video: ["a.com"], ai_overview: ["www.a.com"] }, "A.com")).toEqual(["ai_overview", "video"]);
    expect(featuresOccupiedBy(holders, "")).toEqual([]);
  });
});

describe("holdersKnown / unidentifiedFeatures", () => {
  it("ancien relevé : données absentes", () => {
    expect(holdersKnown(ancien)).toBe(false);
    expect(unidentifiedFeatures(ancien)).toEqual([]);
  });
  it("relevé sans élément : connu", () => {
    expect(holdersKnown({ features: [], featureHolders: {} })).toBe(true);
  });
  it("relevé nouveau : un élément sans entrée = occupant non identifié", () => {
    const c = nouveau("k", { images: ["a.com"] }, ["images", "video"]);
    expect(holdersKnown(c)).toBe(true);
    expect(unidentifiedFeatures(c)).toEqual(["video"]);
  });
});

describe("topHoldersByFeature", () => {
  const checks = [
    nouveau("k1", { images: ["a.com", "b.com"] }, ["images"]),
    nouveau("k2", { images: ["a.com", "c.com"] }, ["images"]),
    nouveau("k3", { images: ["b.com"], video: ["a.com"] }, ["images", "video"]),
    nouveau("k3", { images: ["b.com"] }, ["images"]), // même mot-clé, autre relevé : compte pour un
    ancien,
  ];
  it("compte les mots-clés distincts, trie, ignore les relevés anciens", () => {
    expect(topHoldersByFeature(checks, "images", 10)).toEqual([
      { domain: "a.com", keywords: 2 },
      { domain: "b.com", keywords: 2 },
      { domain: "c.com", keywords: 1 },
    ]);
  });
  it("respecte la limite ; limite nulle ou négative -> vide ; élément absent -> vide", () => {
    expect(topHoldersByFeature(checks, "images", 1)).toEqual([{ domain: "a.com", keywords: 2 }]);
    expect(topHoldersByFeature(checks, "images", 0)).toEqual([]);
    expect(topHoldersByFeature(checks, "local_pack", 5)).toEqual([]);
  });
  it("sans identifiant de mot-clé, un relevé = un mot-clé", () => {
    const sans: HoldersCheck[] = [{ features: ["video"], featureHolders: { video: ["a.com"] } }, { features: ["video"], featureHolders: { video: ["a.com"] } }];
    expect(topHoldersByFeature(sans, "video", 3)).toEqual([{ domain: "a.com", keywords: 2 }]);
  });
});

describe("occupiedFeatureTotal / competitorsHoldingFeature", () => {
  const checks = [
    nouveau("k1", { images: ["rival.com"], video: ["rival.com", "autre.org"] }, ["images", "video"]),
    nouveau("k2", { images: ["sub.rival.com"] }, ["images", "local_pack"]),
    ancien,
  ];
  it("somme des éléments distincts par relevé, ancien ignoré", () => {
    expect(occupiedFeatureTotal(checks, "rival.com")).toBe(3);
    expect(occupiedFeatureTotal(checks, "inconnu.net")).toBe(0);
  });
  it("null si aucun relevé aux occupants connus", () => {
    expect(occupiedFeatureTotal([ancien], "rival.com")).toBeNull();
    expect(occupiedFeatureTotal([], "rival.com")).toBeNull();
    expect(competitorsHoldingFeature([ancien], "images", ["rival.com"])).toBeNull();
  });
  it("nombre de concurrents occupant un élément", () => {
    expect(competitorsHoldingFeature(checks, "video", ["rival.com", "autre.org", "x.net"])).toBe(2);
    expect(competitorsHoldingFeature(checks, "local_pack", ["rival.com"])).toBe(0);
  });
});
