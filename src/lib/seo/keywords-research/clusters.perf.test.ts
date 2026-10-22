import { describe, expect, it } from "vitest";
import { buildKeywordClusters } from "./clusters";
import type { ClusterKeyword } from "./types";

const SUJETS = [
  "assurance", "chaussures", "recette", "voiture", "ordinateur", "vélo", "cuisine", "voyage", "maison", "jardin",
  "téléphone", "restaurant", "formation", "logiciel", "crédit", "mutuelle", "canapé", "matelas", "peinture", "randonnée",
];
const QUALIFICATIFS = [
  "auto", "habitation", "running", "homme", "femme", "enfant", "pas cher", "gratuit", "meilleur", "comparatif",
  "avis", "prix", "en ligne", "pour débutant", "électrique", "d'occasion", "neuf", "rapide", "facile", "professionnel",
  "paris", "lyon", "marseille", "2025", "bio", "luxe", "petit", "grand", "léger", "solide",
];
const LIAISONS = ["", "de", "pour", "avec", "sans", "des", "la", "le"];

/** Générateur congruentiel : suite pseudo-aléatoire reproductible. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function generate(count: number): ClusterKeyword[] {
  const rand = lcg(42);
  const seen = new Set<string>();
  const result: ClusterKeyword[] = [];
  let guard = 0;
  while (result.length < count && guard++ < count * 20) {
    const words = [SUJETS[Math.floor(rand() * SUJETS.length)]];
    const extra = 1 + Math.floor(rand() * 3);
    for (let i = 0; i < extra; i++) {
      const liaison = LIAISONS[Math.floor(rand() * LIAISONS.length)];
      if (liaison) words.push(liaison);
      words.push(QUALIFICATIFS[Math.floor(rand() * QUALIFICATIFS.length)]);
    }
    if (rand() < 0.3) words.reverse();
    const keyword = words.join(" ");
    if (seen.has(keyword)) continue;
    seen.add(keyword);
    const volume = rand() < 0.1 ? null : Math.floor(rand() ** 3 * 50000);
    const difficulty = rand() < 0.2 ? null : Math.floor(rand() * 100);
    result.push({ keyword, volume, difficulty });
  }
  return result;
}

describe("buildKeywordClusters : performance", () => {
  it("regroupe 5 000 idées en moins d'une seconde (meilleur de 3 exécutions)", () => {
    const ideas = generate(5000);
    expect(ideas.length).toBe(5000);
    let best = Infinity;
    let last = [] as ReturnType<typeof buildKeywordClusters>;
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      last = buildKeywordClusters(ideas);
      best = Math.min(best, performance.now() - start);
    }
    expect(last.length).toBeGreaterThan(1);
    expect(best).toBeLessThan(1000);
  });
});
