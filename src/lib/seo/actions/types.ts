/**
 * Contrat du plan d'actions SEO (F9). TypeScript pur : aucun import de Prisma ni de Node, utilisable côté serveur ET navigateur.
 * Il fixe les types d'idée et de tâche, leurs libellés français, les DTO, les schémas d'entrée des routes, la conversion d'une
 * idée en tâche, la règle de `completedAt` et le marqueur affiché sur les courbes.
 *
 * Les dates « jour » sont des textes AAAA-MM-JJ, les instants des textes ISO 8601.
 */
import { z } from "zod";
import type { AuditPriorityBasis } from "./audit-priority-basis";
import { isIsoDate } from "@/lib/seo/period";

// ─────────────────────────────────────────────────────────────
// Idées
// ─────────────────────────────────────────────────────────────

/** Les 7 types d'idée (et de tâche), dans l'ordre d'affichage. */
export const IDEA_TYPES = ["strategy", "content", "semantic", "technical", "ux", "serp_features", "links"] as const;
export type IdeaType = (typeof IDEA_TYPES)[number];
export const IDEA_TYPE_LABELS: Record<IdeaType, string> = {
  strategy: "Stratégie",
  content: "Contenu",
  semantic: "Sémantique",
  technical: "Technique",
  ux: "Expérience utilisateur",
  serp_features: "Éléments de la page de résultats",
  links: "Liens",
};

/** D'où vient le calcul de l'idée. */
export const IDEA_SOURCES = ["audit", "ga4", "gsc", "ranks", "serp", "writing"] as const;
export type IdeaSource = (typeof IDEA_SOURCES)[number];
export const IDEA_SOURCE_LABELS: Record<IdeaSource, string> = {
  audit: "Audit technique",
  ga4: "Google Analytics 4",
  gsc: "Search Console",
  ranks: "Relevés de positions",
  serp: "Pages de résultats",
  writing: "Rédaction",
};

export const IDEA_PRIORITIES = ["high", "medium", "low"] as const;
export type IdeaPriority = (typeof IDEA_PRIORITIES)[number];
export const IDEA_PRIORITY_LABELS: Record<IdeaPriority, string> = { high: "Haute", medium: "Moyenne", low: "Basse" };

/** Nouvelle, transformée en tâche, ou écartée (une idée écartée n'est plus reproposée). */
export const IDEA_STATUSES = ["NEW", "TASKED", "DISMISSED"] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];
export const IDEA_STATUS_LABELS: Record<IdeaStatus, string> = { NEW: "Nouvelle", TASKED: "Transformée en tâche", DISMISSED: "Écartée" };

/** Règle des idées « Faire indexer la page … » (page importante exclue de l'index de Google) et titre de celle de l'accueil. */
export const INDEXATION_RULE = "indexation-excluded";
export const INDEXATION_HOME_TITLE = "Faire indexer la page d'accueil";

/**
 * Rang d'une idée dans une même priorité : 0 = indexation de l'accueil, 1 = indexation d'une autre page, 2 = toute autre idée.
 * Les idées d'indexation passent devant les autres (une page exclue ne reçoit aucune visite de Google).
 */
export function ideaIndexationRank(idea: { rule: string | null; title: string }): 0 | 1 | 2 {
  if (idea.rule !== INDEXATION_RULE) return 2;
  // Tous les titres de l'accueil (selon la cause) citent « la page d'accueil ».
  return idea.title.includes("la page d'accueil") ? 0 : 1;
}

/** Chiffres qui justifient une idée (`SeoIdea.rationale`) : valeurs simples, lisibles par un écran sans connaître la règle. */
export type IdeaRationaleValue = string | number | boolean | null;
export type IdeaRationale = Record<string, IdeaRationaleValue>;

const rationaleSchema = z.record(z.string().max(60), z.union([z.string().max(500), z.number().finite(), z.boolean(), z.null()]));

/** Lit `SeoIdea.rationale` sans jamais lever d'exception : un texte illisible donne un objet vide. */
export function parseIdeaRationale(raw: string | null | undefined): IdeaRationale {
  if (!raw) return {};
  try {
    const parsed = rationaleSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

/**
 * Clé de dédoublonnage d'une idée : site + règle + objet (page ou mot-clé). Relancer le calcul retrouve la même ligne au lieu
 * d'en créer une autre. `rule` est l'identifiant stable de la règle de calcul (« striking-distance », « low-ctr »…).
 * Minuscules, « : » encodé dans l'objet.
 */
export function ideaDedupKey(o: { siteId: string; rule: string; subject: string }): string {
  return `idea:${o.siteId}:${o.rule.trim().toLowerCase()}:${encodeURIComponent(o.subject.trim().toLowerCase())}`;
}

/** Effort estimé d'une idée : petit (diviseur 1), moyen (2) ou grand (4). */
export type OpportunityEffort = "small" | "medium" | "large";

/**
 * Décomposition du score d'opportunité : le score est calculé sur le gain brut (gain × valuePerResult ÷ effortDivisor) puis arrondi à 0,1.
 * `gainClicks` est arrondi à 0,1, sauf un gain positif inférieur à 0,05 qui reste non arrondi (il ne doit pas devenir 0).
 * `score` et `gainClicks` valent null quand le gain n'est pas estimable (« score non calculé »).
 */
export interface OpportunityBreakdown {
  score: number | null;
  /** Clics (ou résultats) supplémentaires estimés par mois. */
  gainClicks: number | null;
  valuePerResult: number;
  /** « goal » : objectif métier du site ; « default » : valeur 1, aucun objectif métier valorisé. */
  valueSource: "goal" | "default";
  currency: string | null;
  effort: OpportunityEffort;
  effortDivisor: number;
}

export interface SeoIdeaDto {
  id: string;
  siteId: string;
  type: IdeaType;
  source: IdeaSource;
  page: string | null;
  keyword: string | null;
  title: string;
  rationale: IdeaRationale;
  priority: IdeaPriority;
  status: IdeaStatus;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
  /**
   * Score d'opportunité affiché : celui de la décomposition recalculée à la lecture quand elle est disponible, sinon la valeur
   * enregistrée ; null = non calculé.
   */
  opportunityScore: number | null;
  /** Décomposition recalculée à la lecture ; null quand elle n'est pas disponible. */
  opportunity: OpportunityBreakdown | null;
  /** Règle de calcul de l'idée (lue dans la clé de dédoublonnage), null si inconnue. */
  rule: string | null;
  /** Adresse absolue de la page de l'idée ; null sans page ou si le domaine du site est inconnu. */
  pageUrl: string | null;
  /**
   * Idées d'audit seulement : ce qui a réellement servi à fixer la priorité (impressions Search Console ou gravité seule), lu à la
   * lecture sans rien changer à la priorité ni au tri. Absent hors audit et pour les données de démonstration anciennes.
   */
  auditPriorityBasis?: AuditPriorityBasis | null;
  /**
   * Idée « transformée en tâche » : identifiant de la tâche qui la porte (lien « Voir la tâche »). Null ou absent : pas de tâche
   * retrouvée. Calculé à la lecture, aucune colonne.
   */
  taskId?: string | null;
}

/**
 * Adresse absolue d'une page : telle quelle si elle commence par http:// ou https://, sinon « https:// » + domaine du site +
 * chemin (avec « / » initial). Null sans page ou sans domaine (pour un chemin relatif).
 */
export function absolutePageUrl(page: string | null | undefined, domain: string | null | undefined): string | null {
  const p = page?.trim();
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p;
  const d = domain?.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/+$/, "");
  if (!d) return null;
  return `https://${d}${p.startsWith("/") ? p : `/${p}`}`;
}

/** Écarter une idée, ou la rétablir. « Transformée en tâche » n'est posé que par la conversion, jamais à la main. */
export const ideaStatusUpdateSchema = z.strictObject({ status: z.enum(["NEW", "DISMISSED"], { error: "Statut inconnu." }) });
export type IdeaStatusUpdate = z.infer<typeof ideaStatusUpdateSchema>;

/** Filtres de la liste d'idées (paramètres d'URL) ; une valeur absente ne filtre pas. */
export const ideaListQuerySchema = z.strictObject({
  type: z.enum(IDEA_TYPES).optional(),
  status: z.enum(IDEA_STATUSES).optional(),
  priority: z.enum(IDEA_PRIORITIES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type IdeaListQuery = z.infer<typeof ideaListQuerySchema>;

// ─────────────────────────────────────────────────────────────
// Tâches
// ─────────────────────────────────────────────────────────────

/** Les 7 types d'idée, ou « autre » pour une saisie libre. */
export const TASK_TYPES = [...IDEA_TYPES, "other"] as const;
export type TaskType = (typeof TASK_TYPES)[number];
export const TASK_TYPE_LABELS: Record<TaskType, string> = { ...IDEA_TYPE_LABELS, other: "Autre" };

export const TASK_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = { LOW: "Basse", NORMAL: "Normale", HIGH: "Haute", URGENT: "Urgente" };

export const TASK_STATUSES = ["TODO", "DOING", "DONE"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = { TODO: "À faire", DOING: "En cours", DONE: "Fait" };

/** D'où naît une tâche : une idée, un problème d'audit, une alerte, ou une saisie libre. */
export const TASK_SOURCE_KINDS = ["idea", "audit_issue", "alert", "manual"] as const;
export type TaskSourceKind = (typeof TASK_SOURCE_KINDS)[number];
export const TASK_SOURCE_KIND_LABELS: Record<TaskSourceKind, string> = {
  idea: "Idée du plan d'actions",
  audit_issue: "Problème d'audit",
  alert: "Alerte",
  manual: "Saisie libre",
};

export interface SeoTaskDto {
  id: string;
  siteId: string;
  title: string;
  description: string | null;
  type: TaskType;
  /** Texte libre (l'application n'a qu'un utilisateur). */
  assignee: string | null;
  /** AAAA-MM-JJ, jour calendaire sans fuseau. */
  dueDate: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  completedAt: string | null;
  sourceKind: TaskSourceKind;
  sourceId: string | null;
  page: string | null;
  keyword: string | null;
  createdAt: string;
  updatedAt: string;
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Texte trop long (${max} caractères au plus).`)
    .transform((t) => (t === "" ? null : t))
    .nullable()
    .optional();

const isoDay = z
  .string()
  .refine(isIsoDate, "Date invalide (AAAA-MM-JJ attendu).")
  .nullable()
  .optional();

/** Champs d'une tâche, sans valeur par défaut (la création en ajoute, la mise à jour n'en veut pas). */
const taskFields = {
  title: z.string().trim().min(1, "Le titre est obligatoire.").max(200, "Le titre est trop long (200 caractères au plus)."),
  description: optionalText(5000),
  type: z.enum(TASK_TYPES, { error: "Type inconnu." }),
  assignee: optionalText(80),
  dueDate: isoDay,
  priority: z.enum(TASK_PRIORITIES, { error: "Priorité inconnue." }),
  status: z.enum(TASK_STATUSES, { error: "Statut inconnu." }),
  sourceKind: z.enum(TASK_SOURCE_KINDS, { error: "Origine inconnue." }),
  sourceId: optionalText(100),
  page: optionalText(2000),
  keyword: optionalText(300),
};

/** Création d'une tâche : seul le titre est obligatoire (autre type, priorité normale, à faire, saisie libre). */
export const taskCreateSchema = z.strictObject({
  ...taskFields,
  type: taskFields.type.default("other"),
  priority: taskFields.priority.default("NORMAL"),
  status: taskFields.status.default("TODO"),
  sourceKind: taskFields.sourceKind.default("manual"),
});
export type TaskCreate = z.infer<typeof taskCreateSchema>;

/** Mise à jour partielle (au moins un champ). L'origine (sourceKind, sourceId) n'est pas modifiable. */
export const taskUpdateSchema = z
  .strictObject({
    title: taskFields.title,
    description: taskFields.description,
    type: taskFields.type,
    assignee: taskFields.assignee,
    dueDate: taskFields.dueDate,
    priority: taskFields.priority,
    status: taskFields.status,
    page: taskFields.page,
    keyword: taskFields.keyword,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Aucune modification à enregistrer." });
export type TaskUpdate = z.infer<typeof taskUpdateSchema>;

/** Filtres de la liste de tâches (paramètres d'URL). */
export const taskListQuerySchema = z.strictObject({
  status: z.enum(TASK_STATUSES).optional(),
  type: z.enum(TASK_TYPES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

/** Conversion d'une idée : réglages facultatifs ajoutés par l'utilisateur au moment de créer la tâche. */
export const ideaToTaskSchema = z.strictObject({
  assignee: taskFields.assignee,
  dueDate: taskFields.dueDate,
  priority: taskFields.priority.optional(),
});
export type IdeaToTask = z.infer<typeof ideaToTaskSchema>;

const IDEA_TO_TASK_PRIORITY: Record<IdeaPriority, TaskPriority> = { high: "HIGH", medium: "NORMAL", low: "LOW" };

/** Nombre maximal de pages recopiées d'une idée dans la tâche. */
export const TASK_PAGES_MAX = 10;
/** Clés de justification qui listent des adresses de pages (séparées par « ; » ou une ligne chacune). */
const PAGE_LIST_KEYS = ["pages_exemples", "exemples"] as const;
const PAGE_KEY_PATTERN = /^page_(\d+)$/;

function asAddress(raw: string): string | null {
  const first = raw.trim().split(/\s+/)[0] ?? "";
  return /^(https?:\/\/|\/)\S*$/i.test(first) ? first : null;
}

/**
 * Pages concernées par une idée : sa page, les adresses listées dans sa justification (exemples d'un contrôle d'audit, pages
 * orphelines ou cassées, pages en concurrence : « page_1 », « page_2 »…). Seules les adresses (http, https ou chemin commençant
 * par « / ») sont gardées ; sans doublon (« / » final ignoré), `TASK_PAGES_MAX` au plus, dans l'ordre de l'idée.
 */
export function ideaConcernedPages(idea: { page?: string | null; pageUrl?: string | null; rationale?: IdeaRationale | null }): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string | null | undefined) => {
    const address = raw ? asAddress(raw) : null;
    if (!address) return;
    const key = address.replace(/\/+$/, "").toLowerCase() || "/";
    if (seen.has(key)) return;
    seen.add(key);
    out.push(address);
  };
  add(idea.pageUrl ?? idea.page);
  const rationale = idea.rationale ?? {};
  for (const key of PAGE_LIST_KEYS) {
    const value = rationale[key];
    if (typeof value === "string") for (const part of value.split(/\s*;\s*|\n/)) add(part);
  }
  for (const key of Object.keys(rationale).filter((k) => PAGE_KEY_PATTERN.test(k)).sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))) {
    const value = rationale[key];
    if (typeof value === "string") add(value);
  }
  return out.slice(0, TASK_PAGES_MAX);
}

/** Texte « Pages concernées » d'une tâche (une adresse par ligne) ; null sans page. */
export function concernedPagesText(pages: readonly string[]): string | null {
  const list = pages.slice(0, TASK_PAGES_MAX);
  return list.length > 0 ? `Pages concernées :\n${list.map((p) => `- ${p}`).join("\n")}` : null;
}

/**
 * Tâche à créer pour une idée. Reprend le titre, le type, la page et le mot-clé de l'idée ; la priorité se déduit de celle de
 * l'idée (haute → haute, moyenne → normale, basse → basse) sauf choix contraire. L'appelant passe ensuite l'idée à « TASKED ».
 */
export function taskFromIdea(
  idea: Pick<SeoIdeaDto, "id" | "type" | "title" | "page" | "keyword" | "priority"> & Partial<Pick<SeoIdeaDto, "rationale" | "pageUrl">>,
  options: IdeaToTask = {},
): TaskCreate {
  return {
    title: idea.title.trim().slice(0, 200) || "Idée du plan d'actions",
    // Les pages concernées de l'idée sont recopiées dans le détail de la tâche (la tâche n'a qu'une colonne « page »).
    description: concernedPagesText(ideaConcernedPages(idea)),
    type: idea.type,
    assignee: options.assignee ?? null,
    dueDate: options.dueDate ?? null,
    priority: options.priority ?? IDEA_TO_TASK_PRIORITY[idea.priority],
    status: "TODO",
    sourceKind: "idea",
    sourceId: idea.id,
    page: idea.page,
    keyword: idea.keyword,
  };
}

const ALERT_TO_TASK_PRIORITY = { info: "LOW", warning: "NORMAL", critical: "URGENT" } as const;

/** Tâche à créer pour une alerte SEO : titre de l'alerte, priorité déduite de sa sévérité (critique → urgente). */
export function taskFromAlert(alert: { id: string; title: string; severity: "info" | "warning" | "critical"; subject: string }): TaskCreate {
  return {
    title: alert.title.trim().slice(0, 200) || "Alerte SEO",
    description: null,
    type: "other",
    assignee: null,
    dueDate: null,
    priority: ALERT_TO_TASK_PRIORITY[alert.severity],
    status: "TODO",
    sourceKind: "alert",
    sourceId: alert.id,
    page: null,
    keyword: null,
  };
}

/**
 * `completedAt` après un changement de statut : posé au passage à « Fait » (instant `now`), retiré si la tâche est rouverte,
 * conservé sinon (une tâche déjà faite qu'on enregistre à nouveau garde sa date de réalisation).
 */
export function nextCompletedAt(o: { from: TaskStatus; to: TaskStatus; completedAt: string | null; now: Date }): string | null {
  if (o.to === "DONE") return o.from === "DONE" && o.completedAt ? o.completedAt : o.now.toISOString();
  return null;
}

/** Une tâche est en retard quand elle n'est pas faite et que son échéance est antérieure à `today` (AAAA-MM-JJ). */
export function isTaskOverdue(task: Pick<SeoTaskDto, "status" | "dueDate">, today: string): boolean {
  return task.status !== "DONE" && task.dueDate !== null && task.dueDate < today;
}

/** Veille de l'échéance : l'échéance tombe le lendemain de `today` (AAAA-MM-JJ, jour calendaire). */
export function isTaskDueTomorrow(task: Pick<SeoTaskDto, "status" | "dueDate">, today: string): boolean {
  if (task.status === "DONE" || !task.dueDate || !isIsoDate(today)) return false;
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return task.dueDate === tomorrow;
}

// ─────────────────────────────────────────────────────────────
// Marqueurs sur les courbes
// ─────────────────────────────────────────────────────────────

/**
 * Marqueur de réalisation affiché sur les courbes du site (vue d'ensemble, positions, trafic) à la date où une tâche est faite.
 * Compatible avec la propriété `markers` de `TrendChart` ({ date, label }) : `taskId` sert au lien vers la tâche.
 */
export interface TaskMarker {
  /** AAAA-MM-JJ (jour UTC de `completedAt`). */
  date: string;
  label: string;
  taskId: string;
}

const MARKER_LABEL_MAX = 60;

/** Marqueur d'une tâche faite ; null si elle ne l'est pas ou n'a pas de date de réalisation lisible. */
export function taskMarker(task: Pick<SeoTaskDto, "id" | "title" | "status" | "completedAt">): TaskMarker | null {
  if (task.status !== "DONE" || !task.completedAt) return null;
  const date = task.completedAt.slice(0, 10);
  if (!isIsoDate(date)) return null;
  const title = task.title.trim();
  const label = title.length > MARKER_LABEL_MAX ? `${title.slice(0, MARKER_LABEL_MAX - 1)}…` : title;
  return { date, label: label || "Tâche réalisée", taskId: task.id };
}

/** Marqueurs des tâches faites dans l'intervalle [from, to] (bornes incluses), triés par date puis par titre. */
export function taskMarkers(
  tasks: readonly Pick<SeoTaskDto, "id" | "title" | "status" | "completedAt">[],
  range?: { from: string; to: string },
): TaskMarker[] {
  const out: TaskMarker[] = [];
  for (const t of tasks) {
    const m = taskMarker(t);
    if (!m) continue;
    if (range && (m.date < range.from || m.date > range.to)) continue;
    out.push(m);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label, "fr"));
}
