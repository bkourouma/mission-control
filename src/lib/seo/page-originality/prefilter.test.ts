import { describe, expect, it } from "vitest";
import { createPrefilter } from "./prefilter";
import type { TextEntry } from "./ports";

function gen(prefix: string, n: number): string {
  return Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");
}
function entry(id: string, text: string, kind: "PAGE" | "DOCUMENT" = "PAGE"): TextEntry {
  return { id, kind, label: id, url: null, documentId: null, text };
}

describe("createPrefilter", () => {
  it("choisit les sources qui partagent des suites, par nombre décroissant, et ignore la cible", () => {
    const base = gen("alpha", 60);
    const target = entry("p1", base);
    const big = entry("p2", `${gen("beta", 5)} ${base.split(" ").slice(0, 40).join(" ")}`);
    const small = entry("p3", `${gen("gamma", 5)} ${base.split(" ").slice(0, 12).join(" ")}`);
    const none = entry("p4", gen("delta", 60));
    const pf = createPrefilter([target, small, none, big]);
    expect(pf.pick(target).map((e) => e.id)).toEqual(["p2", "p3"]);
  });

  it("ignore les accents et la casse", () => {
    const a = entry("p1", "Écoute là, très étrange été chez nous aujourd'hui");
    const b = entry("p2", "ecoute LA tres etrange ete chez nous");
    expect(createPrefilter([a, b]).pick(a).map((e) => e.id)).toEqual(["p2"]);
  });

  it("coupe à 35 par défaut avec 50 candidates", () => {
    const base = gen("w", 30);
    const target = entry("t", base);
    const pool = [target, ...Array.from({ length: 50 }, (_, i) => entry(`c${i}`, base))];
    const pf = createPrefilter(pool);
    expect(pf.pick(target)).toHaveLength(35);
    expect(pf.pick(target, 5)).toHaveLength(5);
  });

  it("renvoie [] pour un texte de moins de 6 mots", () => {
    const target = entry("t", "un deux trois quatre cinq");
    const pf = createPrefilter([target, entry("c", "un deux trois quatre cinq six sept")]);
    expect(pf.pick(target)).toEqual([]);
  });

  it("renvoie [] si aucune suite n'est partagée", () => {
    const target = entry("t", gen("a", 40));
    expect(createPrefilter([target, entry("c", gen("b", 40))]).pick(target)).toEqual([]);
  });

  it("reste rapide sur 100 pages de 3000 mots et 200 textes", () => {
    const pool: TextEntry[] = [];
    for (let i = 0; i < 100; i++) pool.push(entry(`p${i}`, gen(`x${i}_`, 3000)));
    for (let i = 0; i < 200; i++) pool.push(entry(`d${i}`, gen(`y${i}_`, 800), "DOCUMENT"));
    const t0 = Date.now();
    const pf = createPrefilter(pool);
    for (let i = 0; i < 100; i++) pf.pick(pool[i]);
    expect(Date.now() - t0).toBeLessThan(8000);
  });
});
