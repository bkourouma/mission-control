import { describe, expect, it } from "vitest";
import { normalizeLinkRank, pageRank, pageRankAsync, pageRankWithStats } from "./linkrank";

const I = (a: number[]) => Int32Array.from(a);

/** Implémentation naïve de référence : matrice dense, mêmes règles (doublons et boucles ignorés, puits uniformes). */
function naive(n: number, edges: [number, number][], iterations = 20, d = 0.85): number[] {
  const adj = Array.from({ length: n }, () => new Set<number>());
  for (const [f, t] of edges) if (f !== t) adj[f].add(t);
  let r = Array<number>(n).fill(1 / n);
  for (let it = 0; it < iterations; it++) {
    const nx = Array<number>(n).fill((1 - d) / n);
    let sink = 0;
    for (let i = 0; i < n; i++) {
      if (adj[i].size === 0) sink += r[i];
      else for (const t of adj[i]) nx[t] += (d * r[i]) / adj[i].size;
    }
    r = nx.map((v) => v + (d * sink) / n);
  }
  return r;
}

const run = (n: number, edges: [number, number][], opts = {}) =>
  pageRank(n, I(edges.map((e) => e[0])), I(edges.map((e) => e[1])), { tolerance: 0, ...opts });

const sum = (a: ArrayLike<number>) => Array.from(a).reduce((x, y) => x + y, 0);

describe("pageRank", () => {
  it("suit la référence naïve sur un petit graphe de 5 pages", () => {
    const edges: [number, number][] = [[0, 1], [0, 2], [1, 2], [2, 0], [3, 2], [3, 4], [4, 0]];
    const got = run(5, edges);
    const ref = naive(5, edges);
    got.forEach((v, i) => expect(v).toBeCloseTo(ref[i], 6));
    expect(sum(got)).toBeCloseTo(1, 9);
    expect(got[2]).toBeGreaterThan(got[3]);
  });

  it("redistribue uniformément les puits (pages sans lien sortant)", () => {
    const edges: [number, number][] = [[0, 1], [0, 2], [2, 1]];
    const got = run(4, edges);
    const ref = naive(4, edges);
    got.forEach((v, i) => expect(v).toBeCloseTo(ref[i], 6));
    expect(sum(got)).toBeCloseTo(1, 9);
  });

  it("ignore les boucles sur soi", () => {
    const base: [number, number][] = [[0, 1], [1, 2], [2, 0], [2, 1]];
    const withLoops: [number, number][] = [...base, [0, 0], [1, 1], [2, 2]];
    const a = run(3, base);
    const b = run(3, withLoops);
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 12));
  });

  it("ignore les arêtes dupliquées", () => {
    const base: [number, number][] = [[0, 1], [0, 2], [1, 2], [2, 0]];
    const dup: [number, number][] = [...base, [0, 1], [0, 1], [1, 2], [2, 0]];
    const a = run(3, base);
    const b = run(3, dup);
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 12));
  });

  it("ignore les arêtes hors bornes", () => {
    const a = run(3, [[0, 1], [1, 2]]);
    const b = run(3, [[0, 1], [1, 2], [0, 7], [-1, 2], [5, 1]]);
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 12));
  });

  it("s'arrête avant 20 itérations sur un graphe symétrique (cycle)", () => {
    const { scores, iterations } = pageRankWithStats(3, I([0, 1, 2]), I([1, 2, 0]));
    expect(iterations).toBeLessThan(20);
    scores.forEach((v) => expect(v).toBeCloseTo(1 / 3, 9));
  });

  it("plafonne à 20 itérations par défaut sur un graphe qui ne converge pas assez vite", () => {
    const { iterations } = pageRankWithStats(5, I([0, 0, 1, 2, 3, 4]), I([1, 2, 2, 0, 2, 0]), { tolerance: 0 });
    expect(iterations).toBe(20);
  });

  it("gère zéro page, une page et un graphe sans arête", () => {
    expect(pageRank(0, I([]), I([])).length).toBe(0);
    expect(Array.from(pageRank(1, I([]), I([])))).toEqual([1]);
    const none = pageRank(4, I([]), I([]));
    none.forEach((v) => expect(v).toBeCloseTo(0.25, 12));
  });

  it("tient 10 000 nœuds et 1 000 000 d'arêtes en moins de 5 s, somme égale à 1", () => {
    const n = 10_000;
    const m = 1_000_000;
    let seed = 123456789;
    const rnd = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const from = new Int32Array(m);
    const to = new Int32Array(m);
    for (let i = 0; i < m; i++) {
      from[i] = Math.floor(rnd() * n);
      to[i] = Math.floor(Math.pow(rnd(), 2) * n); // cibles inégales : quelques pages très liées
    }
    const t0 = performance.now();
    const scores = pageRank(n, from, to);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(5000);
    expect(scores.length).toBe(n);
    expect(sum(scores)).toBeCloseTo(1, 6);
  });
});

describe("normalizeLinkRank", () => {
  it("place le minimum à 0 et le maximum à 100, arrondi à 2 décimales", () => {
    const out = normalizeLinkRank(Float64Array.from([0.001, 0.01, 0.1, 0.5]));
    expect(out[0]).toBe(0);
    expect(out[3]).toBe(100);
    expect(out[1]).toBeGreaterThan(0);
    expect(out[2]).toBeLessThan(100);
    out.forEach((v) => expect(Math.round(v * 100) / 100).toBe(v));
  });

  it("est logarithmique : un facteur constant donne des écarts égaux", () => {
    const out = normalizeLinkRank(Float64Array.from([0.001, 0.01, 0.1]));
    expect(out[1]).toBe(50);
  });

  it("donne 50 partout si tous les scores sont égaux", () => {
    expect(Array.from(normalizeLinkRank(Float64Array.from([0.25, 0.25, 0.25, 0.25])))).toEqual([50, 50, 50, 50]);
  });

  it("donne 50 à une page unique et un tableau vide en sortie vide", () => {
    expect(Array.from(normalizeLinkRank(Float64Array.from([1])))).toEqual([50]);
    expect(normalizeLinkRank(new Float64Array(0)).length).toBe(0);
  });
});

describe("pageRankAsync", () => {
  it("donne exactement le même résultat que la version synchrone", async () => {
    const n = 300;
    const from: number[] = [];
    const to: number[] = [];
    for (let i = 0; i < n; i++) for (let k = 0; k < 7; k++) {
      from.push(i);
      to.push((i * 13 + k * 29 + 1) % n);
    }
    const sync = pageRankWithStats(n, I(from), I(to));
    const asyncRes = await pageRankAsync(n, I(from), I(to));
    expect(asyncRes.iterations).toBe(sync.iterations);
    expect(Array.from(asyncRes.scores)).toEqual(Array.from(sync.scores));
  });

  it("rend réellement la main à la boucle d'événements pendant le calcul (plus de 100 000 arêtes)", async () => {
    const n = 2000;
    const from = new Int32Array(n * 120);
    const to = new Int32Array(n * 120);
    for (let i = 0; i < n; i++) for (let k = 0; k < 120; k++) {
      from[i * 120 + k] = i;
      to[i * 120 + k] = (i * 31 + k * 7 + 1) % n;
    }
    let ticks = 0;
    const timer = setInterval(() => ticks++, 1);
    try {
      await pageRankAsync(n, from, to, { iterations: 3, tolerance: 0 });
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(0);
  });

  it("n invalide : résultat vide", async () => {
    expect((await pageRankAsync(0, I([]), I([]))).scores).toHaveLength(0);
  });
});
