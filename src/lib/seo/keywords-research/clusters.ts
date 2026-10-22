/**
 * Regroupement automatique des idées de mots-clés en groupes sur 3 niveaux (thème, sous-thème, groupe fin).
 * Calcul local, en français, déterministe : aucun hasard, aucune dépendance à l'ordre d'entrée.
 * Module pur (aucun import serveur) : utilisable côté navigateur comme côté serveur.
 *
 * Algorithme :
 *  1. Chaque mot-clé est normalisé (`normalizeKeyword`) ; les doublons sont fusionnés en gardant le plus fort volume
 *     (volume inconnu en dernier, puis difficulté connue et la plus basse).
 *  2. Chaque mot-clé est réduit à ses racines de mots de contenu (`contentStems` : mots vides retirés, pluriels et
 *     féminins ramenés à une racine commune). Un index inversé racine → mots-clés évite toute comparaison de paires.
 *  3. Niveau 1 : la racine la plus « partagée » (présente dans le plus de mots-clés, départage par volume cumulé
 *     puis ordre alphabétique de la racine) devient le thème ; chaque mot-clé va dans le thème de sa racine la plus
 *     partagée. Un thème de moins de `minGroupSize` mots-clés, les mots-clés sans mot de contenu et les thèmes au-delà
 *     de `maxThemes` (les moins volumineux) vont dans « Autres ».
 *  4. Niveau 2 puis 3 : même principe à l'intérieur du groupe parent, après retrait de la racine du parent (et de
 *     celles des ancêtres). Les variantes d'un même mot-clé (« assurance auto jeune » / « jeune assurance auto »)
 *     ont le même ensemble de racines : elles tombent dans le même groupe. Un mot-clé qui ne rejoint aucun
 *     sous-groupe d'au moins `minGroupSize` mots-clés reste rattaché directement au groupe parent (`keywords`).
 *  5. Libellé : forme de surface la plus fréquente de la racine (puis la plus forte en volume, puis alphabétique),
 *     avec les accents d'origine. « Autres » est toujours placé en dernier ; les autres groupes sont triés par
 *     volume total décroissant puis libellé, les mots-clés par volume décroissant (inconnu en dernier) puis alphabétique.
 *  6. Identifiant : empreinte du niveau et de la liste triée des mots-clés du sous-arbre (même contenu = même id).
 */
import { isFrenchStopword, stemFrench, tokenizeKeyword } from "./french-stem";
import { fingerprint } from "./cost";
import { normalizeKeyword, type ClusterKeyword, type ClusterLevel, type KeywordCluster } from "./types";

export interface ClusterOptions {
  /** Nombre maximal de thèmes (hors « Autres »). Défaut : 40. */
  maxThemes?: number;
  /** Taille minimale d'un groupe (thème ou sous-groupe). Défaut : 2. */
  minGroupSize?: number;
  /** Libellé du groupe de repli. Défaut : « Autres ». */
  otherLabel?: string;
}

export const DEFAULT_MAX_THEMES = 40;
export const DEFAULT_MIN_GROUP_SIZE = 2;
export const DEFAULT_OTHER_LABEL = "Autres";

interface Item {
  kw: ClusterKeyword;
  /** Volume connu (0 si inconnu), pour les cumuls. */
  volume: number;
  stems: string[];
  /** Forme de surface (accents d'origine) de chaque racine. */
  surfaces: Map<string, string>;
}

interface ResolvedOptions {
  maxThemes: number;
  minGroupSize: number;
  otherLabel: string;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Volume décroissant (inconnu en dernier), puis ordre alphabétique. */
function compareKeywords(a: ClusterKeyword, b: ClusterKeyword): number {
  if (a.volume !== b.volume) {
    if (a.volume === null) return 1;
    if (b.volume === null) return -1;
    return b.volume - a.volume;
  }
  return compareText(a.keyword, b.keyword);
}

/** Plus fort volume, puis difficulté connue et la plus basse : choix indépendant de l'ordre d'entrée. */
function betterDuplicate(a: ClusterKeyword, b: ClusterKeyword): ClusterKeyword {
  if (a.volume !== b.volume) {
    if (a.volume === null) return b;
    if (b.volume === null) return a;
    return a.volume > b.volume ? a : b;
  }
  if (a.difficulty !== b.difficulty) {
    if (a.difficulty === null) return b;
    if (b.difficulty === null) return a;
    return a.difficulty < b.difficulty ? a : b;
  }
  return a;
}

function prepareItems(keywords: readonly ClusterKeyword[]): Item[] {
  const byKeyword = new Map<string, ClusterKeyword>();
  for (const raw of keywords) {
    const keyword = normalizeKeyword(raw.keyword);
    if (!keyword) continue;
    const candidate: ClusterKeyword = { keyword, volume: raw.volume, difficulty: raw.difficulty };
    const existing = byKeyword.get(keyword);
    byKeyword.set(keyword, existing ? betterDuplicate(existing, candidate) : candidate);
  }
  const items: Item[] = [];
  for (const kw of byKeyword.values()) {
    const surfaces = new Map<string, string>();
    const stems: string[] = [];
    for (const token of tokenizeKeyword(kw.keyword)) {
      if (isFrenchStopword(token)) continue;
      const stem = stemFrench(token);
      if (stem && !surfaces.has(stem)) {
        surfaces.set(stem, token);
        stems.push(stem);
      }
    }
    items.push({ kw, volume: kw.volume ?? 0, stems, surfaces });
  }
  return items;
}

interface StemStat {
  count: number;
  volume: number;
}

/** Répartit les mots-clés par racine la plus partagée (racines déjà utilisées par les ancêtres exclues). */
function partition(items: Item[], used: ReadonlySet<string>): { groups: Map<string, Item[]>; loose: Item[] } {
  const stats = new Map<string, StemStat>();
  for (const item of items) {
    for (const stem of item.stems) {
      if (used.has(stem)) continue;
      const stat = stats.get(stem);
      if (stat) {
        stat.count += 1;
        stat.volume += item.volume;
      } else {
        stats.set(stem, { count: 1, volume: item.volume });
      }
    }
  }
  const groups = new Map<string, Item[]>();
  const loose: Item[] = [];
  for (const item of items) {
    let best: string | null = null;
    let bestStat: StemStat | null = null;
    for (const stem of item.stems) {
      const stat = stats.get(stem);
      if (!stat || used.has(stem)) continue;
      if (
        !bestStat ||
        stat.count > bestStat.count ||
        (stat.count === bestStat.count &&
          (stat.volume > bestStat.volume || (stat.volume === bestStat.volume && best !== null && stem < best)))
      ) {
        best = stem;
        bestStat = stat;
      }
    }
    if (best === null) {
      loose.push(item);
      continue;
    }
    const list = groups.get(best);
    if (list) list.push(item);
    else groups.set(best, [item]);
  }
  return { groups, loose };
}

/** Forme de surface la plus fréquente de la racine dans le groupe (puis volume, puis ordre alphabétique). */
function labelFor(stem: string, items: readonly Item[]): string {
  const forms = new Map<string, { count: number; volume: number }>();
  for (const item of items) {
    const surface = item.surfaces.get(stem);
    if (!surface) continue;
    const entry = forms.get(surface);
    if (entry) {
      entry.count += 1;
      entry.volume += item.volume;
    } else {
      forms.set(surface, { count: 1, volume: item.volume });
    }
  }
  let label = stem;
  let best: { count: number; volume: number } | null = null;
  for (const [surface, entry] of forms) {
    if (
      !best ||
      entry.count > best.count ||
      (entry.count === best.count && (entry.volume > best.volume || (entry.volume === best.volume && surface < label)))
    ) {
      label = surface;
      best = entry;
    }
  }
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function makeCluster(
  level: ClusterLevel,
  label: string,
  all: readonly Item[],
  direct: readonly Item[],
  children: KeywordCluster[],
): KeywordCluster {
  let totalVolume = 0;
  let difficultySum = 0;
  let difficultyCount = 0;
  const names: string[] = [];
  for (const item of all) {
    names.push(item.kw.keyword);
    totalVolume += item.volume;
    if (item.kw.difficulty !== null) {
      difficultySum += item.kw.difficulty;
      difficultyCount += 1;
    }
  }
  names.sort(compareText);
  const content = `${level}\n${names.join("\n")}`;
  return {
    id: `kc${level}-${fingerprint(content)}${fingerprint(`#${content}`)}`,
    level,
    label,
    keywords: direct.map((item) => item.kw).sort(compareKeywords),
    totalVolume,
    averageDifficulty: difficultyCount > 0 ? difficultySum / difficultyCount : null,
    children: children.sort(compareClusters),
  };
}

/** Volume total décroissant, puis libellé, puis identifiant. */
function compareClusters(a: KeywordCluster, b: KeywordCluster): number {
  if (a.totalVolume !== b.totalVolume) return b.totalVolume - a.totalVolume;
  return compareText(a.label, b.label) || compareText(a.id, b.id);
}

/** Construit un groupe de niveau `level` pour la racine `stem`, avec ses sous-groupes éventuels. */
function buildGroup(
  stem: string,
  items: Item[],
  level: ClusterLevel,
  used: ReadonlySet<string>,
  options: ResolvedOptions,
): KeywordCluster {
  const nextUsed = new Set(used);
  nextUsed.add(stem);
  const children: KeywordCluster[] = [];
  let direct = items;
  if (level < 3) {
    const { groups, loose } = partition(items, nextUsed);
    const kept: Item[] = [...loose];
    for (const [childStem, childItems] of groups) {
      if (childItems.length >= options.minGroupSize) {
        children.push(buildGroup(childStem, childItems, (level + 1) as ClusterLevel, nextUsed, options));
      } else {
        kept.push(...childItems);
      }
    }
    direct = kept;
  }
  return makeCluster(level, labelFor(stem, items), items, direct, children);
}

/** Regroupe les mots-clés en arbre de groupes (3 niveaux au plus). Liste vide → tableau vide. */
export function buildKeywordClusters(keywords: readonly ClusterKeyword[], options: ClusterOptions = {}): KeywordCluster[] {
  const resolved: ResolvedOptions = {
    maxThemes: Math.max(1, Math.floor(options.maxThemes ?? DEFAULT_MAX_THEMES)),
    minGroupSize: Math.max(1, Math.floor(options.minGroupSize ?? DEFAULT_MIN_GROUP_SIZE)),
    otherLabel: options.otherLabel?.trim() || DEFAULT_OTHER_LABEL,
  };
  const items = prepareItems(keywords);
  if (items.length === 0) return [];

  const { groups, loose } = partition(items, new Set());
  const candidates: { stem: string; items: Item[]; volume: number }[] = [];
  const others: Item[] = [...loose];
  for (const [stem, list] of groups) {
    if (list.length >= resolved.minGroupSize) {
      candidates.push({ stem, items: list, volume: list.reduce((sum, item) => sum + item.volume, 0) });
    } else {
      others.push(...list);
    }
  }
  candidates.sort((a, b) => b.volume - a.volume || b.items.length - a.items.length || compareText(a.stem, b.stem));
  for (const rejected of candidates.splice(resolved.maxThemes)) others.push(...rejected.items);

  const themes = candidates
    .map((candidate) => buildGroup(candidate.stem, candidate.items, 1, new Set(), resolved))
    .sort(compareClusters);
  if (others.length > 0) themes.push(makeCluster(1, resolved.otherLabel, others, others, []));
  return themes;
}

/** Tous les mots-clés du sous-arbre (groupe et descendants), sans doublon, triés par volume puis alphabétique. */
export function collectClusterKeywords(cluster: KeywordCluster): ClusterKeyword[] {
  const seen = new Set<string>();
  const result: ClusterKeyword[] = [];
  const visit = (node: KeywordCluster): void => {
    for (const kw of node.keywords) {
      if (seen.has(kw.keyword)) continue;
      seen.add(kw.keyword);
      result.push(kw);
    }
    for (const child of node.children) visit(child);
  };
  visit(cluster);
  return result.sort(compareKeywords);
}
