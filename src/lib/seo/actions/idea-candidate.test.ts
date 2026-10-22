import { describe, expect, it } from "vitest";
import { capCandidates, candidateKey, cleanRationale, cleanTitle, comparePriority } from "@/lib/seo/actions/idea-candidate";
import { parseIdeaRationale } from "@/lib/seo/actions/types";

describe("idea-candidate", () => {
  it("candidateKey : même règle et même objet donnent la même clé, quelle que soit la casse", () => {
    const a = candidateKey("s1", { rule: "Low-CTR", subject: "https://Exemple.com/A" });
    expect(a).toBe(candidateKey("s1", { rule: "low-ctr", subject: "https://exemple.com/a" }));
    expect(a).not.toBe(candidateKey("s2", { rule: "low-ctr", subject: "https://exemple.com/a" }));
  });

  it("comparePriority : haute avant moyenne avant basse", () => {
    expect(comparePriority("high", "low")).toBeLessThan(0);
    expect(comparePriority("low", "medium")).toBeGreaterThan(0);
    expect(comparePriority("medium", "medium")).toBe(0);
  });

  it("cleanRationale : produit une justification que le contrat relit à l'identique", () => {
    const r = cleanRationale({ pages: 12, ctr: 0.123456, note: "x".repeat(900), ok: true, absent: undefined, nan: Number.NaN, ["k".repeat(80)]: 1 });
    expect(r.ctr).toBe(0.12);
    expect((r.note as string).length).toBe(500);
    expect(r.absent).toBeNull();
    expect(r.nan).toBeNull();
    expect(Object.keys(r).every((k) => k.length <= 60)).toBe(true);
    expect(parseIdeaRationale(JSON.stringify(r))).toEqual(r);
  });

  it("cleanTitle : replie les espaces et borne à 200 caractères", () => {
    expect(cleanTitle("  Réduire   le poids \n des images ")).toBe("Réduire le poids des images");
    const long = cleanTitle("a".repeat(300));
    expect(long.length).toBe(200);
    expect(long.endsWith("…")).toBe(true);
  });

  it("capCandidates : garde les plus prioritaires, stable, sans modifier l'entrée", () => {
    const input = [
      { id: 1, priority: "low" as const },
      { id: 2, priority: "high" as const },
      { id: 3, priority: "medium" as const },
      { id: 4, priority: "high" as const },
    ];
    const out = capCandidates(input, 3);
    expect(out.map((c) => c.id)).toEqual([2, 4, 3]);
    expect(input.map((c) => c.id)).toEqual([1, 2, 3, 4]);
    expect(capCandidates(input, 0)).toEqual([]);
  });
});
