import { describe, expect, it } from "vitest";
import { fingerprint } from "./cost";
import { STRATEGY_SIMILARITY_THRESHOLD, groupBySerpSimilarity, normalizeUrlForCompare, type StrategyGroupInput } from "./strategy-group";

/** Adresses factices d'un même « site » : u("a", 1, 2, 3) → trois adresses distinctes. */
const u = (site: string, ...pages: number[]) => pages.map((p) => `https://${site}.example.com/page-${p}`);

const input = (keyword: string, volume: number | null, difficulty: number | null, urls: string[]): StrategyGroupInput => ({ keyword, volume, difficulty, urls });

const realistic = (): StrategyGroupInput[] => [
  input("assurance auto", 12000, 60, [...u("s", 1, 2, 3, 4, 5), ...u("t", 1, 2)]),
  input("assurance voiture", 5400, 55, [...u("s", 1, 2, 3, 4), ...u("t", 9)]),
  input("devis assurance auto", 3200, 40, [...u("s", 2, 3, 5), ...u("t", 7, 8)]),
  input("chaussures running", 9000, 45, u("r", 1, 2, 3, 4, 5, 6)),
  input("chaussures de course", 2000, 38, u("r", 1, 2, 3, 9)),
  input("mot sans relevé", 100, 10, []),
];

describe("groupBySerpSimilarity : jeu réaliste", () => {
  const result = groupBySerpSimilarity(realistic());

  it("forme deux sujets, avec pilier et sous-pages", () => {
    expect(result.similarity).toBe(STRATEGY_SIMILARITY_THRESHOLD);
    expect(result.topics.map((t) => t.label)).toEqual(["assurance auto", "chaussures running"]);
    const [auto, running] = result.topics;
    expect(auto.pillar.keyword).toBe("assurance auto");
    expect(auto.subpages.map((k) => k.keyword)).toEqual(["assurance voiture", "devis assurance auto"]);
    expect(auto.keywords.map((k) => k.keyword)).toEqual(["assurance auto", "assurance voiture", "devis assurance auto"]);
    expect(running.subpages.map((k) => k.keyword)).toEqual(["chaussures de course"]);
  });

  it("liste les adresses du pilier présentes chez au moins une sous-page, sans doublon", () => {
    const [auto, running] = result.topics;
    expect(auto.pillar.sharedUrls).toEqual(u("s", 1, 2, 3, 4, 5));
    expect(running.pillar.sharedUrls).toEqual(u("r", 1, 2, 3));
  });

  it("l'identifiant du sujet est l'empreinte du mot-clé pilier", () => {
    expect(result.topics[0].id).toBe(fingerprint("assurance auto"));
  });

  it("range le mot-clé sans adresse dans unassigned", () => {
    expect(result.unassigned).toEqual([{ keyword: "mot sans relevé", volume: 100, difficulty: 10 }]);
  });
});

describe("seuil", () => {
  it("2 adresses communes : sujets séparés ; 3 : réunis", () => {
    const base = u("s", 1, 2, 3, 4);
    const two = groupBySerpSimilarity([input("a", 10, 1, base), input("b", 5, 1, [...u("s", 1, 2), ...u("z", 1, 2)])]);
    expect(two.topics).toHaveLength(2);
    const three = groupBySerpSimilarity([input("a", 10, 1, base), input("b", 5, 1, [...u("s", 1, 2, 3), ...u("z", 1)])]);
    expect(three.topics).toHaveLength(1);
    expect(three.topics[0].subpages.map((k) => k.keyword)).toEqual(["b"]);
  });

  it("le seuil est réglable", () => {
    const rows = [input("a", 10, 1, u("s", 1, 2)), input("b", 5, 1, u("s", 1, 2))];
    expect(groupBySerpSimilarity(rows).topics).toHaveLength(2);
    expect(groupBySerpSimilarity(rows, { threshold: 2 })).toMatchObject({ similarity: 2, topics: [{ subpages: [{ keyword: "b" }] }] });
  });
});

describe("absence de chaînage", () => {
  it("A~B, B~C mais A≁C : C ne rejoint pas le sujet de A", () => {
    const a = input("a", 30, 1, u("s", 1, 2, 3, 4, 5, 6));
    const b = input("b", 20, 1, [...u("s", 4, 5, 6), ...u("t", 1, 2, 3)]);
    const c = input("c", 10, 1, [...u("t", 1, 2, 3), ...u("v", 1)]);
    const result = groupBySerpSimilarity([a, b, c]);
    expect(result.topics.map((t) => t.pillar.keyword)).toEqual(["a", "c"]);
    expect(result.topics[0].subpages.map((k) => k.keyword)).toEqual(["b"]);
    expect(result.topics[1].subpages).toEqual([]);
  });

  it("rejoint le sujet dont le pilier ressemble le plus", () => {
    const p1 = input("p1", 100, 1, u("s", 1, 2, 3, 4, 5));
    const p2 = input("p2", 90, 1, u("t", 1, 2, 3, 4, 5));
    const k = input("k", 10, 1, [...u("s", 1, 2, 3), ...u("t", 1, 2, 3, 4)]);
    const result = groupBySerpSimilarity([p1, p2, k]);
    expect(result.topics.find((t) => t.label === "p2")?.subpages.map((x) => x.keyword)).toEqual(["k"]);
  });
});

describe("normalisation des adresses", () => {
  it("ignore protocole, www, barre finale, fragment, suivi et casse du domaine", () => {
    const ref = normalizeUrlForCompare("https://exemple.com/assurance");
    for (const variant of [
      "http://exemple.com/assurance",
      "https://www.exemple.com/assurance/",
      "HTTPS://WWW.EXEMPLE.COM/assurance#tarifs",
      "https://exemple.com/assurance?utm_source=x&utm_medium=y&gclid=1&fbclid=2",
      "exemple.com/assurance",
    ]) {
      expect(normalizeUrlForCompare(variant)).toBe(ref);
    }
  });

  it("même domaine, chemins différents : adresses différentes ; paramètres utiles conservés", () => {
    expect(normalizeUrlForCompare("https://exemple.com/a")).not.toBe(normalizeUrlForCompare("https://exemple.com/b"));
    expect(normalizeUrlForCompare("https://exemple.com/a?page=2")).not.toBe(normalizeUrlForCompare("https://exemple.com/a"));
    expect(normalizeUrlForCompare("")).toBe("");
    expect(normalizeUrlForCompare("   ")).toBe("");
  });

  it("des variantes d'une même adresse comptent pour une seule adresse commune", () => {
    const a = input("a", 10, 1, ["https://x.com/1", "https://x.com/2", "https://x.com/3"]);
    const b = input("b", 5, 1, ["http://www.x.com/1/", "https://x.com/1#a", "https://x.com/2?utm_source=z"]);
    expect(groupBySerpSimilarity([a, b]).topics).toHaveLength(2);
  });
});

describe("déterminisme", () => {
  it("le résultat ne dépend pas de l'ordre d'entrée", () => {
    const rows = realistic();
    const expected = groupBySerpSimilarity(rows);
    expect(groupBySerpSimilarity([...rows].reverse())).toEqual(expected);
    expect(groupBySerpSimilarity([rows[3], rows[1], rows[5], rows[0], rows[4], rows[2]])).toEqual(expected);
    expect(groupBySerpSimilarity(rows)).toEqual(expected);
  });

  it("départage à volume égal par difficulté puis ordre alphabétique", () => {
    const urls = u("s", 1, 2, 3);
    const r = groupBySerpSimilarity([input("b", 10, 20, urls), input("a", 10, 20, urls), input("c", 10, 5, urls)]);
    expect(r.topics[0].pillar.keyword).toBe("c");
    expect(r.topics[0].subpages.map((k) => k.keyword)).toEqual(["a", "b"]);
  });
});

describe("cas limites", () => {
  it("liste vide : rien", () => {
    expect(groupBySerpSimilarity([])).toEqual({ topics: [], unassigned: [], similarity: 3 });
  });

  it("un mot-clé seul avec adresses : un sujet sans sous-page", () => {
    const r = groupBySerpSimilarity([input("seul", 50, 10, u("s", 1))]);
    expect(r.topics).toHaveLength(1);
    expect(r.topics[0].subpages).toEqual([]);
    expect(r.topics[0].pillar.sharedUrls).toEqual([]);
    expect(r.topics[0].keywords).toHaveLength(1);
  });

  it("fusionne les doublons en gardant le plus fort volume (casse et espaces ignorés)", () => {
    const r = groupBySerpSimilarity([input("Assurance  Auto", 100, 30, u("s", 1, 2, 3)), input("assurance auto", 900, 40, u("s", 1, 2, 3))]);
    expect(r.topics).toHaveLength(1);
    expect(r.topics[0].keywords).toEqual([{ keyword: "assurance auto", volume: 900, difficulty: 40 }]);
  });

  it("volumes inconnus et nuls : inconnu en dernier, 0 reste un volume", () => {
    const urls = u("s", 1, 2, 3);
    const r = groupBySerpSimilarity([input("inconnu", null, null, urls), input("zero", 0, 5, urls), input("dix", 10, 5, urls)]);
    expect(r.topics[0].pillar.keyword).toBe("dix");
    expect(r.topics[0].subpages.map((k) => k.keyword)).toEqual(["zero", "inconnu"]);
    expect(r.topics[0].subpages[1].volume).toBeNull();
  });

  it("les adresses vides ou invalides ne comptent pas : mot-clé non rattaché", () => {
    const r = groupBySerpSimilarity([input("vide", 5, 1, ["", "  "])]);
    expect(r.topics).toEqual([]);
    expect(r.unassigned).toHaveLength(1);
  });
});
