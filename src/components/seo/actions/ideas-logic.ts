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
  type IdeaStatus,
  type IdeaToTask,
  type IdeaType,
  type SeoIdeaDto,
  type TaskPriority,
} from "@/lib/seo/actions/types";
import type { AuditPriorityBasis } from "@/lib/seo/actions/audit-priority-basis";
import { EFFORT_LABELS, NO_TRAFFIC_RULES } from "@/lib/seo/actions/opportunity";
import { describeRationale } from "@/lib/seo/actions/rationale-labels";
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

/** Un couple libellé / valeur lisible (libellés et unités : `RATIONALE_LABELS` du moteur). */
export interface RationaleRow {
  key: string;
  label: string;
  value: string;
}

/** Couples libellé / valeur lisibles, dans l'ordre des clés reçues. */
export function rationaleRows(rationale: IdeaRationale | null | undefined): RationaleRow[] {
  return rationale ? describeRationale(rationale) : [];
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

/**
 * Priorité haute d'abord ; dans une même priorité, score d'opportunité décroissant (les idées sans score calculé en dernier),
 * puis les plus récentes ; l'identifiant départage.
 */
export function sortIdeas(ideas: readonly SeoIdeaDto[]): SeoIdeaDto[] {
  return [...ideas].sort((a, b) => {
    const byPriority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (byPriority !== 0) return byPriority;
    const sa = a.opportunityScore ?? null;
    const sb = b.opportunityScore ?? null;
    if (sa !== sb) {
      if (sa === null) return 1;
      if (sb === null) return -1;
      return sb - sa;
    }
    return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
  });
}

// ─────────────────────────────────────────────────────────────
// Score d'opportunité
// ─────────────────────────────────────────────────────────────

const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

/** « 42 », « 0,5 » : nombre à 1 décimale au plus, format français. */
export function formatScore(n: number): string {
  return nf.format(n);
}

const AUDIT_NO_GAIN_RULES: readonly string[] = ["audit-issue", "orphan-pages", "weakly-linked", "broken-internal-links"];
const CONTENT_NO_GAIN_RULES: readonly string[] = ["low-content-score", "missing-topics"];

/** Texte principal d'une idée sans gain chiffré (règle de NO_TRAFFIC_RULES) ; null pour les autres. */
function noGainText(rule: string | null | undefined): string | null {
  if (!rule || !NO_TRAFFIC_RULES.includes(rule)) return null;
  if (AUDIT_NO_GAIN_RULES.includes(rule)) return "Gain non chiffré (correctif technique)";
  if (CONTENT_NO_GAIN_RULES.includes(rule)) return "Gain non chiffré (amélioration du contenu)";
  return null;
}

/**
 * Phrase de priorité d'une idée d'audit selon ce qui a réellement servi. Base inconnue (idée ancienne dont la justification ne le
 * dit pas) : phrase « gravité seule », sans rien affirmer sur Search Console.
 */
function auditPriorityDetail(basis: AuditPriorityBasis | null | undefined): string {
  if (basis === "impressions") return "La priorité vient de la gravité du problème et des impressions Search Console des pages concernées.";
  if (basis === "severity-custom") return "La priorité vient de la gravité du problème : pour un contrôle personnalisé, les impressions ne sont pas prises en compte.";
  if (basis === "severity-visibility") return "La priorité vient de la gravité du problème : ce défaut empêche la page d'apparaître dans Google, ses impressions ne sont donc pas prises en compte.";
  if (basis === "severity-no-impressions") return "La priorité vient de la gravité du problème. Les impressions Search Console ne sont pas disponibles pour ce contrôle.";
  return "La priorité vient de la gravité du problème.";
}

/** Explication de la priorité d'une idée sans gain chiffré ; null pour les autres règles. */
function noGainDetail(rule: string | null | undefined, basis?: AuditPriorityBasis | null): string | null {
  if (rule === "audit-issue") return auditPriorityDetail(basis);
  if (rule === "orphan-pages" || rule === "weakly-linked" || rule === "broken-internal-links") return "La priorité vient du nombre de pages et de liens concernés.";
  if (rule === "low-content-score" || rule === "missing-topics") return "La priorité vient de la note du contenu ou du nombre de sujets manquants.";
  return null;
}

/** « Score d'opportunité : 42 » ; « Gain non chiffré (…) » pour les idées sans gain ; « Score non calculé » sans score. */
export function opportunityScoreText(idea: Pick<SeoIdeaDto, "opportunityScore"> & { rule?: string | null }): string {
  const noGain = noGainText(idea.rule);
  if (noGain) return noGain;
  const s = idea.opportunityScore;
  return s === null || s === undefined || !Number.isFinite(s) ? "Score non calculé" : `Score d'opportunité : ${formatScore(s)}`;
}

/**
 * Décomposition lisible du score, par exemple « ≈ 120 clics par mois gagnables × valeur 1 (aucun objectif métier) ÷ effort moyen (2) ».
 * Null quand la décomposition n'est pas disponible.
 */
export function opportunityBreakdownText(idea: Pick<SeoIdeaDto, "opportunity"> & { rule?: string | null; auditPriorityBasis?: AuditPriorityBasis | null }): string | null {
  const o = idea.opportunity;
  if (!o) return null;
  const effort = `effort ${EFFORT_LABELS[o.effort]} (${o.effortDivisor})`;
  const value =
    o.valueSource === "goal"
      ? `valeur ${formatScore(o.valuePerResult)}${o.currency ? ` ${o.currency}` : ""} par résultat (objectif métier)`
      : `valeur ${formatScore(o.valuePerResult)} (aucun objectif métier)`;
  const detail = noGainDetail(idea.rule, idea.auditPriorityBasis);
  if (detail && !o.gainClicks) return `${detail} Pour mémoire, ${value} ; ${effort}.`;
  if (o.gainClicks === null) return `Gain non estimable avec les chiffres disponibles ; ${value} ; ${effort}.`;
  if (o.gainClicks === 0) return `Aucun gain de clics estimable pour cette idée ; ${value} ; ${effort}.`;
  const clicks = Math.round(o.gainClicks);
  const unit = clicks > 1 ? "clics" : "clic";
  return `≈ ${formatScore(clicks)} ${unit} par mois gagnables × ${value} ÷ ${effort}`;
}

/** Règle des idées « mot-clé suivi sans document » : avec une page cible, l'action utile est d'optimiser cette page. */
const OPTIMIZE_RULE = "tracked-keyword-without-document";

/**
 * Lien « Optimiser cette page » vers l'écran d'optimisation de la rédaction, avec l'adresse et le mot-clé préremplis
 * (`?url=…&motcle=…`). Null hors de la règle, ou sans adresse de page, ou sans mot-clé.
 */
export function optimizeHref(idea: Pick<SeoIdeaDto, "siteId" | "rule" | "pageUrl" | "keyword">): string | null {
  const url = idea.pageUrl?.trim();
  const keyword = idea.keyword?.trim();
  if (idea.rule !== OPTIMIZE_RULE || !url || !keyword) return null;
  return `/seo/${encodeURIComponent(idea.siteId)}/redaction/optimiser?url=${encodeURIComponent(url)}&motcle=${encodeURIComponent(keyword)}`;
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
