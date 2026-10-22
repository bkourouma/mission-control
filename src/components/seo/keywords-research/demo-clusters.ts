/**
 * Regroupement local des idées de mots-clés en trois niveaux (thème, sous-thème, groupe fin).
 *
 * Calcul pur et déterministe : la même liste d'idées donne toujours le même arbre, avec les mêmes identifiants.
 * Il sert aux données de démonstration et, en attendant le calcul définitif du moteur, à l'accès réel.
 *
 * Méthode :
 * 1. chaque mot-clé est découpé en mots significatifs (sans accents, sans mots vides français, pluriels simples ramenés
 *    au singulier) ;
 * 2. le thème est le mot significatif le plus fréquent de l'ensemble des idées ; le sous-thème est le plus fréquent
 *    parmi les mots restants dans ce thème ; le groupe fin est le plus fréquent parmi ceux qui restent dans ce sous-thème ;
 * 3. un mot-clé est rattaché au groupe le plus fin possible, et une seule fois.
 */
import type { ClusterKeyword, KeywordCluster, KeywordIdea } from "@/lib/seo/keywords-research/types";

/** Mots vides français ignorés pour trouver les thèmes. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  "a", "au", "aux", "avec", "ce", "ces", "cet", "cette", "dans", "de", "des", "du", "elle", "en", "et", "il", "ils",
  "je", "la", "le", "les", "leur", "leurs", "lui", "ma", "mes", "mon", "ne", "nos", "notre", "nous", "on", "ou", "par",
  "pas", "pour", "qu", "que", "qui", "sa", "se", "ses", "son", "sur", "ta", "te", "tes", "ton", "tu", "un", "une",
  "vos", "votre", "vous", "y", "d", "l", "s", "c", "j", "m", "n", "t", "est", "sont", "ete", "etre", "fait", "faire",
  "comment", "pourquoi", "quand", "quel", "quelle", "quels", "quelles", "combien", "ou", "quoi", "si", "plus", "moins",
  "sans", "sous", "entre", "chez", "vers", "tres", "bien", "tout", "tous", "toute", "toutes", "peut", "faut",
]);

/** Minuscules sans accents. */
function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Ramène un pluriel simple au singulier (« audits » → « audit », « tarifs » → « tarif », « travaux » inchangé). */
function stem(word: string): string {
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

interface Token {
  /** Forme normalisée, sert de clé. */
  stem: string;
  /** Forme d'origine (avec accents) du mot tel qu'il apparaît dans le mot-clé. */
  display: string;
}

/** Mots significatifs d'un mot-clé, dans l'ordre, sans doublon. */
function significantTokens(keyword: string): Token[] {
  const seen = new Set<string>();
  const tokens: Token[] = [];
  for (const raw of keyword.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!raw) continue;
    const folded = fold(raw);
    if (STOP_WORDS.has(folded) || folded.length < 2) continue;
    const key = stem(folded);
    if (seen.has(key)) continue;
    seen.add(key);
    tokens.push({ stem: key, display: raw });
  }
  return tokens;
}

/** Texte compatible avec un identifiant : minuscules, sans accents, tirets. */
function slug(text: string): string {
  return fold(text).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "autres";
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function volumeOrder(a: ClusterKeyword, b: ClusterKeyword): number {
  const va = a.volume ?? -1;
  const vb = b.volume ?? -1;
  return vb - va || compareText(a.keyword, b.keyword);
}

/** Mot-clé analysé, avec ses mots significatifs. */
interface Entry {
  keyword: ClusterKeyword;
  tokens: Token[];
}

/** Libellé d'affichage d'un mot : la forme d'origine la plus fréquente (puis la première dans l'ordre alphabétique). */
function displayLabels(entries: readonly Entry[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const entry of entries) {
    for (const token of entry.tokens) {
      const forms = counts.get(token.stem) ?? new Map<string, number>();
      forms.set(token.display, (forms.get(token.display) ?? 0) + 1);
      counts.set(token.stem, forms);
    }
  }
  const labels = new Map<string, string>();
  for (const [key, forms] of counts) {
    const best = [...forms].sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]))[0];
    labels.set(key, best?.[0] ?? key);
  }
  return labels;
}

/** Nombre d'idées contenant chaque mot. */
function frequencies(entries: readonly Entry[]): Map<string, number> {
  const freq = new Map<string, number>();
  for (const entry of entries) for (const token of entry.tokens) freq.set(token.stem, (freq.get(token.stem) ?? 0) + 1);
  return freq;
}

/** Seuil à partir duquel un mot présent dans presque toutes les idées (le mot de départ) ne distingue plus rien. */
const COMMON_WORD_SHARE = 0.8;
/** En dessous de ce nombre d'idées, aucun mot n'est jugé commun. */
const COMMON_WORD_MIN_IDEAS = 10;

/**
 * Retire des mots significatifs ceux qui figurent dans au moins 80 % des idées (le mot de départ de la recherche),
 * sauf quand il ne reste que celui-là : ils ne séparent aucun groupe. Renvoie les fréquences des mots conservés.
 */
function dropCommonWords(entries: Entry[]): Map<string, number> {
  const freq = frequencies(entries);
  if (entries.length >= COMMON_WORD_MIN_IDEAS) {
    const common = new Set([...freq].filter(([, n]) => n / entries.length >= COMMON_WORD_SHARE).map(([key]) => key));
    if (common.size > 0) {
      for (const entry of entries) {
        const kept = entry.tokens.filter((t) => !common.has(t.stem));
        if (kept.length > 0) entry.tokens = kept;
      }
      return frequencies(entries);
    }
  }
  return freq;
}

/** Mot le plus fréquent parmi les candidats ; à égalité, le premier dans l'ordre alphabétique. */
function pickMostFrequent(tokens: readonly Token[], freq: ReadonlyMap<string, number>): Token | null {
  let best: Token | null = null;
  for (const token of tokens) {
    if (!best) {
      best = token;
      continue;
    }
    const fb = freq.get(best.stem) ?? 0;
    const ft = freq.get(token.stem) ?? 0;
    if (ft > fb || (ft === fb && compareText(token.stem, best.stem) < 0)) best = token;
  }
  return best;
}

/** Entrées regroupées par un mot choisi, les entrées sans mot restant étant rendues à part. */
function splitByWord(entries: readonly Entry[], freq: ReadonlyMap<string, number>): { groups: Map<string, Entry[]>; loose: Entry[] } {
  const groups = new Map<string, Entry[]>();
  const loose: Entry[] = [];
  for (const entry of entries) {
    const pick = pickMostFrequent(entry.tokens, freq);
    if (!pick) {
      loose.push(entry);
      continue;
    }
    const rest = { keyword: entry.keyword, tokens: entry.tokens.filter((t) => t.stem !== pick.stem) };
    const list = groups.get(pick.stem) ?? [];
    list.push(rest);
    groups.set(pick.stem, list);
  }
  return { groups, loose };
}

function buildCluster(
  level: 1 | 2 | 3,
  path: string,
  label: string,
  own: readonly ClusterKeyword[],
  children: KeywordCluster[],
): KeywordCluster {
  const keywords = [...own].sort(volumeOrder);
  const sorted = [...children].sort((a, b) => b.totalVolume - a.totalVolume || compareText(a.label, b.label));
  let total = 0;
  let diffSum = 0;
  let diffCount = 0;
  const visit = (k: ClusterKeyword) => {
    if (typeof k.volume === "number") total += k.volume;
    if (typeof k.difficulty === "number") {
      diffSum += k.difficulty;
      diffCount += 1;
    }
  };
  keywords.forEach(visit);
  // Les enfants ont déjà calculé leurs totaux : on les cumule sans reparcourir leurs mots-clés.
  let childTotal = 0;
  let childDiffSum = 0;
  let childDiffCount = 0;
  for (const child of sorted) {
    childTotal += child.totalVolume;
    const count = countKnownDifficulties(child);
    childDiffCount += count.count;
    childDiffSum += count.sum;
  }
  const count = diffCount + childDiffCount;
  return {
    id: `l${level}:${path}`,
    level,
    label,
    keywords,
    totalVolume: total + childTotal,
    averageDifficulty: count > 0 ? Math.round((diffSum + childDiffSum) / count) : null,
    children: sorted,
  };
}

function countKnownDifficulties(cluster: KeywordCluster): { sum: number; count: number } {
  let sum = 0;
  let count = 0;
  const walk = (c: KeywordCluster) => {
    for (const k of c.keywords) {
      if (typeof k.difficulty === "number") {
        sum += k.difficulty;
        count += 1;
      }
    }
    c.children.forEach(walk);
  };
  walk(cluster);
  return { sum, count };
}

/**
 * Regroupe les idées en arbre à trois niveaux. Un mot-clé répété n'apparaît qu'une fois ; un mot-clé sans mot
 * significatif (par exemple « comment ») va dans le thème « Autres ». Le moteur fournira le calcul définitif.
 */
export function groupIdeasLocal(ideas: KeywordIdea[]): KeywordCluster[] {
  const seenKeywords = new Set<string>();
  const entries: Entry[] = [];
  for (const idea of ideas) {
    const key = idea.keyword.trim().toLowerCase();
    if (!key || seenKeywords.has(key)) continue;
    seenKeywords.add(key);
    entries.push({
      keyword: { keyword: idea.keyword, volume: idea.volume, difficulty: idea.difficulty },
      tokens: significantTokens(idea.keyword),
    });
  }
  if (entries.length === 0) return [];

  const labels = displayLabels(entries);
  const labelOf = (key: string) => labels.get(key) ?? key;
  const freq = dropCommonWords(entries);

  const themes = splitByWord(entries, freq);
  const clusters: KeywordCluster[] = [];

  for (const [themeKey, themeEntries] of themes.groups) {
    const themePath = slug(labelOf(themeKey));
    const themeOwn: ClusterKeyword[] = [];
    const subFreq = frequencies(themeEntries);
    const subs = splitByWord(themeEntries, subFreq);
    themeOwn.push(...subs.loose.map((e) => e.keyword));
    const subClusters: KeywordCluster[] = [];

    for (const [subKey, subEntries] of subs.groups) {
      const subPath = `${themePath}/${slug(labelOf(subKey))}`;
      const fineFreq = frequencies(subEntries);
      const fines = splitByWord(subEntries, fineFreq);
      const subOwn = fines.loose.map((e) => e.keyword);
      const fineClusters: KeywordCluster[] = [];
      for (const [fineKey, fineEntries] of fines.groups) {
        const finePath = `${subPath}/${slug(labelOf(fineKey))}`;
        fineClusters.push(buildCluster(3, finePath, labelOf(fineKey), fineEntries.map((e) => e.keyword), []));
      }
      subClusters.push(buildCluster(2, subPath, labelOf(subKey), subOwn, fineClusters));
    }
    clusters.push(buildCluster(1, themePath, labelOf(themeKey), themeOwn, subClusters));
  }

  if (themes.loose.length > 0) {
    clusters.push(buildCluster(1, "~autres", "Autres", themes.loose.map((e) => e.keyword), []));
  }
  return clusters.sort((a, b) => b.totalVolume - a.totalVolume || compareText(a.label, b.label));
}
