import { describe, expect, it } from "vitest";
import type { KeywordCluster, KeywordIdea } from "@/lib/seo/keywords-research/types";
import { groupIdeasLocal } from "./demo-clusters";

function idea(keyword: string, volume: number | null = 100, difficulty: number | null = 40): KeywordIdea {
  return {
    keyword,
    volume,
    difficulty,
    difficultyLevel: null,
    intent: null,
    cpc: null,
    competition: null,
    wordCount: keyword.split(" ").length,
    serpFeatures: [],
  };
}

const IDEAS: KeywordIdea[] = [
  idea("audit seo", 1000, 50),
  idea("audit seo gratuit", 400, 30),
  idea("audit seo site web", 90, 35),
  idea("audit seo wordpress", 70, 45),
  idea("audits seo", 20, 55),
  idea("agence seo", 800, 60),
  idea("agence seo paris", 300, 58),
  idea("référencement naturel", 600, 70),
  idea("référencements naturels prix", 50, null),
  idea("comment faire un audit seo", 60, 25),
  idea("agence web paris", 200, 40),
  idea("agence web lyon", 100, 38),
  idea("création site vitrine", 150, 33),
  idea("création site wordpress", 120, 36),
  idea("hébergement web", 300, 45),
  idea("outil emailing", 80, 52),
];

function walk(clusters: KeywordCluster[], fn: (c: KeywordCluster) => void): void {
  for (const c of clusters) {
    fn(c);
    walk(c.children, fn);
  }
}

function allKeywords(clusters: KeywordCluster[]): string[] {
  const out: string[] = [];
  walk(clusters, (c) => out.push(...c.keywords.map((k) => k.keyword)));
  return out;
}

describe("groupIdeasLocal", () => {
  it("renvoie un arbre vide pour une entrée vide", () => {
    expect(groupIdeasLocal([])).toEqual([]);
  });

  it("est déterministe, y compris avec les identifiants", () => {
    const a = groupIdeasLocal(IDEAS);
    const b = groupIdeasLocal(structuredClone(IDEAS));
    expect(b).toEqual(a);
    expect(JSON.stringify(groupIdeasLocal([...IDEAS].reverse()))).toBe(JSON.stringify(a));
  });

  it("produit trois niveaux, thème le plus fréquent en tête", () => {
    const tree = groupIdeasLocal(IDEAS);
    const seo = tree.find((c) => c.label === "seo");
    expect(seo?.level).toBe(1);
    const audit = seo?.children.find((c) => c.label === "audit");
    expect(audit?.level).toBe(2);
    expect(audit?.children.length).toBeGreaterThan(0);
    expect(audit?.children.every((c) => c.level === 3 && c.children.length === 0)).toBe(true);
    expect(audit?.children.map((c) => c.label)).toContain("gratuit");
  });

  it("retire le mot de départ présent dans presque toutes les idées", () => {
    const ideas = ["audit seo", "audit seo gratuit", "outil seo", "outil seo gratuit", "agence seo", "agence seo paris", "prix seo", "formation seo", "logiciel seo", "avis seo"].map((k) => idea(k));
    const labels = groupIdeasLocal(ideas).map((c) => c.label);
    expect(labels).not.toContain("seo");
    expect(labels).toEqual(expect.arrayContaining(["audit", "outil", "agence"]));
  });

  it("place chaque mot-clé une seule fois, au niveau le plus fin possible", () => {
    const tree = groupIdeasLocal([...IDEAS, idea("audit seo")]);
    const keywords = allKeywords(tree);
    expect(keywords.length).toBe(IDEAS.length);
    expect(new Set(keywords).size).toBe(keywords.length);
    const fine = tree.flatMap((c) => c.children).flatMap((c) => c.children);
    expect(fine.flatMap((c) => c.keywords.map((k) => k.keyword))).toContain("audit seo gratuit");
    const audit = tree.find((c) => c.label === "seo")?.children.find((c) => c.label === "audit");
    expect(audit?.keywords.map((k) => k.keyword)).toEqual(expect.arrayContaining(["audit seo", "audits seo"]));
  });

  it("cumule les volumes du groupe et de ses enfants, volumes inconnus ignorés", () => {
    const ideas = [idea("audit seo", 100), idea("audit seo gratuit", 50), idea("audit seo prix", null)];
    const [theme] = groupIdeasLocal(ideas);
    expect(theme?.label).toBe("audit");
    expect(theme?.totalVolume).toBe(150);
    const sub = theme?.children[0];
    expect(sub?.totalVolume).toBe(150);
    expect(sub?.children.map((c) => c.totalVolume).sort((a, b) => a - b)).toEqual([0, 50]);
  });

  it("calcule la difficulté moyenne, nulle si aucune n'est connue", () => {
    const [known] = groupIdeasLocal([idea("audit seo", 10, 40), idea("audit seo gratuit", 10, 60), idea("audit seo prix", 10, null)]);
    expect(known?.averageDifficulty).toBe(50);
    const [unknown] = groupIdeasLocal([idea("audit seo", 10, null), idea("audit seo gratuit", 10, null)]);
    expect(unknown?.averageDifficulty).toBeNull();
  });

  it("ignore accents, pluriels simples et mots vides", () => {
    const tree = groupIdeasLocal(IDEAS);
    const ref = tree.find((c) => allKeywords([c]).includes("référencement naturel"));
    expect(ref).toBeDefined();
    expect(allKeywords([ref as KeywordCluster]).sort()).toEqual(["référencement naturel", "référencements naturels prix"]);
    const seo = tree.find((c) => c.label === "seo");
    expect(allKeywords([seo as KeywordCluster])).toContain("comment faire un audit seo");
    expect(allKeywords([seo as KeywordCluster])).toContain("audits seo");
  });

  it("range un mot-clé sans mot significatif dans « Autres »", () => {
    const tree = groupIdeasLocal([idea("audit seo"), idea("comment")]);
    const others = tree.find((c) => c.label === "Autres");
    expect(others?.keywords.map((k) => k.keyword)).toEqual(["comment"]);
  });

  it("garde des identifiants uniques et stables", () => {
    const ids: string[] = [];
    walk(groupIdeasLocal(IDEAS), (c) => ids.push(c.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("l1:seo");
    expect(ids).toContain("l2:seo/audit");
  });

  it("traite 5 000 idées en moins d'une seconde", () => {
    const words = ["audit", "agence", "outil", "prix", "gratuit", "paris", "lyon", "wordpress", "shopify", "formation", "logiciel", "avis"];
    const ideas: KeywordIdea[] = [];
    for (let i = 0; i < 5000; i++) {
      const a = words[i % words.length];
      const b = words[(i * 7 + 3) % words.length];
      const c = words[(i * 13 + 5) % words.length];
      ideas.push(idea(`${a} seo ${b} ${c} ${i}`, i % 900, i % 100));
    }
    const start = performance.now();
    const tree = groupIdeasLocal(ideas);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(allKeywords(tree).length).toBe(5000);
  });
});
