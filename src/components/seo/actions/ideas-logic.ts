/**
 * Logique pure de l'onglet « Idées » : justification chiffrée lisible, couleurs des types, filtres, compteurs, tri,
 * date relative et validation du formulaire de création de tâche.
 */
import {
  IDEA_PRIORITY_LABELS,
  IDEA_TYPES,
  ideaToTaskSchema,
  taskFromIdea,
  type IdeaPriority,
  type IdeaRationale,
  type IdeaRationaleValue,
  type IdeaStatus,
  type IdeaToTask,
  type IdeaType,
  type SeoIdeaDto,
  type TaskPriority,
} from "@/lib/seo/actions/types";
import { DASH, formatCount, formatDecimal, formatPercent, formatPosition } from "@/components/seo/ui/format";
import type { IdeasFilter } from "./api-types";

// ─────────────────────────────────────────────────────────────
// Couleurs des types (thème sombre ; le libellé accompagne toujours la pastille)
// ─────────────────────────────────────────────────────────────

export const IDEA_TYPE_STYLES: Record<IdeaType, string> = {
  strategy: "bg-violet-500/15 text-violet-300 border-violet-500/30",
  content: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  semantic: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  technical: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  ux: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  serp_features: "bg-cyan-500/15 text-cyan-300 border-cyan-500/30",
  links: "bg-lime-500/15 text-lime-300 border-lime-500/30",
};

/** Style de la priorité : texte seul, la couleur n'est qu'un renfort. */
export const IDEA_PRIORITY_CLASSES: Record<IdeaPriority, string> = {
  high: "text-urgent",
  medium: "text-foreground",
  low: "text-muted-foreground",
};

export function ideaPriorityText(priority: IdeaPriority): string {
  return `Priorité ${IDEA_PRIORITY_LABELS[priority].toLowerCase()}`;
}

// ─────────────────────────────────────────────────────────────
// Justification chiffrée
// ─────────────────────────────────────────────────────────────

type RowKind = "count" | "position" | "percent" | "text";
const KNOWN_ROWS: Record<string, { label: string; kind: RowKind }> = {
  position: { label: "Position moyenne", kind: "position" },
  impressions: { label: "Impressions", kind: "count" },
  clicks: { label: "Clics", kind: "count" },
  ctr: { label: "Taux de clic (CTR)", kind: "percent" },
  expectedCtr: { label: "Taux de clic attendu", kind: "percent" },
  pages: { label: "Pages concernées", kind: "count" },
  severity: { label: "Gravité", kind: "text" },
  score: { label: "Score de contenu", kind: "count" },
  missingTopics: { label: "Sujets manquants", kind: "count" },
  sessions: { label: "Sessions", kind: "count" },
  engagementRate: { label: "Taux d'engagement", kind: "percent" },
  bounceRate: { label: "Taux de rebond", kind: "percent" },
  features: { label: "Éléments repérés", kind: "text" },
  referringDomains: { label: "Domaines référents", kind: "count" },
  wordCount: { label: "Nombre de mots", kind: "count" },
  keywords: { label: "Mots-clés concernés", kind: "count" },
};

const SEVERITY_TEXT: Record<string, string> = {
  critical: "Critique",
  warning: "À surveiller",
  info: "Information",
  high: "Élevée",
  medium: "Moyenne",
  low: "Faible",
};

/** « bounceRate » ou « bounce_rate » → « Bounce rate » : repli lisible pour une clé inconnue. */
export function humanizeKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : DASH;
}

/** Un taux est une fraction (0,035) ; une valeur supérieure à 1 est déjà un pourcentage (3,5). */
function percentText(n: number): string {
  return formatPercent(Math.abs(n) > 1 ? n / 100 : n, 1);
}

function formatValue(key: string, kind: RowKind | null, value: IdeaRationaleValue): string {
  if (value === null) return DASH;
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (typeof value === "string") return key === "severity" ? (SEVERITY_TEXT[value] ?? value) : value;
  switch (kind) {
    case "position":
      return formatPosition(value, 1);
    case "percent":
      return percentText(value);
    case "count":
      return formatCount(value);
    default:
      return Number.isInteger(value) ? formatCount(value) : formatDecimal(value, 1);
  }
}

export interface RationaleRow {
  key: string;
  label: string;
  value: string;
}

/** Couples libellé / valeur lisibles, dans l'ordre des clés reçues. */
export function rationaleRows(rationale: IdeaRationale | null | undefined): RationaleRow[] {
  if (!rationale) return [];
  return Object.entries(rationale).map(([key, value]) => {
    const known = Object.hasOwn(KNOWN_ROWS, key) ? KNOWN_ROWS[key] : null;
    return { key, label: known?.label ?? humanizeKey(key), value: formatValue(key, known?.kind ?? null, value) };
  });
}

// ─────────────────────────────────────────────────────────────
// Filtres, compteurs, tri
// ─────────────────────────────────────────────────────────────

export type IdeaStatusChoice = IdeaStatus | "ALL";
export const IDEA_STATUS_CHOICES: readonly { value: IdeaStatusChoice; label: string }[] = [
  { value: "NEW", label: "Nouvelles" },
  { value: "TASKED", label: "Transformées en tâche" },
  { value: "DISMISSED", label: "Écartées" },
  { value: "ALL", label: "Toutes" },
];

export interface IdeasFilterState {
  type: IdeaType | "all";
  priority: IdeaPriority | "all";
  status: IdeaStatusChoice;
}
export const DEFAULT_IDEAS_FILTER: IdeasFilterState = { type: "all", priority: "all", status: "NEW" };

/** Filtre envoyé à l'accès : le type reste local pour que les compteurs par type portent sur toute la liste reçue. */
export function toApiFilter(state: IdeasFilterState): IdeasFilter {
  const f: IdeasFilter = {};
  if (state.priority !== "all") f.priority = state.priority;
  if (state.status !== "ALL") f.status = state.status;
  return f;
}

const PRIORITY_RANK: Record<IdeaPriority, number> = { high: 0, medium: 1, low: 2 };

/** Priorité haute d'abord, puis les plus récentes ; l'identifiant départage. */
export function sortIdeas(ideas: readonly SeoIdeaDto[]): SeoIdeaDto[] {
  return [...ideas].sort(
    (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
  );
}

export function matchesStatus(idea: Pick<SeoIdeaDto, "status">, status: IdeaStatusChoice): boolean {
  return status === "ALL" || idea.status === status;
}

/** Applique les trois filtres à une liste. */
export function filterIdeas(ideas: readonly SeoIdeaDto[], state: IdeasFilterState): SeoIdeaDto[] {
  return ideas.filter(
    (i) =>
      (state.type === "all" || i.type === state.type) &&
      (state.priority === "all" || i.priority === state.priority) &&
      matchesStatus(i, state.status),
  );
}

export function countByType(ideas: readonly Pick<SeoIdeaDto, "type">[]): Record<IdeaType, number> {
  const out = Object.fromEntries(IDEA_TYPES.map((t) => [t, 0])) as Record<IdeaType, number>;
  for (const i of ideas) out[i.type] += 1;
  return out;
}

// ─────────────────────────────────────────────────────────────
// Date relative
// ─────────────────────────────────────────────────────────────

/** « jamais », « à l'instant », « il y a 5 minutes », « il y a 2 heures », « il y a 3 jours »… (`now` injecté). */
export function relativeRefreshLabel(iso: string | null, now: Date): string {
  if (!iso) return "jamais";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "jamais";
  const minutes = Math.floor((now.getTime() - t) / 60_000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} minute${minutes > 1 ? "s" : ""}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} heure${hours > 1 ? "s" : ""}`;
  const days = Math.floor(hours / 24);
  if (days < 60) return `il y a ${days} jour${days > 1 ? "s" : ""}`;
  return `il y a ${Math.floor(days / 30)} mois`;
}

// ─────────────────────────────────────────────────────────────
// Formulaire « Créer une tâche »
// ─────────────────────────────────────────────────────────────

export interface TaskFormValues {
  assignee: string;
  dueDate: string;
  priority: TaskPriority;
}

/** Priorité de tâche proposée d'après l'idée (haute → haute, moyenne → normale, basse → basse). */
export function suggestedTaskPriority(idea: Pick<SeoIdeaDto, "id" | "type" | "title" | "page" | "keyword" | "priority">): TaskPriority {
  return taskFromIdea(idea).priority;
}

export type TaskOptionsResult = { ok: true; options: IdeaToTask } | { ok: false; error: string };

/** Valide la saisie avec le schéma du contrat ; un champ vide est simplement omis. */
export function buildTaskOptions(values: TaskFormValues): TaskOptionsResult {
  const raw: Record<string, string> = { priority: values.priority };
  if (values.assignee.trim()) raw.assignee = values.assignee.trim();
  if (values.dueDate.trim()) raw.dueDate = values.dueDate.trim();
  const parsed = ideaToTaskSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Saisie invalide." };
  return { ok: true, options: parsed.data };
}
