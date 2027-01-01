/**
 * Logique pure de l'onglet « Idées » : justification chiffrée lisible, priorités, filtres, compteurs, tri,
 * date relative et validation du formulaire de création de tâche.
 */
import {
  IDEA_PRIORITY_LABELS,
  IDEA_TYPES,
  ideaIndexationRank,
  ideaToTaskSchema,
  taskFromIdea,
  type IdeaPriority,
  type IdeaRationale,
  type IdeaStatus,
  type OpportunityBreakdown,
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
// Priorité
// ─────────────────────────────────────────────────────────────

/** Variante de `Badge` par priorité ; le mot (et une icône) accompagne toujours la couleur. */
export const IDEA_PRIORITY_VARIANTS: Record<IdeaPriority, "urgent" | "secondary" | "outline"> = {
  high: "urgent",
  medium: "secondary",
  low: "outline",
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

/** Clés de justification qui expriment un gain de clics (calculé par le générateur, avec la courbe du marché sur 28 jours). */
const GAIN_KEYS: readonly string[] = ["gain_clics_estime", "clics_manquants"];
const GAIN_LABEL = "Gain de clics estimé";

/**
 * Libellés explicites des chiffres du générateur que la décomposition ne porte pas : ils sont calculés avec la courbe de clics
 * moyenne du marché, pas avec celle du site. On ne les recalcule pas, on dit d'où ils viennent.
 */
const MARKET_LABELS: Record<string, string> = {
  ctr_attendu_pct: "Taux de clic moyen du marché à cette position",
  ratio_pct: "Taux de clic actuel, en % du taux moyen du marché",
};

const LESS_THAN_ONE_CLICK = "< 1 clic par mois";

/**
 * Couples libellé / valeur lisibles, dans l'ordre des clés reçues.
 * Avec `opportunity` : une seule ligne de gain, portant le chiffre du calcul commun (retirée si ce gain est nul ou inconnu), et les
 * taux « attendus » du générateur renommés « du marché » ; sans `opportunity`, la justification est affichée telle quelle.
 */
export function rationaleRows(rationale: IdeaRationale | null | undefined, opportunity?: OpportunityBreakdown | null): RationaleRow[] {
  const rows = rationale ? describeRationale(rationale) : [];
  if (opportunity === undefined) return rows;
  // Le chiffre du générateur (autre courbe, autre période) ne doit jamais contredire le calcul commun affiché au-dessus.
  const common = opportunity?.gainClicks ?? 0;
  const out: RationaleRow[] = [];
  let gainDone = false;
  for (const r of rows) {
    if (GAIN_KEYS.includes(r.key)) {
      if (common > 0 && !gainDone) out.push({ key: "gain_clics_estime", label: GAIN_LABEL, value: gainClicksText(common) });
      gainDone = true;
    } else if (MARKET_LABELS[r.key]) out.push({ ...r, label: MARKET_LABELS[r.key] });
    else out.push(r);
  }
  return out;
}

/** « ≈ 82 clics par mois » : gain commun arrondi à l'entier, « clic » au singulier ; « < 1 clic par mois » sous 0,5. */
function gainClicksText(gainClicks: number): string {
  const clicks = Math.round(gainClicks);
  if (clicks < 1) return LESS_THAN_ONE_CLICK;
  return `≈ ${formatScore(clicks)} ${clicks > 1 ? "clics" : "clic"} par mois`;
}

/** Chiffres gardés visibles sur la carte, par ordre d'intérêt ; le reste se déplie. */
const KEY_FIGURES: readonly string[] = ["gain_clics_estime", "clics_manquants", "position_moyenne", "position_actuelle", "impressions", "clics"];
const LONG_VALUE = 32;

/** Une valeur trop longue pour tenir à côté de son libellé (liste de mots-clés, adresses). */
export function isLongValue(row: RationaleRow): boolean {
  return row.value.length > LONG_VALUE;
}

/**
 * Sépare les chiffres d'une idée : 4 au plus restent visibles (gain, position, impressions, clics), complétés jusqu'à 3 par les
 * premiers chiffres courts quand ceux-là manquent. `rest` reçoit tous les autres : aucune ligne n'est perdue.
 */
export function splitRationaleRows(rows: readonly RationaleRow[]): { main: RationaleRow[]; rest: RationaleRow[] } {
  const rank = (r: RationaleRow) => KEY_FIGURES.indexOf(r.key);
  const main = rows.filter((r) => rank(r) >= 0 && !isLongValue(r)).sort((a, b) => rank(a) - rank(b)).slice(0, 4);
  for (const r of rows) {
    if (main.length >= 3) break;
    if (!main.includes(r) && !isLongValue(r)) main.push(r);
  }
  return { main, rest: rows.filter((r) => !main.includes(r)) };
}

/** Nombre d'idées affichées d'un coup. */
export const IDEAS_PAGE = 20;

/** « 20 sur 112 idées » ; « 1 sur 1 idée ». */
export function ideasShownText(visible: number, total: number): string {
  return `${visible} sur ${total} idée${total > 1 ? "s" : ""}`;
}

/** « Afficher 20 idées de plus » (ou le reste, s'il y en a moins) ; null quand tout est affiché. */
export function moreIdeasLabel(visible: number, total: number): string | null {
  const n = Math.min(IDEAS_PAGE, total - visible);
  return n > 0 ? `Afficher ${n} idée${n > 1 ? "s" : ""} de plus` : null;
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
    const byIndexation = ideaIndexationRank(a) - ideaIndexationRank(b);
    if (byIndexation !== 0) return byIndexation;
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

type ReasonInput = {
  opportunityScore?: number | null;
  rule?: string | null;
  rationale?: IdeaRationale | null;
  opportunity?: OpportunityBreakdown | null;
};

function numOf(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const FALLBACK_REASON = "aucun gain de clics chiffrable avec les chiffres disponibles";

/**
 * Raison courte et vraie pour laquelle le gain commun vaut 0 sur une règle qui a des chiffres de trafic ; null sinon (règle sans
 * chiffre de trafic, gain positif ou inconnu). Chaque raison n'est affirmée que si la justification la confirme.
 */
export function noComputableGainReason(idea: ReasonInput): string | null {
  const rule = idea.rule;
  if (!rule || NO_TRAFFIC_RULES.includes(rule)) return null;
  const zero = idea.opportunity ? idea.opportunity.gainClicks === 0 : idea.opportunityScore === 0;
  if (!zero) return null;
  const r = idea.rationale ?? {};
  const impressions = numOf(r.impressions);
  switch (rule) {
    case "striking-distance":
      if (impressions !== null && impressions > 0) return "d'après la courbe de clics, le taux de clics actuel atteint déjà celui attendu à la position visée";
      break;
    case "low-ctr":
      if (impressions !== null && impressions > 0) return "d'après la courbe de clics de votre site, le taux de clics actuel atteint déjà celui attendu à cette position";
      break;
    case "cannibalization": {
      const position = numOf(r.position_moyenne);
      if (position !== null && Math.round(position) <= 1) return "la page est déjà en première position";
      if (position !== null && impressions !== null && impressions > 0) return "monter de deux places n'augmente pas le taux de clics attendu";
      break;
    }
    case "tracked-keyword-without-document": {
      const volume = numOf(r.volume_mensuel);
      const position = numOf(r.position_actuelle);
      if (volume !== null && volume > 0 && position !== null && Math.round(position) === 1) return "la page est déjà en première position";
      if (volume === 0) return "aucune recherche mensuelle connue pour ce mot-clé";
      // Volume > 0 et position autre que 1 : seul un écart de courbe nul ou négatif donne un gain nul (voir estimateGainClicks).
      if (volume !== null && volume > 0) return "d'après la courbe de clics, la position visée ne rapporte pas plus de clics que la position actuelle";
      break;
    }
    case "low-engagement": {
      const page = numOf(r.taux_conversion_page_pct);
      const site = numOf(r.taux_conversion_site_pct);
      if (page !== null && site !== null && page >= site) return "la page convertit déjà au moins aussi bien que le site";
      break;
    }
    case "serp-feature-gap":
      if (numOf(r.volume_cumule) === 0) return "aucune recherche connue pour ces mots-clés";
      break;
  }
  return FALLBACK_REASON;
}

/**
 * « Score d'opportunité : 42 » ; « Gain non chiffré (…) » pour les idées sans gain ou de gain nul ; « Score non calculé » sans score.
 * Jamais « Score d'opportunité : 0 » sec.
 */
export function opportunityScoreText(idea: ReasonInput): string {
  const noGain = noGainText(idea.rule);
  if (noGain) return noGain;
  const reason = noComputableGainReason(idea);
  if (reason) return `Gain non chiffré (${reason})`;
  const s = idea.opportunityScore;
  if (s === null || s === undefined || !Number.isFinite(s)) return "Score non calculé";
  if (s === 0 && (idea.opportunity?.gainClicks ?? 0) > 0) return "Score d'opportunité : moins de 0,1";
  return `Score d'opportunité : ${formatScore(s)}`;
}

/**
 * Décomposition lisible du score, par exemple « ≈ 120 clics par mois gagnables × valeur 1 (aucun objectif métier) ÷ effort moyen (2) ».
 * Null quand la décomposition n'est pas disponible.
 */
export function opportunityBreakdownText(
  idea: Pick<SeoIdeaDto, "opportunity"> & { rule?: string | null; auditPriorityBasis?: AuditPriorityBasis | null; rationale?: IdeaRationale | null; opportunityScore?: number | null },
): string | null {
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
  if (o.gainClicks === 0) {
    const reason = noComputableGainReason(idea);
    if (reason) return `Gain non chiffré : ${reason}. Pour mémoire, ${value} ; ${effort}.`;
    return `Aucun gain de clics estimable pour cette idée ; ${value} ; ${effort}.`;
  }
  const clicks = Math.round(o.gainClicks);
  if (clicks < 1) return `${LESS_THAN_ONE_CLICK} gagnable × ${value} ÷ ${effort}`;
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
