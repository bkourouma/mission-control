/**
 * Contrat des rapports SEO (F10). TypeScript pur : aucun import de Prisma ni de Node, utilisable côté serveur ET navigateur.
 * Il fixe les blocs d'un rapport (union discriminée), les sources de données avec leurs mesures et dimensions autorisées, les
 * périodes, les 6 modèles prêts, la planification (échéances à 07:00, heure du serveur), les schémas des routes et celui du
 * logo et des couleurs de la structure.
 *
 * Les dates « jour » sont des textes AAAA-MM-JJ, les instants des textes ISO 8601. Les calculs d'échéance utilisent l'heure
 * LOCALE du serveur (fuseau `TZ`), comme les heures calmes du moteur d'alertes ; ceux des périodes sont sur des jours entiers.
 */
import { z } from "zod";
import { daysBetween, isIsoDate, shiftDays } from "@/lib/seo/period";

// ─────────────────────────────────────────────────────────────
// Sources, mesures, dimensions
// ─────────────────────────────────────────────────────────────

/** Les 11 sources d'un bloc de données. */
export const REPORT_SOURCES = ["gsc", "ga4", "ranks", "audit", "speed", "competitors", "alerts", "tasks", "originality", "ai_visibility", "backlinks"] as const;
export type ReportSource = (typeof REPORT_SOURCES)[number];
export const REPORT_SOURCE_LABELS: Record<ReportSource, string> = {
  gsc: "Search Console",
  ga4: "Google Analytics 4",
  ranks: "Positions",
  audit: "Audit technique",
  speed: "Vitesse",
  competitors: "Concurrents",
  alerts: "Alertes",
  tasks: "Plan d'actions",
  originality: "Originalité",
  ai_visibility: "Visibilité dans les IA",
  backlinks: "Liens entrants",
};

/** Unité d'une mesure : sert au formatage (1 234 ; 4,2 % ; position 7,3 ; 82/100 ; 1,8 s ; 0,05). */
export type MeasureUnit = "count" | "percent" | "position" | "score" | "ms" | "ratio";

export interface MeasureDef {
  id: string;
  label: string;
  unit: MeasureUnit;
  /** Vrai quand une valeur plus petite est meilleure (position, délai, erreurs) : inverse le sens des variations. */
  lowerIsBetter?: boolean;
}

export interface DimensionDef {
  id: string;
  label: string;
}

/** Mesures autorisées par source. */
export const SOURCE_MEASURES: Record<ReportSource, readonly MeasureDef[]> = {
  gsc: [
    { id: "clicks", label: "Clics", unit: "count" },
    { id: "impressions", label: "Impressions", unit: "count" },
    { id: "ctr", label: "Taux de clic (CTR)", unit: "percent" },
    { id: "position", label: "Position moyenne", unit: "position", lowerIsBetter: true },
  ],
  ga4: [
    { id: "sessions", label: "Sessions organiques", unit: "count" },
    { id: "conversions", label: "Conversions", unit: "count" },
  ],
  ranks: [
    { id: "avg_position", label: "Position moyenne", unit: "position", lowerIsBetter: true },
    { id: "keywords_tracked", label: "Mots-clés suivis", unit: "count" },
    { id: "top3", label: "Mots-clés dans le top 3", unit: "count" },
    { id: "top10", label: "Mots-clés dans le top 10", unit: "count" },
    { id: "top100", label: "Mots-clés dans le top 100", unit: "count" },
    { id: "visibility", label: "Visibilité", unit: "percent" },
    { id: "improved", label: "Mots-clés en hausse", unit: "count" },
    { id: "declined", label: "Mots-clés en baisse", unit: "count", lowerIsBetter: true },
  ],
  audit: [
    { id: "health_score", label: "Score de santé", unit: "score" },
    { id: "errors", label: "Erreurs", unit: "count", lowerIsBetter: true },
    { id: "warnings", label: "Avertissements", unit: "count", lowerIsBetter: true },
    { id: "notices", label: "Remarques", unit: "count", lowerIsBetter: true },
    { id: "issues", label: "Problèmes", unit: "count", lowerIsBetter: true },
    { id: "pages_crawled", label: "Pages explorées", unit: "count" },
    { id: "new_issues", label: "Nouveaux problèmes", unit: "count", lowerIsBetter: true },
  ],
  speed: [
    { id: "perf_score", label: "Score de performance", unit: "score" },
    { id: "lcp_ms", label: "Affichage du contenu principal (LCP)", unit: "ms", lowerIsBetter: true },
    { id: "inp_ms", label: "Réactivité (INP)", unit: "ms", lowerIsBetter: true },
    { id: "cls", label: "Stabilité visuelle (CLS)", unit: "ratio", lowerIsBetter: true },
  ],
  competitors: [
    { id: "share_of_voice", label: "Part de voix", unit: "percent" },
    { id: "avg_position", label: "Position moyenne", unit: "position", lowerIsBetter: true },
    { id: "keywords_ahead", label: "Mots-clés où le concurrent vous devance", unit: "count", lowerIsBetter: true },
  ],
  alerts: [
    { id: "count", label: "Alertes", unit: "count", lowerIsBetter: true },
    { id: "open", label: "Alertes ouvertes", unit: "count", lowerIsBetter: true },
    { id: "resolved", label: "Alertes résolues", unit: "count" },
  ],
  tasks: [
    { id: "count", label: "Tâches", unit: "count" },
    { id: "done", label: "Tâches faites", unit: "count" },
    { id: "overdue", label: "Tâches en retard", unit: "count", lowerIsBetter: true },
  ],
  // Originalité : état COURANT (dernier relevé de chaque texte, dernière analyse terminée des pages), non filtré par la période.
  originality: [
    { id: "avg_score", label: "Note moyenne des textes", unit: "score" },
    { id: "texts_analyzed", label: "Textes analysés", unit: "count" },
    { id: "texts_below_60", label: "Textes sous 60", unit: "count", lowerIsBetter: true },
    { id: "passages_copied", label: "Passages repris", unit: "count", lowerIsBetter: true },
    { id: "pages_analyzed", label: "Pages publiées analysées", unit: "count" },
    { id: "pages_with_duplicates", label: "Pages avec doublons", unit: "count", lowerIsBetter: true },
    { id: "page_avg_score", label: "Note moyenne des pages", unit: "score" },
    { id: "page_duplicates", label: "Doublons détectés", unit: "count", lowerIsBetter: true },
  ],
  // Visibilité dans les IA : dernier relevé terminé. « citation_rate » est une FRACTION (0,25 = 25 %), comme toute mesure « percent ».
  ai_visibility: [
    { id: "citation_rate", label: "Taux de citation", unit: "percent" },
    { id: "answers", label: "Réponses analysées", unit: "count" },
    { id: "mentions", label: "Réponses nommant la marque", unit: "count" },
  ],
  backlinks: [
    { id: "total_backlinks", label: "Liens entrants", unit: "count" },
    { id: "referring_domains", label: "Domaines référents", unit: "count" },
    { id: "dofollow", label: "Liens dofollow", unit: "count" },
    { id: "nofollow", label: "Liens nofollow", unit: "count" },
  ],
};

/** Dimensions autorisées par source (« date » = l'axe des courbes). */
export const SOURCE_DIMENSIONS: Record<ReportSource, readonly DimensionDef[]> = {
  gsc: [
    { id: "date", label: "Jour" },
    { id: "query", label: "Requête" },
    { id: "page", label: "Page" },
    { id: "country", label: "Pays" },
    { id: "device", label: "Appareil" },
  ],
  ga4: [
    { id: "date", label: "Jour" },
    { id: "page", label: "Page d'arrivée" },
  ],
  ranks: [
    { id: "date", label: "Semaine" },
    { id: "keyword", label: "Mot-clé" },
    { id: "device", label: "Appareil" },
    { id: "page", label: "Page" },
  ],
  audit: [
    { id: "date", label: "Audit" },
    { id: "severity", label: "Sévérité" },
    { id: "check", label: "Contrôle" },
    { id: "page", label: "Page" },
  ],
  speed: [
    { id: "date", label: "Jour" },
    { id: "page", label: "Page" },
    { id: "device", label: "Appareil" },
  ],
  competitors: [
    { id: "date", label: "Semaine" },
    { id: "domain", label: "Domaine" },
    { id: "keyword", label: "Mot-clé" },
  ],
  alerts: [
    { id: "date", label: "Jour" },
    { id: "kind", label: "Type" },
    { id: "severity", label: "Sévérité" },
    { id: "status", label: "Statut" },
  ],
  tasks: [
    { id: "date", label: "Jour de réalisation" },
    { id: "status", label: "Statut" },
    { id: "type", label: "Type" },
    { id: "priority", label: "Priorité" },
    { id: "assignee", label: "Responsable" },
  ],
  originality: [
    { id: "document", label: "Texte" },
    { id: "page", label: "Page publiée" },
    { id: "level", label: "Niveau" },
  ],
  ai_visibility: [
    { id: "model", label: "Modèle d'IA" },
    { id: "prompt", label: "Question" },
  ],
  backlinks: [
    { id: "domain", label: "Domaine référent" },
    { id: "date", label: "Relevé" },
  ],
};

export function isReportSource(value: unknown): value is ReportSource {
  return typeof value === "string" && (REPORT_SOURCES as readonly string[]).includes(value);
}

export function measureDef(source: ReportSource, measure: string): MeasureDef | null {
  return SOURCE_MEASURES[source].find((m) => m.id === measure) ?? null;
}

export function dimensionDef(source: ReportSource, dimension: string): DimensionDef | null {
  return SOURCE_DIMENSIONS[source].find((d) => d.id === dimension) ?? null;
}

// ─────────────────────────────────────────────────────────────
// Périodes
// ─────────────────────────────────────────────────────────────

/** Intervalle de jours, bornes incluses (AAAA-MM-JJ). */
export interface ReportPeriod {
  start: string;
  end: string;
}

/** Périodes proposées pour un rapport : jour, semaine et mois écoulés, 28 derniers jours. */
export const PERIOD_PRESETS = ["last_month", "last_week", "last_day", "last_28_days"] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number];
export const PERIOD_PRESET_LABELS: Record<PeriodPreset, string> = {
  last_month: "Mois écoulé",
  last_week: "Semaine écoulée (du lundi au dimanche)",
  last_day: "Veille",
  last_28_days: "28 derniers jours",
};

/** Période propre à un bloc : celle du rapport, ou une fenêtre qui se termine le dernier jour du rapport. */
export const BLOCK_PERIODS = ["report", "last_7_days", "last_28_days", "last_90_days"] as const;
export type BlockPeriod = (typeof BLOCK_PERIODS)[number];
export const BLOCK_PERIOD_LABELS: Record<BlockPeriod, string> = {
  report: "Période du rapport",
  last_7_days: "7 derniers jours du rapport",
  last_28_days: "28 derniers jours du rapport",
  last_90_days: "90 derniers jours du rapport",
};
const BLOCK_PERIOD_DAYS: Record<Exclude<BlockPeriod, "report">, number> = { last_7_days: 7, last_28_days: 28, last_90_days: 90 };

const pad = (n: number) => String(n).padStart(2, "0");
/** Jour calendaire LOCAL de `d`. */
function localDay(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Période d'un rapport produit à l'instant `at` (jour LOCAL du serveur), sans jamais inclure le jour en cours :
 *  - `last_day` : la veille ;
 *  - `last_week` : la semaine du lundi au dimanche qui précède la semaine de `at` ;
 *  - `last_28_days` : les 28 jours qui se terminent la veille ;
 *  - `last_month` : le mois civil précédent, en entier (février 2026 → du 2026-02-01 au 2026-02-28).
 */
export function periodFor(preset: PeriodPreset, at: Date): ReportPeriod {
  const today = localDay(at);
  const yesterday = shiftDays(today, -1);
  switch (preset) {
    case "last_day":
      return { start: yesterday, end: yesterday };
    case "last_28_days":
      return { start: shiftDays(yesterday, -27), end: yesterday };
    case "last_week": {
      const sinceMonday = (at.getDay() + 6) % 7; // lundi = 0 … dimanche = 6
      const monday = shiftDays(today, -sinceMonday);
      return { start: shiftDays(monday, -7), end: shiftDays(monday, -1) };
    }
    case "last_month": {
      const firstOfThisMonth = `${today.slice(0, 7)}-01`;
      const end = shiftDays(firstOfThisMonth, -1);
      return { start: `${end.slice(0, 7)}-01`, end };
    }
  }
}

/** Nombre de jours d'une période, bornes incluses. */
export function periodLength(period: ReportPeriod): number {
  return daysBetween(period.start, period.end);
}

/** Période de comparaison : la même durée, juste avant `period`. */
export function previousPeriod(period: ReportPeriod): ReportPeriod {
  const days = periodLength(period);
  return { start: shiftDays(period.start, -days), end: shiftDays(period.start, -1) };
}

/** Période effective d'un bloc : celle du rapport, ou une fenêtre qui se termine à la fin du rapport (elle peut remonter avant son début). */
export function blockPeriod(choice: BlockPeriod, report: ReportPeriod): ReportPeriod {
  if (choice === "report") return report;
  return { start: shiftDays(report.end, -(BLOCK_PERIOD_DAYS[choice] - 1)), end: report.end };
}

// ─────────────────────────────────────────────────────────────
// Blocs
// ─────────────────────────────────────────────────────────────

export const BLOCK_TYPES = ["metric", "table", "line", "bar", "donut", "heading", "text", "image"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  metric: "Nombre",
  table: "Tableau",
  line: "Courbe",
  bar: "Barres",
  donut: "Anneau",
  heading: "Titre",
  text: "Texte",
  image: "Image",
};
/** Blocs qui lisent des données (les autres sont de la mise en page). */
export const DATA_BLOCK_TYPES = ["metric", "table", "line", "bar", "donut"] as const;
export type DataBlockType = (typeof DATA_BLOCK_TYPES)[number];

export const MAX_REPORT_BLOCKS = 40;
export const MAX_UPLOADED_IMAGES = 3;
/** Taille maximale d'une image ou d'un logo, une fois décodée. */
export const MAX_LOGO_BYTES = 300 * 1024;

const blockId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "Identifiant de bloc invalide.");
const blockTitle = z.string().trim().max(100, "Le titre du bloc est trop long (100 caractères au plus).").optional();
const periodChoice = z.enum(BLOCK_PERIODS, { error: "Période inconnue." });

const dataFields = {
  id: blockId,
  title: blockTitle,
  source: z.enum(REPORT_SOURCES, { error: "Source inconnue." }),
  period: periodChoice.default("report"),
};

type SourceRef = { source: ReportSource };

function checkMeasure(v: SourceRef & { measure: string }, ctx: z.RefinementCtx, path: Array<string | number> = ["measure"]): void {
  if (!measureDef(v.source, v.measure)) ctx.addIssue({ code: "custom", path, message: `Mesure « ${v.measure} » indisponible pour cette source.` });
}

function checkDimension(v: SourceRef & { dimension: string }, ctx: z.RefinementCtx): void {
  if (!dimensionDef(v.source, v.dimension)) ctx.addIssue({ code: "custom", path: ["dimension"], message: `Dimension « ${v.dimension} » indisponible pour cette source.` });
}

const distinct = (list: readonly string[]) => new Set(list).size === list.length;

/** Un nombre clé, avec comparaison facultative à la période précédente. */
export const metricBlockSchema = z
  .strictObject({
    type: z.literal("metric"),
    ...dataFields,
    measure: z.string().min(1).max(40),
    compare: z.boolean().default(true),
  })
  .superRefine((v, ctx) => checkMeasure(v, ctx));

/** Un tableau : une ligne par valeur de la dimension, 1 à 4 mesures en colonnes, trié sur l'une d'elles. */
export const tableBlockSchema = z
  .strictObject({
    type: z.literal("table"),
    ...dataFields,
    dimension: z.string().min(1).max(40),
    measures: z.array(z.string().min(1).max(40)).min(1, "Au moins une mesure.").max(4, "4 mesures au plus."),
    sortBy: z.string().min(1).max(40).optional(),
    sortDir: z.enum(["asc", "desc"]).default("desc"),
    limit: z.number().int().min(1).max(50).default(10),
  })
  .superRefine((v, ctx) => {
    checkDimension(v, ctx);
    v.measures.forEach((m, i) => checkMeasure({ source: v.source, measure: m }, ctx, ["measures", i]));
    if (!distinct(v.measures)) ctx.addIssue({ code: "custom", path: ["measures"], message: "Une mesure ne peut figurer qu'une fois." });
    if (v.sortBy !== undefined && !v.measures.includes(v.sortBy)) ctx.addIssue({ code: "custom", path: ["sortBy"], message: "Le tri doit porter sur une des mesures du tableau." });
  });

/** Une courbe dans le temps (axe = jours ou semaines), 1 à 3 mesures. */
export const lineBlockSchema = z
  .strictObject({
    type: z.literal("line"),
    ...dataFields,
    measures: z.array(z.string().min(1).max(40)).min(1, "Au moins une mesure.").max(3, "3 mesures au plus."),
    compare: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    v.measures.forEach((m, i) => checkMeasure({ source: v.source, measure: m }, ctx, ["measures", i]));
    if (!distinct(v.measures)) ctx.addIssue({ code: "custom", path: ["measures"], message: "Une mesure ne peut figurer qu'une fois." });
  });

/** Barres : une mesure par valeur d'une dimension (hors dates), les plus grandes d'abord. */
export const barBlockSchema = z
  .strictObject({
    type: z.literal("bar"),
    ...dataFields,
    measure: z.string().min(1).max(40),
    dimension: z.string().min(1).max(40),
    limit: z.number().int().min(1).max(20).default(8),
  })
  .superRefine((v, ctx) => {
    checkMeasure(v, ctx);
    checkDimension(v, ctx);
    if (v.dimension === "date") ctx.addIssue({ code: "custom", path: ["dimension"], message: "Pour une évolution dans le temps, utilisez une courbe." });
  });

/** Anneau : répartition d'une mesure additive entre les valeurs d'une dimension (hors dates), 8 parts au plus, le reste en « Autres ». */
export const donutBlockSchema = z
  .strictObject({
    type: z.literal("donut"),
    ...dataFields,
    measure: z.string().min(1).max(40),
    dimension: z.string().min(1).max(40),
    limit: z.number().int().min(2).max(8).default(6),
  })
  .superRefine((v, ctx) => {
    checkMeasure(v, ctx);
    checkDimension(v, ctx);
    if (v.dimension === "date") ctx.addIssue({ code: "custom", path: ["dimension"], message: "Un anneau répartit entre des catégories, pas entre des dates." });
    const def = measureDef(v.source, v.measure);
    if (def && def.unit !== "count") ctx.addIssue({ code: "custom", path: ["measure"], message: "Un anneau ne répartit que des nombres (ni taux, ni position, ni score)." });
  });

export const headingBlockSchema = z.strictObject({
  type: z.literal("heading"),
  id: blockId,
  text: z.string().trim().min(1, "Le titre est obligatoire.").max(150, "Le titre est trop long (150 caractères au plus)."),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
});

/** Texte brut : il est échappé au rendu, jamais interprété comme du HTML. */
export const textBlockSchema = z.strictObject({
  type: z.literal("text"),
  id: blockId,
  text: z.string().trim().min(1, "Le texte est obligatoire.").max(5000, "Le texte est trop long (5 000 caractères au plus)."),
});

export const IMAGE_MIMES = ["image/png", "image/jpeg"] as const;

/** Image : le logo de la structure, ou une image PNG / JPEG ajoutée (300 Ko au plus, intégrée au rapport, aucune URL externe). */
export const imageBlockSchema = z
  .strictObject({
    type: z.literal("image"),
    id: blockId,
    alt: z.string().trim().min(1, "Décrivez l'image (texte alternatif).").max(200),
    source: z.enum(["branding_logo", "upload"], { error: "Origine d'image inconnue." }),
    mime: z.enum(IMAGE_MIMES).optional(),
    data: z.string().max(Math.ceil(MAX_LOGO_BYTES / 3) * 4 + 4).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.source === "branding_logo") {
      if (v.mime || v.data) ctx.addIssue({ code: "custom", path: ["data"], message: "Le logo de la structure n'a pas de contenu propre." });
      return;
    }
    if (!v.mime || !v.data) {
      ctx.addIssue({ code: "custom", path: ["data"], message: "Ajoutez une image." });
      return;
    }
    const check = checkLogoContent(v.mime, v.data);
    if (check) ctx.addIssue({ code: "custom", path: ["data"], message: check });
  });

export const reportBlockSchema = z.discriminatedUnion("type", [
  metricBlockSchema,
  tableBlockSchema,
  lineBlockSchema,
  barBlockSchema,
  donutBlockSchema,
  headingBlockSchema,
  textBlockSchema,
  imageBlockSchema,
]);
export type ReportBlock = z.infer<typeof reportBlockSchema>;
export type MetricBlock = z.infer<typeof metricBlockSchema>;
export type TableBlock = z.infer<typeof tableBlockSchema>;
export type LineBlock = z.infer<typeof lineBlockSchema>;
export type BarBlock = z.infer<typeof barBlockSchema>;
export type DonutBlock = z.infer<typeof donutBlockSchema>;
export type HeadingBlock = z.infer<typeof headingBlockSchema>;
export type TextBlock = z.infer<typeof textBlockSchema>;
export type ImageBlock = z.infer<typeof imageBlockSchema>;
export type DataBlock = MetricBlock | TableBlock | LineBlock | BarBlock | DonutBlock;

export function isDataBlock(block: ReportBlock): block is DataBlock {
  return (DATA_BLOCK_TYPES as readonly string[]).includes(block.type);
}

/** Liste de blocs : 40 au plus, identifiants uniques, 3 images ajoutées au plus. */
export const reportBlocksSchema = z
  .array(reportBlockSchema)
  .max(MAX_REPORT_BLOCKS, `${MAX_REPORT_BLOCKS} blocs au plus.`)
  .superRefine((blocks, ctx) => {
    const ids = blocks.map((b) => b.id);
    if (!distinct(ids)) ctx.addIssue({ code: "custom", message: "Deux blocs portent le même identifiant." });
    if (blocks.filter((b) => b.type === "image" && b.source === "upload").length > MAX_UPLOADED_IMAGES) {
      ctx.addIssue({ code: "custom", message: `${MAX_UPLOADED_IMAGES} images ajoutées au plus.` });
    }
  });

/** Lit `SeoReport.blocks` sans jamais lever d'exception : un texte illisible ou hors format donne une liste vide. */
export function parseReportBlocks(raw: string | null | undefined): ReportBlock[] {
  if (!raw) return [];
  try {
    const parsed = reportBlocksSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/** Libellé d'un bloc de données : son titre, sinon sa mesure (ou la dimension d'un tableau). */
export function dataBlockTitle(block: DataBlock): string {
  if (block.title) return block.title;
  const name = (measure: string) => measureDef(block.source, measure)?.label ?? measure;
  switch (block.type) {
    case "metric":
    case "bar":
    case "donut":
      return name(block.measure);
    case "line":
      return block.measures.map(name).join(", ");
    case "table":
      return `${REPORT_SOURCE_LABELS[block.source]} par ${(dimensionDef(block.source, block.dimension)?.label ?? block.dimension).toLowerCase()}`;
  }
}

// ─────────────────────────────────────────────────────────────
// Modèles prêts
// ─────────────────────────────────────────────────────────────

export const REPORT_TEMPLATE_IDS = ["monthly", "gsc", "ga4", "audit", "competition", "content", "custom"] as const;
export type ReportTemplateId = (typeof REPORT_TEMPLATE_IDS)[number];
/** Les 6 modèles prêts (« custom » = rapport vide, construit à la main). */
export const READY_TEMPLATE_IDS = ["monthly", "gsc", "ga4", "audit", "competition", "content"] as const;
export type ReadyTemplateId = (typeof READY_TEMPLATE_IDS)[number];

export interface ReportTemplateDef {
  id: ReadyTemplateId;
  name: string;
  description: string;
  schedule: ReportSchedule;
  periodPreset: PeriodPreset;
  blocks: ReportBlock[];
}

// Fabriques courtes : les modèles sont des données, pas de la logique.
const h = (id: string, text: string, level: 1 | 2 | 3 = 2): ReportBlock => ({ type: "heading", id, text, level });
const metric = (id: string, source: ReportSource, measure: string): ReportBlock => ({ type: "metric", id, source, measure, period: "report", compare: true });
const line = (id: string, source: ReportSource, measures: string[], period: BlockPeriod = "report"): ReportBlock => ({ type: "line", id, source, measures, period, compare: false });
const table = (
  id: string,
  source: ReportSource,
  dimension: string,
  measures: string[],
  limit = 10,
  sortBy: string | undefined = measures[0],
  sortDir: "asc" | "desc" = "desc",
  title?: string,
): ReportBlock => ({
  type: "table",
  id,
  ...(title ? { title } : {}),
  source,
  dimension,
  measures,
  sortBy,
  sortDir,
  limit,
  period: "report",
});
const bar = (id: string, source: ReportSource, measure: string, dimension: string, limit = 8): ReportBlock => ({ type: "bar", id, source, measure, dimension, limit, period: "report" });
const donut = (id: string, source: ReportSource, measure: string, dimension: string, limit = 6): ReportBlock => ({ type: "donut", id, source, measure, dimension, limit, period: "report" });

/** Les 6 modèles prêts. Les blocs sont des données pures : un rapport créé depuis un modèle en reçoit une copie à modifier. */
export const REPORT_TEMPLATES: Record<ReadyTemplateId, ReportTemplateDef> = {
  monthly: {
    id: "monthly",
    name: "Rapport SEO mensuel",
    description: "Vue d'ensemble du mois écoulé : visibilité dans Google, positions, santé technique, alertes et actions.",
    schedule: "monthly",
    periodPreset: "last_month",
    blocks: [
      h("t-titre", "Rapport SEO mensuel", 1),
      h("t-visibilite", "Visibilité dans Google"),
      metric("t-clics", "gsc", "clicks"),
      metric("t-impressions", "gsc", "impressions"),
      metric("t-ctr", "gsc", "ctr"),
      metric("t-position", "gsc", "position"),
      line("t-courbe-clics", "gsc", ["clicks"]),
      h("t-positions", "Positions"),
      metric("t-top3", "ranks", "top3"),
      metric("t-top10", "ranks", "top10"),
      metric("t-pos-moy", "ranks", "avg_position"),
      table("t-mots-cles", "ranks", "keyword", ["avg_position"], 10),
      h("t-technique", "Santé technique"),
      metric("t-score-audit", "audit", "health_score"),
      metric("t-erreurs", "audit", "errors"),
      metric("t-score-vitesse", "speed", "perf_score"),
      h("t-actions", "Alertes et plan d'actions"),
      metric("t-alertes", "alerts", "count"),
      metric("t-taches-faites", "tasks", "done"),
      metric("t-taches-retard", "tasks", "overdue"),
    ],
  },
  gsc: {
    id: "gsc",
    name: "Search Console",
    description: "Clics, impressions, CTR et position moyenne, avec les requêtes, les pages, les appareils et les pays qui comptent.",
    schedule: "monthly",
    periodPreset: "last_month",
    blocks: [
      h("t-titre", "Search Console", 1),
      metric("t-clics", "gsc", "clicks"),
      metric("t-impressions", "gsc", "impressions"),
      metric("t-ctr", "gsc", "ctr"),
      metric("t-position", "gsc", "position"),
      line("t-courbe-clics", "gsc", ["clicks"]),
      line("t-courbe-impressions", "gsc", ["impressions"]),
      h("t-requetes", "Requêtes principales"),
      table("t-table-requetes", "gsc", "query", ["clicks", "impressions", "ctr", "position"], 15),
      h("t-pages", "Pages principales"),
      table("t-table-pages", "gsc", "page", ["clicks", "impressions"], 10),
      h("t-repartition", "Répartition"),
      donut("t-appareils", "gsc", "clicks", "device"),
      bar("t-pays", "gsc", "clicks", "country"),
    ],
  },
  ga4: {
    id: "ga4",
    name: "Google Analytics 4",
    description: "Sessions et conversions issues de la recherche naturelle, et les pages d'arrivée qui les génèrent.",
    schedule: "monthly",
    periodPreset: "last_month",
    blocks: [
      h("t-titre", "Google Analytics 4", 1),
      metric("t-sessions", "ga4", "sessions"),
      metric("t-conversions", "ga4", "conversions"),
      line("t-courbe-sessions", "ga4", ["sessions"]),
      line("t-courbe-conversions", "ga4", ["conversions"]),
      h("t-pages", "Pages d'arrivée"),
      table("t-table-pages", "ga4", "page", ["sessions", "conversions"], 15),
      bar("t-barres-pages", "ga4", "sessions", "page"),
    ],
  },
  audit: {
    id: "audit",
    name: "Audit complet",
    description: "Santé technique du site : score, problèmes par sévérité et par contrôle, vitesse des pages.",
    schedule: "none",
    periodPreset: "last_month",
    blocks: [
      h("t-titre", "Audit technique complet", 1),
      metric("t-score", "audit", "health_score"),
      metric("t-erreurs", "audit", "errors"),
      metric("t-avertissements", "audit", "warnings"),
      metric("t-notices", "audit", "notices"),
      metric("t-pages-explorees", "audit", "pages_crawled"),
      line("t-courbe-score", "audit", ["health_score"], "last_90_days"),
      h("t-problemes", "Problèmes détectés"),
      donut("t-gravite", "audit", "issues", "severity", 3),
      table("t-table-controles", "audit", "check", ["issues"], 15),
      h("t-vitesse", "Vitesse"),
      metric("t-perf", "speed", "perf_score"),
      metric("t-lcp", "speed", "lcp_ms"),
      metric("t-cls", "speed", "cls"),
      table("t-table-vitesse", "speed", "page", ["perf_score", "lcp_ms"], 10),
    ],
  },
  competition: {
    id: "competition",
    name: "Concurrence",
    description: "Votre part de voix face aux concurrents suivis, et les mots-clés où ils vous devancent.",
    schedule: "monthly",
    periodPreset: "last_month",
    blocks: [
      h("t-titre", "Concurrence", 1),
      metric("t-part-voix", "competitors", "share_of_voice"),
      metric("t-pos-moy", "ranks", "avg_position"),
      metric("t-devances", "competitors", "keywords_ahead"),
      line("t-courbe-part-voix", "competitors", ["share_of_voice"], "last_90_days"),
      h("t-concurrents", "Concurrents suivis"),
      table("t-table-concurrents", "competitors", "domain", ["share_of_voice", "avg_position"], 10),
      bar("t-barres-devances", "competitors", "keywords_ahead", "domain"),
    ],
  },
  content: {
    id: "content",
    name: "Contenu et originalité",
    description: "Note d'originalité des textes de la rédaction et des pages publiées : textes les moins originaux et pages en doublon.",
    schedule: "monthly",
    periodPreset: "last_month",
    blocks: [
      h("t-titre", "Contenu et originalité", 1),
      h("t-textes", "Textes de la rédaction"),
      metric("t-note-textes", "originality", "avg_score"),
      metric("t-textes-analyses", "originality", "texts_analyzed"),
      metric("t-textes-sous-60", "originality", "texts_below_60"),
      donut("t-niveaux", "originality", "texts_analyzed", "level", 3),
      table("t-table-textes", "originality", "document", ["avg_score", "passages_copied"], 10, "avg_score", "asc", "Textes les moins originaux"),
      h("t-pages", "Pages publiées"),
      metric("t-pages-analysees", "originality", "pages_analyzed"),
      metric("t-pages-doublons", "originality", "pages_with_duplicates"),
      table("t-table-pages", "originality", "page", ["page_duplicates", "page_avg_score"], 10, "page_duplicates", "desc", "Pages avec doublons"),
    ],
  },
};

/** Copie profonde des blocs d'un modèle (« custom » : liste vide). Les identifiants restent ceux du modèle. */
export function templateBlocks(template: ReportTemplateId): ReportBlock[] {
  if (template === "custom") return [];
  return structuredClone(REPORT_TEMPLATES[template].blocks);
}

export const REPORT_TEMPLATE_LABELS: Record<ReportTemplateId, string> = {
  monthly: REPORT_TEMPLATES.monthly.name,
  gsc: REPORT_TEMPLATES.gsc.name,
  ga4: REPORT_TEMPLATES.ga4.name,
  audit: REPORT_TEMPLATES.audit.name,
  competition: REPORT_TEMPLATES.competition.name,
  content: REPORT_TEMPLATES.content.name,
  custom: "Rapport personnalisé",
};

// ─────────────────────────────────────────────────────────────
// Planification
// ─────────────────────────────────────────────────────────────

export const REPORT_SCHEDULES = ["none", "daily", "weekly", "monthly"] as const;
export type ReportSchedule = (typeof REPORT_SCHEDULES)[number];
export const REPORT_SCHEDULE_LABELS: Record<ReportSchedule, string> = {
  none: "Pas d'envoi planifié",
  daily: "Tous les jours à 07 h 00",
  weekly: "Chaque lundi à 07 h 00",
  monthly: "Le 2 du mois à 07 h 00",
};

/** Heure d'envoi (heure du serveur), jour du mois du rapport mensuel, jour de la semaine du rapport hebdomadaire (lundi = 1). */
export const REPORT_DUE_HOUR = 7;
export const REPORT_MONTHLY_DAY = 2;
export const REPORT_WEEKLY_WEEKDAY = 1;

/** Période conseillée pour chaque rythme (le mensuel couvre le mois écoulé). */
export const DEFAULT_PRESET_FOR_SCHEDULE: Record<ReportSchedule, PeriodPreset> = {
  none: "last_month",
  daily: "last_day",
  weekly: "last_week",
  monthly: "last_month",
};

const at7 = (y: number, m: number, d: number) => new Date(y, m, d, REPORT_DUE_HOUR, 0, 0, 0);
const isDueDay = (schedule: ReportSchedule, d: Date) =>
  schedule === "daily" || (schedule === "weekly" && d.getDay() === REPORT_WEEKLY_WEEKDAY) || (schedule === "monthly" && d.getDate() === REPORT_MONTHLY_DAY);

/**
 * Prochaine échéance STRICTEMENT après `after` : 07:00 heure du serveur, tous les jours (quotidien), le lundi (hebdomadaire)
 * ou le 2 du mois (mensuel). Null sans planification.
 */
export function nextDueAt(schedule: ReportSchedule, after: Date): Date | null {
  if (schedule === "none") return null;
  if (schedule === "monthly") {
    const first = at7(after.getFullYear(), after.getMonth(), REPORT_MONTHLY_DAY);
    return first.getTime() > after.getTime() ? first : at7(after.getFullYear(), after.getMonth() + 1, REPORT_MONTHLY_DAY);
  }
  for (let i = 0; i <= 8; i++) {
    const cand = at7(after.getFullYear(), after.getMonth(), after.getDate() + i);
    if (cand.getTime() > after.getTime() && isDueDay(schedule, cand)) return cand;
  }
  return null;
}

/** Dernière échéance passée (au plus tard `now`, bornes comprises), ou null sans planification. Symétrique de `nextDueAt`. */
export function lastDueAt(schedule: ReportSchedule, now: Date): Date | null {
  if (schedule === "none") return null;
  if (schedule === "monthly") {
    const thisMonth = at7(now.getFullYear(), now.getMonth(), REPORT_MONTHLY_DAY);
    return thisMonth.getTime() <= now.getTime() ? thisMonth : at7(now.getFullYear(), now.getMonth() - 1, REPORT_MONTHLY_DAY);
  }
  for (let i = 0; i <= 8; i++) {
    const cand = at7(now.getFullYear(), now.getMonth(), now.getDate() - i);
    if (cand.getTime() <= now.getTime() && isDueDay(schedule, cand)) return cand;
  }
  return null;
}

/** Clé unique d'un rapport produit : rapport + période. Une seconde production de la même période est refusée par la base. */
export function reportRunKey(reportId: string, period: ReportPeriod): string {
  return `report:${reportId}:${period.start}:${period.end}`;
}

export interface DueRun {
  /** Échéance qui déclenche la production. */
  dueAt: Date;
  period: ReportPeriod;
  dedupKey: string;
}

/**
 * Rapport à produire maintenant, ou null. Il faut une échéance passée POSTÉRIEURE à la création du rapport : un rapport qu'on
 * vient de créer ne rattrape pas les échéances d'avant. Si le worker a été arrêté, seule la DERNIÈRE échéance est produite
 * (pas un rapport par échéance manquée). Le tick vérifie ensuite qu'aucun SeoReportRun ne porte déjà `dedupKey`.
 */
export function dueRunFor(report: { id: string; schedule: ReportSchedule; periodPreset: PeriodPreset; createdAt: Date }, now: Date): DueRun | null {
  const dueAt = lastDueAt(report.schedule, now);
  if (!dueAt || dueAt.getTime() <= report.createdAt.getTime()) return null;
  const period = periodFor(report.periodPreset, dueAt);
  return { dueAt, period, dedupKey: reportRunKey(report.id, period) };
}

// ─────────────────────────────────────────────────────────────
// Rapport et rapport produit
// ─────────────────────────────────────────────────────────────

export const REPORT_RUN_STATUSES = ["DRAFT", "READY", "SENT", "FAILED"] as const;
export type ReportRunStatus = (typeof REPORT_RUN_STATUSES)[number];
export const REPORT_RUN_STATUS_LABELS: Record<ReportRunStatus, string> = {
  DRAFT: "Brouillon",
  READY: "Prêt",
  SENT: "Envoyé",
  FAILED: "Échec",
};

export const MAX_REPORT_RECIPIENTS = 20;
export const MAX_REPORTS_PER_SITE = 20;

const recipients = z
  .array(z.email("Adresse e-mail invalide.").max(254))
  .max(MAX_REPORT_RECIPIENTS, `${MAX_REPORT_RECIPIENTS} destinataires au plus.`)
  .transform((list) => [...new Set(list.map((e) => e.trim().toLowerCase()))]);

const reportFields = {
  name: z.string().trim().min(1, "Le nom est obligatoire.").max(120, "Le nom est trop long (120 caractères au plus)."),
  template: z.enum(REPORT_TEMPLATE_IDS, { error: "Modèle inconnu." }),
  blocks: reportBlocksSchema,
  schedule: z.enum(REPORT_SCHEDULES, { error: "Rythme inconnu." }),
  recipients,
  senderAccountId: z.string().trim().min(1).max(64).nullable(),
  autoSend: z.boolean(),
  periodPreset: z.enum(PERIOD_PRESETS, { error: "Période inconnue." }),
};

/**
 * Création d'un rapport. Sans `blocks`, la route prend ceux du modèle (`templateBlocks`) ; sans `periodPreset` ni `schedule`,
 * ceux du modèle prêt (`REPORT_TEMPLATES`), à défaut « mois écoulé » et « pas d'envoi planifié ».
 */
export const reportCreateSchema = z.strictObject({
  name: reportFields.name,
  template: reportFields.template.default("custom"),
  blocks: reportFields.blocks.optional(),
  schedule: reportFields.schedule.optional(),
  recipients: reportFields.recipients.default([]),
  senderAccountId: reportFields.senderAccountId.optional(),
  autoSend: reportFields.autoSend.default(true),
  periodPreset: reportFields.periodPreset.optional(),
});
export type ReportCreate = z.infer<typeof reportCreateSchema>;

/** Valeurs complètes d'un rapport à enregistrer, déduites d'une création (modèle, rythme et période par défaut appliqués). */
export function resolveReportCreate(input: ReportCreate): {
  name: string;
  template: ReportTemplateId;
  blocks: ReportBlock[];
  schedule: ReportSchedule;
  recipients: string[];
  senderAccountId: string | null;
  autoSend: boolean;
  periodPreset: PeriodPreset;
} {
  const ready = input.template === "custom" ? null : REPORT_TEMPLATES[input.template];
  const schedule = input.schedule ?? ready?.schedule ?? "none";
  return {
    name: input.name,
    template: input.template,
    blocks: input.blocks ?? templateBlocks(input.template),
    schedule,
    recipients: input.recipients,
    senderAccountId: input.senderAccountId ?? null,
    autoSend: input.autoSend,
    periodPreset: input.periodPreset ?? (input.schedule ? DEFAULT_PRESET_FOR_SCHEDULE[schedule] : (ready?.periodPreset ?? DEFAULT_PRESET_FOR_SCHEDULE[schedule])),
  };
}

/** Mise à jour partielle (au moins un champ). Le modèle d'origine n'est pas modifiable. */
export const reportUpdateSchema = z
  .strictObject({
    name: reportFields.name,
    blocks: reportFields.blocks,
    schedule: reportFields.schedule,
    recipients: reportFields.recipients,
    senderAccountId: reportFields.senderAccountId,
    autoSend: reportFields.autoSend,
    periodPreset: reportFields.periodPreset,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Aucune modification à enregistrer." });
export type ReportUpdate = z.infer<typeof reportUpdateSchema>;

/** Rapport tel qu'il circule entre le serveur et les écrans. */
export interface SeoReportDto {
  id: string;
  siteId: string;
  name: string;
  template: ReportTemplateId;
  blocks: ReportBlock[];
  schedule: ReportSchedule;
  recipients: string[];
  senderAccountId: string | null;
  autoSend: boolean;
  periodPreset: PeriodPreset;
  /** Prochaine production planifiée (ISO), null sans planification. */
  nextDueAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Rapport produit. Le chemin du fichier PDF ne sort jamais du serveur : `hasPdf` + la route de téléchargement suffisent. */
export interface SeoReportRunDto {
  id: string;
  reportId: string;
  siteId: string;
  periodStart: string;
  periodEnd: string;
  status: ReportRunStatus;
  summary: string | null;
  summaryEditedAt: string | null;
  hasPdf: boolean;
  pdfBytes: number | null;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
}

/** Résumé en 5 lignes : modifiable tant que le rapport n'est pas envoyé. */
export const SUMMARY_MAX_CHARS = 2000;
export const reportSummaryUpdateSchema = z.strictObject({
  summary: z.string().trim().min(1, "Le résumé est vide.").max(SUMMARY_MAX_CHARS, `Le résumé est trop long (${SUMMARY_MAX_CHARS} caractères au plus).`),
});
export type ReportSummaryUpdate = z.infer<typeof reportSummaryUpdateSchema>;

/** Période demandée pour un aperçu ou une production manuelle : deux jours AAAA-MM-JJ, début avant fin, 366 jours au plus. */
export const reportPeriodSchema = z
  .strictObject({
    start: z.string().refine(isIsoDate, "Date de début invalide (AAAA-MM-JJ attendu)."),
    end: z.string().refine(isIsoDate, "Date de fin invalide (AAAA-MM-JJ attendu)."),
  })
  .superRefine((p, ctx) => {
    if (!isIsoDate(p.start) || !isIsoDate(p.end)) return;
    if (p.start > p.end) ctx.addIssue({ code: "custom", path: ["end"], message: "La fin précède le début." });
    else if (periodLength(p) > 366) ctx.addIssue({ code: "custom", path: ["end"], message: "Une période de plus d'un an n'est pas acceptée." });
  });

// ─────────────────────────────────────────────────────────────
// Logo et couleurs de la structure
// ─────────────────────────────────────────────────────────────

export const LOGO_MIMES = ["image/png", "image/jpeg", "image/svg+xml"] as const;
export type LogoMime = (typeof LOGO_MIMES)[number];

/** Couleurs par défaut (identiques à celles de la table). */
export const DEFAULT_BRANDING = { name: "", primaryColor: "#1d4ed8", accentColor: "#f59e0b" } as const;

/** Taille d'un contenu base64 une fois décodé, en octets ; null si le texte n'est pas du base64 valide. */
export function base64ByteLength(data: string): number | null {
  if (data.length === 0 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return (data.length / 4) * 3 - padding;
}

/**
 * Contrôle d'un logo ou d'une image : base64 valide, 300 Ko au plus, contenu conforme au type annoncé (signature PNG, JPEG, ou
 * balise <svg> pour un SVG). Renvoie le motif du refus en français, ou null. Le NETTOYAGE d'un SVG (retrait des scripts et des
 * liens externes) n'est pas ici : il est fait côté serveur avant l'enregistrement.
 */
export function checkLogoContent(mime: string, data: string): string | null {
  const bytes = base64ByteLength(data);
  if (bytes === null) return "Le contenu de l'image est illisible.";
  if (bytes > MAX_LOGO_BYTES) return "L'image dépasse 300 Ko.";
  if (mime === "image/png") return data.startsWith("iVBORw0KGgo") ? null : "Le fichier n'est pas un PNG valide.";
  if (mime === "image/jpeg") return data.startsWith("/9j/") ? null : "Le fichier n'est pas un JPEG valide.";
  if (mime === "image/svg+xml") {
    try {
      const head = atob(data.slice(0, 400 - (400 % 4))).toLowerCase();
      return head.includes("<svg") ? null : "Le fichier n'est pas un SVG valide.";
    } catch {
      return "Le fichier n'est pas un SVG valide.";
    }
  }
  return "Format d'image non pris en charge (PNG, JPEG ou SVG).";
}

const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Couleur invalide (format #RRGGBB attendu).")
  .transform((c) => c.toLowerCase());

/**
 * Réglage de la structure. `logo` : absent = inchangé, null = retirer le logo, objet = nouveau logo.
 * Les trois autres champs sont obligatoires (l'écran envoie toujours l'état complet).
 */
export const brandingUpdateSchema = z
  .strictObject({
    name: z.string().trim().max(80, "Le nom est trop long (80 caractères au plus)."),
    primaryColor: hexColor,
    accentColor: hexColor,
    logo: z
      .union([
        z.strictObject({
          mime: z.enum(LOGO_MIMES, { error: "Format d'image non pris en charge (PNG, JPEG ou SVG)." }),
          data: z.string().max(Math.ceil(MAX_LOGO_BYTES / 3) * 4 + 4, "L'image dépasse 300 Ko."),
        }),
        z.null(),
      ])
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.logo) return;
    const problem = checkLogoContent(v.logo.mime, v.logo.data);
    if (problem) ctx.addIssue({ code: "custom", path: ["logo"], message: problem });
  });
export type BrandingUpdate = z.infer<typeof brandingUpdateSchema>;

/** Réglage tel qu'il circule vers les écrans : le contenu du logo est servi à part (route d'image), jamais dans cet objet. */
export interface SeoBrandingDto {
  name: string;
  primaryColor: string;
  accentColor: string;
  hasLogo: boolean;
  logoMime: LogoMime | null;
  updatedAt: string | null;
}
