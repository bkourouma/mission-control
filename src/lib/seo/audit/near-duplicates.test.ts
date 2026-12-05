import { describe, expect, it } from "vitest";
import { findNearDuplicates, type NearDuplicateItem } from "./near-duplicates";
import { hammingDistance } from "./simhash";

const base = "0123456789abcdef";
/** Empreinte obtenue en inversant les bits de `base` aux positions données (0 = bit de poids faible du dernier octet…). */
function flip(hash: string, bits: number[]): string {
  const bytes = hash.match(/../g)!.map((b) => parseInt(b, 16));
  for (const bit of bits) bytes[bytes.length - 1 - Math.floor(bit / 8)] ^= 1 << bit % 8;
  return bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
}
const item = (id: number, simhash: string, over: Partial<NearDuplicateItem> = {}): NearDuplicateItem => ({ id, url: `https://exemple.com/p${id}`, simhash, contentHash: `h${id}`, ...over });

describe("findNearDuplicates", () => {
  it("trouve une jumelle à distance 3 (bits dans trois blocs différents) et pas à distance 4", () => {
    const three = flip(base, [0, 20, 40]);
    expect(hammingDistance(base, three)).toBe(3);
    const r = findNearDuplicates([item(1, base), item(2, three)]);
    expect(r.get(1)).toEqual({ twinUrl: "https://exemple.com/p2", distance: 3, similarPages: 1 });
    expect(r.get(2)).toEqual({ twinUrl: "https://exemple.com/p1", distance: 3, similarPages: 1 });
    const four = flip(base, [0, 20, 40, 60]);
    expect(findNearDuplicates([item(1, base), item(2, four)]).size).toBe(0);
  });

  it("garantit la détection quand les bits différents tiennent dans un seul bloc ou dans trois blocs sur quatre", () => {
    for (const bits of [[0, 1, 2], [0, 1, 17], [3, 18, 35], [47, 48, 63]]) {
      const other = flip(base, bits);
      expect(findNearDuplicates([item(1, base), item(2, other)]).get(1)?.distance, bits.join()).toBe(bits.length);
    }
  });

  it("écarte les doublons exacts (même contentHash) mais garde l'empreinte identique à contentHash différent (distance 0)", () => {
    expect(findNearDuplicates([item(1, base, { contentHash: "x" }), item(2, base, { contentHash: "x" })]).size).toBe(0);
    const r = findNearDuplicates([item(1, base, { contentHash: "x" }), item(2, base, { contentHash: "y" })]);
    expect(r.get(1)).toMatchObject({ distance: 0, twinUrl: "https://exemple.com/p2" });
  });

  it("contentHash nul : jamais exclu comme doublon exact, sauf la page elle-même", () => {
    const r = findNearDuplicates([item(1, base, { contentHash: null }), item(2, flip(base, [5]), { contentHash: null })]);
    expect(r.get(1)).toMatchObject({ distance: 1 });
    expect(findNearDuplicates([item(1, base, { contentHash: null })]).size).toBe(0);
  });

  it("choisit la jumelle la plus proche, puis l'adresse croissante, et compte les pages proches", () => {
    const items = [
      item(1, base, { url: "https://exemple.com/z" }),
      item(2, flip(base, [1, 2]), { url: "https://exemple.com/m" }), // distance 2
      item(3, flip(base, [10]), { url: "https://exemple.com/b" }), // distance 1
      item(4, flip(base, [11]), { url: "https://exemple.com/a" }), // distance 1, adresse plus petite
    ];
    const r = findNearDuplicates(items);
    expect(r.get(1)).toEqual({ twinUrl: "https://exemple.com/a", distance: 1, similarPages: 3 });
  });

  it("n'inclut pas les pages éloignées dans similarPages et ignore les empreintes invalides", () => {
    const items = [item(1, base), item(2, flip(base, [0])), item(3, flip(base, [8, 24, 40, 56])), item(4, "pas-une-empreinte")];
    const r = findNearDuplicates(items);
    expect(r.get(1)?.similarPages).toBe(1);
    expect(r.has(3)).toBe(false);
    expect(r.has(4)).toBe(false);
  });

  it("ramène une distance maximale supérieure à 3 à 3, et respecte une distance plus petite", () => {
    const d2 = flip(base, [0, 20]);
    expect(findNearDuplicates([item(1, base), item(2, d2)], 1).size).toBe(0);
    expect(findNearDuplicates([item(1, base), item(2, d2)], 2).size).toBe(2);
    expect(findNearDuplicates([item(1, base), item(2, flip(base, [0, 20, 40, 60]))], 10).size).toBe(0);
  });

  it("liste vide ou page seule : aucun résultat", () => {
    expect(findNearDuplicates([]).size).toBe(0);
    expect(findNearDuplicates([item(1, base)]).size).toBe(0);
  });

  it("performance : 5 000 empreintes (dont des grappes proches) en moins de 2 secondes, résultat identique à une comparaison exhaustive sur un échantillon", () => {
    let seed = 12345;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    const rndHash = () => (rnd().toString(16).padStart(8, "0") + rnd().toString(16).padStart(8, "0"));
    const items: NearDuplicateItem[] = [];
    for (let i = 0; i < 4500; i++) items.push(item(i, rndHash()));
    for (let i = 0; i < 500; i++) items.push(item(4500 + i, flip(items[i].simhash, [rnd() % 64, rnd() % 64])));
    const t0 = performance.now();
    const r = findNearDuplicates(items);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(2000);
    // Chaque page copiée (distance <= 2 de son original) est trouvée.
    for (let i = 0; i < 500; i++) expect(r.get(4500 + i), `copie ${i}`).toBeDefined();
    // Vérification exhaustive sur 100 pages.
    for (let i = 0; i < 100; i++) {
      const me = items[i];
      const close = items.filter((o) => o.id !== me.id && (hammingDistance(me.simhash, o.simhash) ?? 99) <= 3);
      expect(r.get(me.id)?.similarPages ?? 0, `page ${i}`).toBe(close.length);
    }
  });

  it("seau borné : des milliers d'empreintes qui partagent un bloc ne font pas exploser le calcul", () => {
    const items: NearDuplicateItem[] = [];
    for (let i = 0; i < 3000; i++) items.push(item(i, "abcd" + (0x10000000 + i * 977).toString(16).padStart(12, "0")));
    const t0 = performance.now();
    findNearDuplicates(items);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
