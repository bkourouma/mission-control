/**
 * Logique pure de l'arbre de groupes de mots-clés : recherche, comptages, dépliage, lignes visibles,
 * actions du clavier et mise en forme des totaux. Aucune dépendance à React.
 */
import { DASH, formatCount } from "@/components/seo/ui/format";
import type { KeywordCluster } from "@/lib/seo/keywords-research/types";

/** Identifiant de la ligne « Tous les mots-clés » (jamais un identifiant de groupe). */
export const ALL_KEYWORDS_ID = "__all__";

/** Groupe retrouvé par son identifiant, à n'importe quel niveau ; null s'il n'existe pas. */
export function findCluster(clusters: readonly KeywordCluster[], id: string): KeywordCluster | null {
  for (const cluster of clusters) {
    if (cluster.id === id) return cluster;
    const inChild = findCluster(cluster.children, id);
    if (inChild) return inChild;
  }
  return null;
}

/** Mots-clés du groupe ET de tous ses descendants (sans doublon). */
export function clusterKeywordSet(cluster: KeywordCluster): Set<string> {
  const set = new Set<string>();
  const visit = (node: KeywordCluster) => {
    for (const k of node.keywords) set.add(k.keyword);
    node.children.forEach(visit);
  };
  visit(cluster);
  return set;
}

/** Nombre de mots-clés distincts du groupe et de ses descendants. */
export function countClusterKeywords(cluster: KeywordCluster): number {
  return clusterKeywordSet(cluster).size;
}

/** Tous les groupes à plat, parents avant enfants (ordre de lecture de l'arbre). */
export function flattenClusters(clusters: readonly KeywordCluster[]): KeywordCluster[] {
  const out: KeywordCluster[] = [];
  const visit = (node: KeywordCluster) => {
    out.push(node);
    node.children.forEach(visit);
  };
  clusters.forEach(visit);
  return out;
}

/** Groupes dépliés au départ : ceux du premier niveau qui ont des enfants (leurs sous-thèmes sont visibles). */
export function defaultExpandedIds(clusters: readonly KeywordCluster[]): Set<string> {
  return new Set(clusters.filter((c) => c.children.length > 0).map((c) => c.id));
}

/** Nouvel ensemble avec l'identifiant ajouté s'il manquait, retiré sinon (l'original n'est pas modifié). */
export function toggleExpanded(set: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Volume total d'un groupe : 12400 → « 12 400 ». */
export function formatClusterVolume(total: number | null | undefined): string {
  return formatCount(total);
}

/** Difficulté moyenne : 38,4 → « KD moyen 38 » ; inconnue → « — ». */
export function formatAverageDifficulty(average: number | null | undefined): string {
  if (typeof average !== "number" || !Number.isFinite(average)) return DASH;
  return `KD moyen ${formatCount(Math.min(100, Math.max(0, Math.round(average))))}`;
}

/** Ligne visible de l'arbre (la ligne « Tous les mots-clés » comprise). */
export interface TreeRow {
  id: string;
  /** 1 pour la ligne « Tous » et les thèmes ; +1 par niveau d'imbrication. */
  level: number;
  parentId: string | null;
  hasChildren: boolean;
  expanded: boolean;
  /** Absent pour la ligne « Tous les mots-clés ». */
  cluster: KeywordCluster | null;
}

/** Lignes à afficher : « Tous » en tête, puis les groupes dont tous les parents sont dépliés. */
export function visibleRows(clusters: readonly KeywordCluster[], expanded: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [{ id: ALL_KEYWORDS_ID, level: 1, parentId: null, hasChildren: false, expanded: false, cluster: null }];
  const visit = (node: KeywordCluster, level: number, parentId: string | null) => {
    const hasChildren = node.children.length > 0;
    const isOpen = hasChildren && expanded.has(node.id);
    rows.push({ id: node.id, level, parentId, hasChildren, expanded: isOpen, cluster: node });
    if (isOpen) node.children.forEach((child) => visit(child, level + 1, node.id));
  };
  clusters.forEach((c) => visit(c, 1, null));
  return rows;
}

export type TreeKeyAction =
  | { type: "focus"; id: string }
  | { type: "expand"; id: string }
  | { type: "collapse"; id: string }
  | { type: "select"; id: string };

/** Action déclenchée par une touche sur la ligne `currentId` ; null si la touche n'a pas de rôle. */
export function treeKeyAction(rows: readonly TreeRow[], currentId: string, key: string): TreeKeyAction | null {
  const index = rows.findIndex((r) => r.id === currentId);
  if (index === -1) return null;
  const row = rows[index];
  switch (key) {
    case "ArrowDown":
      return index < rows.length - 1 ? { type: "focus", id: rows[index + 1].id } : null;
    case "ArrowUp":
      return index > 0 ? { type: "focus", id: rows[index - 1].id } : null;
    case "Home":
      return { type: "focus", id: rows[0].id };
    case "End":
      return { type: "focus", id: rows[rows.length - 1].id };
    case "ArrowRight":
      if (!row.hasChildren) return null;
      return row.expanded ? { type: "focus", id: rows[index + 1].id } : { type: "expand", id: row.id };
    case "ArrowLeft":
      if (row.hasChildren && row.expanded) return { type: "collapse", id: row.id };
      return row.parentId ? { type: "focus", id: row.parentId } : null;
    case "Enter":
    case " ":
      return { type: "select", id: row.id };
    default:
      return null;
  }
}

/**
 * Groupe à signaler à l'écran quand on active une ligne : « Tous » désélectionne, et activer le groupe déjà
 * sélectionné le désélectionne aussi. Un identifiant inconnu désélectionne.
 */
export function selectionTarget(clusters: readonly KeywordCluster[], selectedId: string | null, activatedId: string): KeywordCluster | null {
  if (activatedId === ALL_KEYWORDS_ID || activatedId === selectedId) return null;
  return findCluster(clusters, activatedId);
}

/** Signature des identifiants : change quand la liste de groupes est remplacée par une autre. */
export function clustersSignature(clusters: readonly KeywordCluster[]): string {
  return flattenClusters(clusters)
    .map((c) => c.id)
    .join("|");
}
