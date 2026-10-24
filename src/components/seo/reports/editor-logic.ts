/**
 * Logique pure de l'éditeur de rapport : création de blocs valides, déplacement, suppression, changement de source,
 * contrôle des fichiers image et validation par le schéma du contrat. Aucun accès au navigateur ni au réseau.
 */
import {
  BLOCK_TYPE_LABELS,
  IMAGE_MIMES,
  MAX_LOGO_BYTES,
  MAX_REPORT_BLOCKS,
  MAX_UPLOADED_IMAGES,
  SOURCE_DIMENSIONS,
  SOURCE_MEASURES,
  dataBlockTitle,
  isDataBlock,
  measureDef,
  reportBlocksSchema,
  type BarBlock,
  type BlockType,
  type DataBlock,
  type DonutBlock,
  type LineBlock,
  type MetricBlock,
  type ReportBlock,
  type ReportSource,
  type TableBlock,
} from "@/lib/seo/reports/types";

// ─── Identifiants ────────────────────────────────────────────

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Identifiant `b-xxxx` absent de `taken`. `rand` renvoie un nombre dans [0, 1[ (injectable pour les tests). */
export function newBlockId(taken: ReadonlySet<string>, rand: () => number = Math.random): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let id = "b-";
    for (let i = 0; i < 4; i++) id += ID_CHARS[Math.floor(rand() * ID_CHARS.length) % ID_CHARS.length];
    if (!taken.has(id)) return id;
  }
  // Repli (aléa épuisé) : suffixe croissant, toujours conforme à /^[A-Za-z0-9_-]{1,40}$/.
  let n = taken.size;
  while (taken.has(`b-${n}`)) n++;
  return `b-${n}`;
}

// ─── Valeurs par défaut valides ──────────────────────────────

const firstMeasure = (source: ReportSource) => SOURCE_MEASURES[source][0].id;
/** Première mesure de type « nombre » (les anneaux n'acceptent que celles-là). */
const firstCountMeasure = (source: ReportSource) => (SOURCE_MEASURES[source].find((m) => m.unit === "count") ?? SOURCE_MEASURES[source][0]).id;
/** Première dimension hors « date » (barres et anneaux). */
const firstCategory = (source: ReportSource) => (SOURCE_DIMENSIONS[source].find((d) => d.id !== "date") ?? SOURCE_DIMENSIONS[source][0]).id;

/** Un bloc neuf du type demandé, valide au regard du contrat (source Search Console, première mesure adaptée). */
export function defaultBlock(type: BlockType, id: string, source: ReportSource = "gsc"): ReportBlock {
  switch (type) {
    case "metric":
      return { type, id, source, period: "report", measure: firstMeasure(source), compare: true };
    case "table": {
      const measure = firstMeasure(source);
      return { type, id, source, period: "report", dimension: SOURCE_DIMENSIONS[source][0].id === "date" ? firstCategory(source) : SOURCE_DIMENSIONS[source][0].id, measures: [measure], sortBy: measure, sortDir: "desc", limit: 10 };
    }
    case "line":
      return { type, id, source, period: "report", measures: [firstMeasure(source)], compare: false };
    case "bar":
      return { type, id, source, period: "report", measure: firstMeasure(source), dimension: firstCategory(source), limit: 8 };
    case "donut":
      return { type, id, source, period: "report", measure: firstCountMeasure(source), dimension: firstCategory(source), limit: 6 };
    case "heading":
      return { type, id, text: "Nouveau titre", level: 2 };
    case "text":
      return { type, id, text: "Saisissez votre texte." };
    case "image":
      return { type, id, source: "branding_logo", alt: "Logo de la structure" };
  }
}

// ─── Limites ─────────────────────────────────────────────────

export const countUploadedImages = (blocks: readonly ReportBlock[]) => blocks.filter((b) => b.type === "image" && b.source === "upload").length;

/** Motif pour lequel l'ajout est refusé (message français), ou null. */
export function addBlockProblem(blocks: readonly ReportBlock[]): string | null {
  return blocks.length >= MAX_REPORT_BLOCKS ? `Limite atteinte : un rapport contient ${MAX_REPORT_BLOCKS} blocs au plus.` : null;
}

/** Motif pour lequel une nouvelle image ajoutée est refusée, ou null. `except` : bloc image déjà compté (changement d'origine). */
export function uploadImageProblem(blocks: readonly ReportBlock[], exceptId?: string): string | null {
  const used = blocks.filter((b) => b.type === "image" && b.source === "upload" && b.id !== exceptId).length;
  return used >= MAX_UPLOADED_IMAGES ? `Limite atteinte : ${MAX_UPLOADED_IMAGES} images ajoutées au plus par rapport.` : null;
}

// ─── Opérations sur la liste ─────────────────────────────────

export function addBlock(blocks: readonly ReportBlock[], type: BlockType, rand?: () => number): { blocks: ReportBlock[]; added?: ReportBlock; problem?: string } {
  const problem = addBlockProblem(blocks);
  if (problem) return { blocks: [...blocks], problem };
  const added = defaultBlock(type, newBlockId(new Set(blocks.map((b) => b.id)), rand));
  return { blocks: [...blocks, added], added };
}

/** Déplace le bloc d'un cran (-1 : vers le haut, +1 : vers le bas). Aux extrémités, la liste est rendue inchangée. */
export function moveBlock(blocks: readonly ReportBlock[], index: number, delta: -1 | 1): ReportBlock[] {
  const target = index + delta;
  if (index < 0 || index >= blocks.length || target < 0 || target >= blocks.length) return [...blocks];
  const next = [...blocks];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function removeBlock(blocks: readonly ReportBlock[], index: number): ReportBlock[] {
  return blocks.filter((_, i) => i !== index);
}

export function replaceBlock(blocks: readonly ReportBlock[], index: number, block: ReportBlock): ReportBlock[] {
  return blocks.map((b, i) => (i === index ? block : b));
}

/** Vrai si la liste diffère de l'état enregistré (comparaison structurelle). */
export function isDirty(current: readonly ReportBlock[], saved: readonly ReportBlock[]): boolean {
  return JSON.stringify(current) !== JSON.stringify(saved);
}

// ─── Changement de source ────────────────────────────────────

/**
 * Vrai si la source peut alimenter ce type de bloc : un anneau exige au moins une mesure de type « nombre » (la source Vitesse
 * n'en a aucune), une courbe exige un axe des dates (Originalité et Visibilité dans les IA n'en ont pas).
 */
export function sourceSupports(type: DataBlock["type"], source: ReportSource): boolean {
  if (type === "line") return SOURCE_DIMENSIONS[source].some((d) => d.id === "date");
  return type !== "donut" || SOURCE_MEASURES[source].some((m) => m.unit === "count");
}

/** Motif (court) pour lequel une source ne convient pas à ce type de bloc, vide si elle convient. */
export function sourceUnsupportedReason(type: DataBlock["type"], source: ReportSource): string {
  if (sourceSupports(type, source)) return "";
  return type === "line" ? "indisponible pour une courbe" : "indisponible pour un anneau";
}

/** Bloc de données reconfiguré pour une nouvelle source : mesures et dimension remplacées par des valeurs valides (inchangé si la source ne convient pas au type). */
export function changeSource(block: DataBlock, source: ReportSource): DataBlock {
  if (block.source === source || !sourceSupports(block.type, source)) return block;
  const base = { id: block.id, source, period: block.period, ...(block.title ? { title: block.title } : {}) };
  switch (block.type) {
    case "metric":
      return { ...base, type: "metric", measure: firstMeasure(source), compare: block.compare } satisfies MetricBlock;
    case "line":
      return { ...base, type: "line", measures: [firstMeasure(source)], compare: block.compare } satisfies LineBlock;
    case "table": {
      const fresh = defaultBlock("table", block.id, source) as TableBlock;
      return { ...fresh, ...base, sortDir: block.sortDir, limit: block.limit };
    }
    case "bar":
      return { ...base, type: "bar", measure: firstMeasure(source), dimension: firstCategory(source), limit: block.limit } satisfies BarBlock;
    case "donut":
      return { ...base, type: "donut", measure: firstCountMeasure(source), dimension: firstCategory(source), limit: block.limit } satisfies DonutBlock;
  }
}

/** Mesures proposées pour un bloc (anneau : nombres seulement). */
export function selectableMeasures(block: DataBlock) {
  const all = SOURCE_MEASURES[block.source];
  return block.type === "donut" ? all.filter((m) => m.unit === "count") : all;
}

/** Dimensions proposées pour un bloc (barres et anneaux : sans « date »). */
export function selectableDimensions(block: DataBlock) {
  const all = SOURCE_DIMENSIONS[block.source];
  return block.type === "bar" || block.type === "donut" ? all.filter((d) => d.id !== "date") : all;
}

/** Coche ou décoche une mesure d'un tableau ou d'une courbe (1 au minimum, `max` au plus) ; le tri suit si besoin. */
export function toggleMeasure(block: TableBlock | LineBlock, measure: string): TableBlock | LineBlock {
  const max = block.type === "table" ? 4 : 3;
  const has = block.measures.includes(measure);
  if (has && block.measures.length === 1) return block;
  if (!has && block.measures.length >= max) return block;
  const measures = has ? block.measures.filter((m) => m !== measure) : [...block.measures, measure];
  if (block.type === "line") return { ...block, measures };
  const sortBy = block.sortBy && measures.includes(block.sortBy) ? block.sortBy : measures[0];
  return { ...block, measures, sortBy };
}

/** Borne `value` à [min, max] ; un nombre illisible donne `fallback`. */
export function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export const LIMIT_RANGE: Record<"table" | "bar" | "donut", { min: number; max: number }> = {
  table: { min: 1, max: 50 },
  bar: { min: 1, max: 20 },
  donut: { min: 2, max: 8 },
};

// ─── Image ajoutée ───────────────────────────────────────────

/** Contrôle d'un fichier choisi AVANT toute lecture (type et taille). Message français, ou null. */
export function imageFileProblem(file: { size: number; type: string }): string | null {
  if (!(IMAGE_MIMES as readonly string[]).includes(file.type)) return "Format non pris en charge : choisissez une image PNG ou JPEG.";
  if (file.size > MAX_LOGO_BYTES) return "L'image dépasse 300 Ko : choisissez un fichier plus léger.";
  if (file.size === 0) return "Le fichier est vide.";
  return null;
}

/** Sépare une adresse `data:<type>;base64,<contenu>` ; null si le format n'est pas celui-là. */
export function splitDataUrl(url: string): { mime: string; data: string } | null {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(url);
  return m ? { mime: m[1], data: m[2] } : null;
}

// ─── Résumé d'un bloc ────────────────────────────────────────

const truncate = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/** Résumé d'une ligne : titre de données, texte tronqué, ou description de l'image. */
export function blockSummary(block: ReportBlock): string {
  if (isDataBlock(block)) return dataBlockTitle(block);
  if (block.type === "image") return block.source === "branding_logo" ? "Logo de la structure" : "Image ajoutée";
  return truncate(block.text, 80) || "(vide)";
}

/** Étiquette lisible d'un bloc pour les lecteurs d'écran : « 3, Nombre : Clics ». */
export function blockLabel(block: ReportBlock, index: number): string {
  return `${index + 1}, ${BLOCK_TYPE_LABELS[block.type]} : ${blockSummary(block)}`;
}

// ─── Validation ──────────────────────────────────────────────

export interface BlocksValidation {
  ok: boolean;
  /** Messages par position de bloc. */
  byIndex: Record<number, string[]>;
  /** Messages qui concernent la liste entière (doublons, limites). */
  general: string[];
}

const GENERIC = "Valeur invalide.";
/** Les messages du contrat sont en français ; un message technique par défaut (anglais) est remplacé. */
function frenchMessage(message: string): string {
  return /^(Invalid|Too |Expected|Required|String|Number|Array)/.test(message) ? GENERIC : message;
}

/** Valide la liste avec `reportBlocksSchema` ; les erreurs sont rattachées à l'index du bloc (chemin zod → index). */
export function validateBlocks(blocks: readonly ReportBlock[]): BlocksValidation {
  const parsed = reportBlocksSchema.safeParse(blocks);
  if (parsed.success) return { ok: true, byIndex: {}, general: [] };
  const byIndex: Record<number, string[]> = {};
  const general: string[] = [];
  for (const issue of parsed.error.issues) {
    const message = frenchMessage(issue.message);
    const first = issue.path[0];
    if (typeof first === "number") {
      const list = (byIndex[first] ??= []);
      if (!list.includes(message)) list.push(message);
    } else if (!general.includes(message)) general.push(message);
  }
  return { ok: false, byIndex, general };
}

/** Mesure inconnue d'une source : sert à signaler un libellé de repli dans l'interface. */
export const measureLabel = (source: ReportSource, id: string) => measureDef(source, id)?.label ?? id;
