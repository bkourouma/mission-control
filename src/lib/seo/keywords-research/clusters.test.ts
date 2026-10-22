import { describe, expect, it } from "vitest";
import { buildKeywordClusters, collectClusterKeywords } from "./clusters";
import type { ClusterKeyword, KeywordCluster } from "./types";

function kw(keyword: string, volume: number | null = null, difficulty: number | null = null): ClusterKeyword {
  return { keyword, volume, difficulty };
}

const ASSURANCE: ClusterKeyword[] = [
  kw("assurance auto", 5000, 60),
  kw("assurance auto jeune", 1200, 50),
  kw("jeune assurance auto", 300, 40),
  kw("assurance auto pas cher", 900, 70),
  kw("assurances auto", 100, 55),
  kw("l'assurance habitation", 2000, 45),
  kw("assurance habitation locataire", 700, 35),
  kw("assurance habitation prix", 400, null),
  kw("assurance", 8000, 80),
  kw("chaussures de running", 3000, 30),
  kw("chaussure running femme", 1500, 25),
  kw("chaussures de running homme", 1100, 28),
  kw("recette de cuisine", 2500, 20),
  kw("recettes de cuisine facile", 600, 15),
  kw("pour", 10, null),
  kw("zèbre", 5, 10),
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

function shape(clusters: KeywordCluster[]): unknown {
  return clusters.map((c) => ({
    id: c.id,
    label: c.label,
    level: c.level,
    kw: c.keywords.map((k) => k.keyword),
    total: c.totalVolume,
    diff: c.averageDifficulty,
    children: shape(c.children),
  }));
}

describe("buildKeywordClusters", () => {
  it("renvoie un tableau vide pour une liste vide", () => {
    expect(buildKeywordClusters([])).toEqual([]);
  });

  it("ignore les mots-clés vides", () => {
    expect(buildKeywordClusters([kw("   ", 10)])).toEqual([]);
  });

  it("regroupe les thèmes par racine, avec libellés accentués et volume décroissant", () => {
    const tree = buildKeywordClusters(ASSURANCE);
    const labels = tree.map((t) => t.label);
    expect(labels).toContain("Assurance");
    expect(labels).toContain("Chaussures");
    expect(labels).toContain("Cuisine");
    expect(labels[labels.length - 1]).toBe("Autres");
    const theme = tree.find((t) => t.label === "Assurance");
    expect(theme?.level).toBe(1);
    // Pluriels et formes avec l'apostrophe sont rattachés au thème.
    expect(collectClusterKeywords(theme as KeywordCluster).map((k) => k.keyword)).toEqual(
      expect.arrayContaining(["assurances auto", "l'assurance habitation", "assurance"]),
    );
    // Tri par volume total décroissant (hors « Autres »).
    const real = tree.filter((t) => t.label !== "Autres");
    for (let i = 1; i < real.length; i++) expect(real[i - 1].totalVolume).toBeGreaterThanOrEqual(real[i].totalVolume);
  });

  it("range les mots vides seuls et les groupes trop petits dans « Autres »", () => {
    const tree = buildKeywordClusters(ASSURANCE);
    const others = tree.find((t) => t.label === "Autres");
    expect(others).toBeDefined();
    expect(others?.children).toEqual([]);
    expect(others?.keywords.map((k) => k.keyword)).toEqual(expect.arrayContaining(["pour", "zèbre"]));
  });

  it("crée des sous-thèmes et des groupes fins ; les variantes d'un même mot-clé se retrouvent ensemble", () => {
    const theme = buildKeywordClusters(ASSURANCE).find((t) => t.label === "Assurance") as KeywordCluster;
    const auto = theme.children.find((c) => c.label === "Auto");
    expect(auto?.level).toBe(2);
    const jeune = auto?.children.find((c) => c.label === "Jeune");
    expect(jeune?.level).toBe(3);
    expect(jeune?.keywords.map((k) => k.keyword)).toEqual(["assurance auto jeune", "jeune assurance auto"]);
    // Le mot-clé qui est exactement le thème reste rattaché au thème.
    expect(theme.keywords.map((k) => k.keyword)).toContain("assurance");
  });

  it("ne dépasse jamais 3 niveaux", () => {
    const many: ClusterKeyword[] = [];
    for (const a of ["alpha", "beta"]) for (const b of ["gamma", "delta"]) for (const c of ["epsilon", "zeta"]) for (const d of ["eta", "theta"]) {
      many.push(kw(`${a} ${b} ${c} ${d}`, 10));
      many.push(kw(`${d} ${c} ${b} ${a} extra`, 5));
    }
    const tree = buildKeywordClusters(many);
    walk(tree, (c) => {
      expect(c.level).toBeLessThanOrEqual(3);
      if (c.level === 3) expect(c.children).toEqual([]);
    });
    const levels = new Set<number>();
    walk(tree, (c) => levels.add(c.level));
    expect(levels.has(3)).toBe(true);
  });

  it("retrouve chaque mot-clé exactement une fois dans l'arbre", () => {
    const tree = buildKeywordClusters(ASSURANCE);
    const found = allKeywords(tree);
    expect(new Set(found).size).toBe(found.length);
    expect([...found].sort()).toEqual([...new Set(ASSURANCE.map((k) => k.keyword))].sort());
  });

  it("fusionne les doublons (même forme normalisée) en gardant le plus fort volume", () => {
    const tree = buildKeywordClusters([
      kw("Assurance Auto", 100, 10),
      kw("  assurance   auto ", 900, 30),
      kw("assurance auto", null, null),
      kw("assurance voyage", 50, 20),
    ]);
    const found = allKeywords(tree);
    expect(found.filter((k) => k === "assurance auto")).toHaveLength(1);
    const theme = tree[0];
    expect(theme.totalVolume).toBe(950);
    const all = collectClusterKeywords(theme);
    expect(all.find((k) => k.keyword === "assurance auto")).toEqual(kw("assurance auto", 900, 30));
  });

  it("calcule totaux de volume et difficultés moyennes sur le sous-arbre, inconnus ignorés", () => {
    const tree = buildKeywordClusters(ASSURANCE);
    const theme = tree.find((t) => t.label === "Assurance") as KeywordCluster;
    const members = collectClusterKeywords(theme);
    const volumes = members.map((k) => k.volume ?? 0).reduce((a, b) => a + b, 0);
    expect(theme.totalVolume).toBe(volumes);
    const known = members.filter((k) => k.difficulty !== null).map((k) => k.difficulty as number);
    expect(theme.averageDifficulty).toBeCloseTo(known.reduce((a, b) => a + b, 0) / known.length, 10);
    walk(tree, (c) => {
      const sub = collectClusterKeywords(c);
      expect(c.totalVolume).toBe(sub.reduce((s, k) => s + (k.volume ?? 0), 0));
      const diffs = sub.filter((k) => k.difficulty !== null).map((k) => k.difficulty as number);
      if (diffs.length === 0) expect(c.averageDifficulty).toBeNull();
      else expect(c.averageDifficulty).toBeCloseTo(diffs.reduce((a, b) => a + b, 0) / diffs.length, 10);
    });
  });

  it("donne une difficulté nulle quand aucune n'est connue et gère les volumes nuls ou inconnus", () => {
    const tree = buildKeywordClusters([kw("pizza maison", 0), kw("pizza napolitaine", null), kw("pizza four", 0)]);
    expect(tree).toHaveLength(1);
    expect(tree[0].totalVolume).toBe(0);
    expect(tree[0].averageDifficulty).toBeNull();
    // Volume nul avant volume inconnu.
    expect(tree[0].keywords.map((k) => k.keyword)).toEqual(["pizza four", "pizza maison", "pizza napolitaine"]);
  });

  it("trie les mots-clés par volume décroissant (inconnu en dernier) puis par ordre alphabétique", () => {
    const tree = buildKeywordClusters([kw("pizza b", 10), kw("pizza a", 10), kw("pizza c", 20), kw("pizza d", null)]);
    const all = collectClusterKeywords(tree[0]).map((k) => k.keyword);
    expect(all).toEqual(["pizza c", "pizza a", "pizza b", "pizza d"]);
  });

  it("gère les mots-clés d'un seul mot", () => {
    const tree = buildKeywordClusters([kw("pizza", 100), kw("pizzas", 50), kw("sushi", 70), kw("voiture", 10), kw("voitures", 5)]);
    expect(tree.map((t) => t.label)).toEqual(["Pizza", "Voiture", "Autres"]);
    expect(tree[2].keywords.map((k) => k.keyword)).toEqual(["sushi"]);
  });

  it("est indépendant de l'ordre d'entrée (même arbre, mêmes identifiants)", () => {
    const base = shape(buildKeywordClusters(ASSURANCE));
    const reversed = shape(buildKeywordClusters([...ASSURANCE].reverse()));
    expect(reversed).toEqual(base);
    // Mélange déterministe.
    const shuffled = [...ASSURANCE].sort((a, b) => ((a.keyword.length * 7 + a.keyword.charCodeAt(1)) % 11) - ((b.keyword.length * 7 + b.keyword.charCodeAt(1)) % 11));
    expect(shape(buildKeywordClusters(shuffled))).toEqual(base);
  });

  it("donne des identifiants stables, uniques, et qui changent avec le contenu", () => {
    const a = buildKeywordClusters(ASSURANCE);
    const b = buildKeywordClusters(ASSURANCE);
    expect(a.map((c) => c.id)).toEqual(b.map((c) => c.id));
    const ids: string[] = [];
    walk(a, (c) => ids.push(c.id));
    expect(new Set(ids).size).toBe(ids.length);
    const changed = buildKeywordClusters([...ASSURANCE, kw("assurance moto", 10)]);
    const theme = (tree: KeywordCluster[]) => tree.find((t) => t.label === "Assurance") as KeywordCluster;
    expect(theme(changed).id).not.toBe(theme(a).id);
    const run = (tree: KeywordCluster[]) => tree.find((t) => t.label === "Chaussures") as KeywordCluster;
    expect(run(changed).id).toBe(run(a).id);
  });

  it("respecte maxThemes : les thèmes en trop (les moins volumineux) vont dans « Autres »", () => {
    const tree = buildKeywordClusters(ASSURANCE, { maxThemes: 1 });
    expect(tree.map((t) => t.label)).toEqual(["Assurance", "Autres"]);
    expect([...allKeywords(tree)].sort()).toEqual([...new Set(ASSURANCE.map((k) => k.keyword))].sort());
  });

  it("respecte minGroupSize", () => {
    const keywords = [kw("pizza maison", 10), kw("sushi maison", 20), kw("tarte aux pommes", 5)];
    const tree = buildKeywordClusters(keywords, { minGroupSize: 3 });
    expect(tree.map((t) => t.label)).toEqual(["Autres"]);
    const tree2 = buildKeywordClusters(keywords, { minGroupSize: 2 });
    expect(tree2[0].label).toBe("Maison");
  });

  it("choisit la forme de surface la plus fréquente avec ses accents", () => {
    const tree = buildKeywordClusters([
      kw("énergie solaire", 10),
      kw("énergie renouvelable", 20),
      kw("energie verte", 5),
      kw("énergies fossiles", 1),
    ]);
    expect(tree[0].label).toBe("Énergie");
  });

  it("traite les apostrophes et les traits d'union", () => {
    const tree = buildKeywordClusters([kw("porte-monnaie cuir", 10), kw("porte monnaie homme", 20), kw("l'assurance vie", 5), kw("assurance-vie", 5)]);
    const labels = tree.map((t) => t.label);
    expect(labels).toContain("Monnaie");
    expect(labels).toContain("Assurance");
  });
});

describe("collectClusterKeywords", () => {
  it("renvoie tous les mots-clés du sous-arbre sans doublon", () => {
    const theme = buildKeywordClusters(ASSURANCE).find((t) => t.label === "Assurance") as KeywordCluster;
    const all = collectClusterKeywords(theme);
    expect(new Set(all.map((k) => k.keyword)).size).toBe(all.length);
    expect(all.length).toBe(9);
  });

  it("dédoublonne même si un arbre manuel répète un mot-clé", () => {
    const leaf: KeywordCluster = { id: "a", level: 2, label: "A", keywords: [kw("x", 1)], totalVolume: 1, averageDifficulty: null, children: [] };
    const root: KeywordCluster = { id: "b", level: 1, label: "B", keywords: [kw("x", 1), kw("y", 2)], totalVolume: 3, averageDifficulty: null, children: [leaf] };
    expect(collectClusterKeywords(root).map((k) => k.keyword)).toEqual(["y", "x"]);
  });
});
