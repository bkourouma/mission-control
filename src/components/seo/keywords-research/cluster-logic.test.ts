import { describe, expect, it } from "vitest";
import type { KeywordCluster } from "@/lib/seo/keywords-research/types";
import {
  ALL_KEYWORDS_ID,
  clusterKeywordSet,
  clustersSignature,
  countClusterKeywords,
  defaultExpandedIds,
  findCluster,
  flattenClusters,
  formatAverageDifficulty,
  formatClusterVolume,
  selectionTarget,
  toggleExpanded,
  treeKeyAction,
  visibleRows,
} from "./cluster-logic";

const kw = (keyword: string, volume: number | null = 100, difficulty: number | null = 30) => ({ keyword, volume, difficulty });

const TREE: KeywordCluster[] = [
  {
    id: "t1",
    level: 1,
    label: "Audit",
    keywords: [kw("audit seo")],
    totalVolume: 12400,
    averageDifficulty: 38.4,
    children: [
      {
        id: "t1s1",
        level: 2,
        label: "Audit technique",
        keywords: [kw("audit technique")],
        totalVolume: 3000,
        averageDifficulty: 45,
        children: [{ id: "t1s1g1", level: 3, label: "Audit de vitesse", keywords: [kw("audit vitesse"), kw("audit seo")], totalVolume: 800, averageDifficulty: 20, children: [] }],
      },
      { id: "t1s2", level: 2, label: "Audit gratuit", keywords: [kw("audit gratuit")], totalVolume: 900, averageDifficulty: null, children: [] },
    ],
  },
  { id: "t2", level: 1, label: "Tarifs", keywords: [kw("tarif seo")], totalVolume: 500, averageDifficulty: 60, children: [] },
];

describe("findCluster", () => {
  it("trouve à chaque niveau", () => {
    expect(findCluster(TREE, "t1")?.label).toBe("Audit");
    expect(findCluster(TREE, "t1s1")?.label).toBe("Audit technique");
    expect(findCluster(TREE, "t1s1g1")?.label).toBe("Audit de vitesse");
  });
  it("inconnu ou liste vide : null", () => {
    expect(findCluster(TREE, "zzz")).toBeNull();
    expect(findCluster([], "t1")).toBeNull();
  });
});

describe("clusterKeywordSet et countClusterKeywords", () => {
  it("regroupe le groupe et ses descendants sans doublon", () => {
    const set = clusterKeywordSet(TREE[0]);
    expect([...set].sort()).toEqual(["audit gratuit", "audit seo", "audit technique", "audit vitesse"]);
    expect(countClusterKeywords(TREE[0])).toBe(4);
  });
  it("feuille et groupe sans mot-clé", () => {
    expect(countClusterKeywords(TREE[1])).toBe(1);
    expect(clusterKeywordSet({ ...TREE[1], keywords: [] }).size).toBe(0);
  });
});

describe("flattenClusters", () => {
  it("parents avant enfants", () => {
    expect(flattenClusters(TREE).map((c) => c.id)).toEqual(["t1", "t1s1", "t1s1g1", "t1s2", "t2"]);
    expect(flattenClusters([])).toEqual([]);
  });
});

describe("dépliage", () => {
  it("niveau 1 déplié seulement quand il a des enfants", () => {
    expect([...defaultExpandedIds(TREE)]).toEqual(["t1"]);
  });
  it("toggleExpanded ne modifie pas l'original", () => {
    const base = new Set(["a"]);
    const added = toggleExpanded(base, "b");
    expect([...added].sort()).toEqual(["a", "b"]);
    expect([...base]).toEqual(["a"]);
    expect([...toggleExpanded(added, "a")]).toEqual(["b"]);
  });
});

describe("mise en forme", () => {
  it("volume total", () => {
    expect(formatClusterVolume(12400).replace(/[\s  ]/g, " ")).toBe("12 400");
    expect(formatClusterVolume(null)).toBe("—");
  });
  it("difficulté moyenne", () => {
    expect(formatAverageDifficulty(38.4)).toBe("KD moyen 38");
    expect(formatAverageDifficulty(null)).toBe("—");
    expect(formatAverageDifficulty(Number.NaN)).toBe("—");
    expect(formatAverageDifficulty(0)).toBe("KD moyen 0");
  });
});

describe("visibleRows", () => {
  it("« Tous » en tête, enfants seulement si le parent est déplié", () => {
    const rows = visibleRows(TREE, defaultExpandedIds(TREE));
    expect(rows.map((r) => [r.id, r.level])).toEqual([
      [ALL_KEYWORDS_ID, 1],
      ["t1", 1],
      ["t1s1", 2],
      ["t1s2", 2],
      ["t2", 1],
    ]);
    expect(rows[2]).toMatchObject({ parentId: "t1", hasChildren: true, expanded: false });
  });
  it("trois niveaux quand tout est déplié, et un seul quand rien ne l'est", () => {
    expect(visibleRows(TREE, new Set(["t1", "t1s1"])).map((r) => r.level)).toEqual([1, 1, 2, 3, 2, 1]);
    expect(visibleRows(TREE, new Set()).map((r) => r.id)).toEqual([ALL_KEYWORDS_ID, "t1", "t2"]);
  });
});

describe("treeKeyAction", () => {
  const rows = visibleRows(TREE, defaultExpandedIds(TREE));
  it("flèches haut et bas, début et fin", () => {
    expect(treeKeyAction(rows, "t1", "ArrowDown")).toEqual({ type: "focus", id: "t1s1" });
    expect(treeKeyAction(rows, "t1", "ArrowUp")).toEqual({ type: "focus", id: ALL_KEYWORDS_ID });
    expect(treeKeyAction(rows, ALL_KEYWORDS_ID, "ArrowUp")).toBeNull();
    expect(treeKeyAction(rows, "t2", "ArrowDown")).toBeNull();
    expect(treeKeyAction(rows, "t1s1", "Home")).toEqual({ type: "focus", id: ALL_KEYWORDS_ID });
    expect(treeKeyAction(rows, "t1", "End")).toEqual({ type: "focus", id: "t2" });
  });
  it("flèche droite : déplie, puis descend au premier enfant", () => {
    expect(treeKeyAction(rows, "t1s1", "ArrowRight")).toEqual({ type: "expand", id: "t1s1" });
    expect(treeKeyAction(rows, "t1", "ArrowRight")).toEqual({ type: "focus", id: "t1s1" });
    expect(treeKeyAction(rows, "t2", "ArrowRight")).toBeNull();
  });
  it("flèche gauche : replie, puis remonte au parent", () => {
    expect(treeKeyAction(rows, "t1", "ArrowLeft")).toEqual({ type: "collapse", id: "t1" });
    expect(treeKeyAction(rows, "t1s2", "ArrowLeft")).toEqual({ type: "focus", id: "t1" });
    expect(treeKeyAction(rows, "t2", "ArrowLeft")).toBeNull();
  });
  it("Entrée et Espace sélectionnent ; autre touche et ligne inconnue : rien", () => {
    expect(treeKeyAction(rows, "t2", "Enter")).toEqual({ type: "select", id: "t2" });
    expect(treeKeyAction(rows, "t2", " ")).toEqual({ type: "select", id: "t2" });
    expect(treeKeyAction(rows, "t2", "a")).toBeNull();
    expect(treeKeyAction(rows, "nope", "Enter")).toBeNull();
  });
});

describe("selectionTarget", () => {
  it("sélectionne un groupe, désélectionne au second clic et via « Tous »", () => {
    expect(selectionTarget(TREE, null, "t1s1")?.id).toBe("t1s1");
    expect(selectionTarget(TREE, "t1s1", "t1s1")).toBeNull();
    expect(selectionTarget(TREE, "t1s1", ALL_KEYWORDS_ID)).toBeNull();
    expect(selectionTarget(TREE, null, "inconnu")).toBeNull();
  });
});

describe("clustersSignature", () => {
  it("change quand les groupes changent", () => {
    expect(clustersSignature(TREE)).toBe("t1|t1s1|t1s1g1|t1s2|t2");
    expect(clustersSignature([])).toBe("");
  });
});
