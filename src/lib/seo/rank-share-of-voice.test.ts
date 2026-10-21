import { describe, expect, it } from "vitest";
import { ctrAt } from "@/lib/seo/rank-ctr";
import { bestRanksByDomain, shareOfVoicePct, type ShareOfVoiceRow } from "@/lib/seo/rank-share-of-voice";

const row = (position: number | null, volume: number | null, competitorRanks: (number | null)[]): ShareOfVoiceRow => ({ position, volume, competitorRanks });

describe("bestRanksByDomain", () => {
  it("meilleur rang, sous-domaines compris, jamais de faux positif", () => {
    const results: [number, string][] = [[1, "xconcurrent.com"], [2, "blog.concurrent.com"], [5, "concurrent.com"], [7, "www.autre.fr"]];
    expect(bestRanksByDomain(results, ["concurrent.com", "autre.fr", "absent.org"])).toEqual({ "concurrent.com": 2, "autre.fr": 7, "absent.org": null });
  });
  it("résultats vides : tous null", () => {
    expect(bestRanksByDomain([], ["a.com", "b.com"])).toEqual({ "a.com": null, "b.com": null });
  });
});

describe("shareOfVoicePct", () => {
  it("un site et un concurrent à égalité (même position) : 50 %", () => {
    expect(shareOfVoicePct([row(3, 1000, [3])])).toBe(50);
  });

  it("formule : clics du site ÷ (site + concurrents), pondérés par le volume", () => {
    // mot-clé 1 : site 1er, concurrent 2e ; mot-clé 2 : site 5e, concurrent 1er.
    const rows = [row(1, 1000, [2]), row(5, 500, [1])];
    const site = 1000 * ctrAt(1) + 500 * ctrAt(5);
    const rival = 1000 * ctrAt(2) + 500 * ctrAt(1);
    expect(shareOfVoicePct(rows)).toBe(Math.round((site / (site + rival)) * 1000) / 10);
    expect(shareOfVoicePct(rows)).toBe(52); // 325 ÷ (325 + 300)
  });

  it("plusieurs concurrents : leurs clics s'additionnent", () => {
    // site 1er (0,30), deux concurrents 2e (0,15 chacun) : 0,30 ÷ 0,60
    expect(shareOfVoicePct([row(1, 100, [2, 2])])).toBe(50);
  });

  it("seul classé : 100 %", () => {
    expect(shareOfVoicePct([row(4, 800, [null, null])])).toBe(100);
  });

  it("site absent alors que des concurrents sont classés : 0 %", () => {
    expect(shareOfVoicePct([row(null, 800, [1])])).toBe(0);
    expect(shareOfVoicePct([row(150, 800, [1])])).toBe(0); // hors top 100 : CTR 0
  });

  it("dénominateur nul (personne n'est classé) : null", () => {
    expect(shareOfVoicePct([row(null, 800, [null, null])])).toBeNull();
  });

  it("aucun concurrent suivi ou aucun relevé : null (indicateur masqué)", () => {
    expect(shareOfVoicePct([row(1, 800, [])])).toBeNull();
    expect(shareOfVoicePct([])).toBeNull();
  });

  it("volumes inconnus : médiane des volumes connus ; aucun volume connu : poids 1", () => {
    // poids : 100, 300, médiane (200) pour le mot-clé sans volume
    const rows = [row(1, 100, [null]), row(1, 300, [null]), row(null, null, [1])];
    const site = (100 + 300) * ctrAt(1);
    const rival = 200 * ctrAt(1);
    expect(shareOfVoicePct(rows)).toBe(Math.round((site / (site + rival)) * 1000) / 10);
    // aucun volume : un mot-clé chacun, poids 1
    expect(shareOfVoicePct([row(1, null, [null]), row(null, null, [1])])).toBe(50);
  });

  it("concurrent sans ligne pour la semaine (null partout) : compte 0 clic", () => {
    expect(shareOfVoicePct([row(2, 100, [null]), row(10, 100, [null])])).toBe(100);
  });

  it("une décimale", () => {
    // 0,30 ÷ (0,30 + 0,10) = 75 % ; 0,07 ÷ (0,07 + 0,30) = 18,918...
    expect(shareOfVoicePct([row(1, 1, [3])])).toBe(75);
    expect(shareOfVoicePct([row(4, 1, [1])])).toBe(18.9);
  });
});
