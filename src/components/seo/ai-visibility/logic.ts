/**
 * Logique pure de l'écran « Visibilité IA » : libellés, mises en forme, progression, tri et filtre du tableau,
 * règles des boutons, validation de la saisie d'une invite. Aucun accès réseau ni DOM.
 */
import type { TrendSeries } from "@/lib/seo/types";
import { personaSchema, promptKey, promptTextSchema } from "@/lib/seo/ai-visibility/prompts";
import type { SuggestionTemplate } from "@/lib/seo/ai-visibility/prompt-generator";
import { modelLabel } from "@/lib/seo/ai-visibility/models";
import type {
  ImportPromptsResult,
  VisibilityHistoryPoint,
  VisibilityMatrixRow,
  VisibilityModelDto,
  VisibilityOverviewDto,
  VisibilityPromptDto,
  VisibilityRunDto,
  VisibilityRunState,
} from "@/lib/seo/ai-visibility/api-types";
import { effectiveSentiment } from "@/lib/seo/ai-visibility/brand-insights";
import { MAX_PROMPTS_PER_SITE, type MentionKind, type Sentiment } from "@/lib/seo/ai-visibility/types";
import { formatDollars } from "../writing/ai-settings-logic";
import { GENERIC_MESSAGE, plainMessage, questionWording } from "./masked-message";

export { formatDollars };

const NBSP = " ";

/** Interrogation d'un relevé en cours : toutes les 4 secondes, 75 fois au plus (5 minutes). */
export const POLL_INTERVAL_MS = 4000;
export const POLL_MAX_TRIES = 75;

/* ------------------------------ Libellés ------------------------------ */

const RUN_STATE_LABELS: Record<VisibilityRunState, string> = {
  RUNNING: "En cours",
  DONE: "Terminé",
  STOPPED: "Interrompu",
  FAILED: "En échec",
};

export function runStateLabel(state: VisibilityRunState): string {
  return RUN_STATE_LABELS[state] ?? "Inconnu";
}

const MENTION_LABELS: Record<MentionKind, string> = {
  source: "Cité dans les sources",
  text: "Cité dans le texte",
  both: "Cité dans les sources et dans le texte",
  none: "Non cité",
};

export function mentionLabel(kind: MentionKind): string {
  return MENTION_LABELS[kind] ?? MENTION_LABELS.none;
}

export type MatrixCellView = VisibilityMatrixRow["cells"][number];
export type CellState = MatrixCellView["state"];

const CELL_LABELS: Record<CellState, string> = {
  cited: "Cité",
  not_cited: "Non cité",
  failed: "Échec",
  pending: "En attente",
};

const FAILURE_REASON_MAX = 90;

/** Raison courte d'un échec : « modèle indisponible chez le fournisseur » (404) ou le motif connu, borné ; null si inconnue. */
export function failureReason(error: string | null | undefined): string | null {
  const text = (error ?? "").trim();
  if (!text) return null;
  if (/indisponible chez le fournisseur|HTTP 404/i.test(text)) return "modèle indisponible chez le fournisseur";
  const plain = plainMessage(text) ?? "";
  if (plain === GENERIC_MESSAGE) return null;
  const clean = plain.replace(/\s+/g, " ").replace(/[.\s]+$/, "");
  return clean.length > FAILURE_REASON_MAX ? `${clean.slice(0, FAILURE_REASON_MAX - 1)}…` : clean;
}

/** « Échec : <raison> » quand la raison est connue, « Échec » sinon. */
export function failureLabel(error: string | null | undefined): string {
  const reason = failureReason(error);
  return reason ? `Échec : ${reason}` : CELL_LABELS.failed;
}

export function cellStateLabel(state: CellState): string {
  return CELL_LABELS[state] ?? CELL_LABELS.pending;
}

/** Rang de la source en toutes lettres : « source n° 2 ». */
export function sourceRankLabel(rank: number | null): string | null {
  return rank !== null && Number.isFinite(rank) && rank >= 1 ? `source n°${NBSP}${Math.trunc(rank)}` : null;
}

/** Texte complet d'une cellule (lecteurs d'écran et infobulle) : « Cité dans les sources (source n° 2) ». */
export function cellDescription(cell: MatrixCellView): string {
  if (cell.state === "cited") {
    const rank = sourceRankLabel(cell.sourceRank);
    return `${mentionLabel(cell.kind)}${rank ? ` (${rank})` : ""}`;
  }
  if (cell.state === "failed") return failureLabel(cell.error);
  return cellStateLabel(cell.state);
}

/** Texte court visible dans une cellule : « Cité · source 2 », « Cité · texte », « Non cité »… */
export function cellShortText(cell: MatrixCellView): string {
  if (cell.state === "failed") return failureLabel(cell.error);
  if (cell.state !== "cited") return cellStateLabel(cell.state);
  const where = cell.kind === "both" ? "sources + texte" : cell.kind === "text" ? "texte" : cell.sourceRank ? `source ${cell.sourceRank}` : "source";
  return `Cité · ${where}`;
}

/* ------------------------ Rang de la marque et tonalité ------------------------ */

const SENTIMENT_LABELS: Record<Sentiment, string> = { positive: "positive", neutral: "neutre", negative: "négative" };

/** « positive », « neutre » ou « négative » ; null (non évaluée) → « non évaluée ». */
export function sentimentLabel(sentiment: Sentiment | null | undefined): string {
  return sentiment ? (SENTIMENT_LABELS[sentiment] ?? "non évaluée") : "non évaluée";
}

/** Libellé explicite d'une ESTIMATION : « Tonalité estimée : positive ». */
export function sentimentSentence(sentiment: Sentiment | null | undefined): string {
  return `Tonalité estimée : ${sentimentLabel(sentiment)}`;
}

/** Rang de la marque dans le texte : « n° 2 » ; null si absent ou invalide. */
export function brandRankLabel(rank: number | null | undefined): string | null {
  return typeof rank === "number" && Number.isFinite(rank) && rank >= 1 ? `n°${NBSP}${Math.trunc(rank)}` : null;
}

/** Ligne complémentaire d'une cellule : « Rang n° 2 · tonalité estimée : positive » ; null si rien n'est connu (anciennes données). */
export function cellInsightText(cell: Pick<MatrixCellView, "brandRank" | "sentiment">): string | null {
  const rank = brandRankLabel(cell.brandRank);
  // La tonalité n'existe que si la marque est nommée dans le texte (réponse avec rang).
  const sentiment = effectiveSentiment(cell.brandRank, cell.sentiment);
  const parts = [rank ? `Rang ${rank}` : null, sentiment ? `tonalité estimée : ${sentimentLabel(sentiment)}` : null].filter((x): x is string => x !== null);
  if (parts.length === 0) return null;
  const text = parts.join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** « 1,8 » ; null → « — ». */
export function formatAverageRank(rank: number | null | undefined): string {
  return typeof rank === "number" && Number.isFinite(rank) ? (Math.round(rank * 10) / 10).toFixed(1).replace(".", ",") : "—";
}

/* --------------------------- Nombres et montants --------------------------- */

/** 42 → « 42 % » (espace insécable) ; null → « — ». */
export function formatScorePercent(percent: number | null | undefined): string {
  return typeof percent === "number" && Number.isFinite(percent) ? `${Math.round(percent)}${NBSP}%` : "—";
}

/** Part de voix avec une décimale : 33,3 → « 33,3 % ». */
export function formatSharePercent(percent: number | null | undefined): string {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return "—";
  return `${(Math.round(percent * 10) / 10).toFixed(1).replace(".", ",")}${NBSP}%`;
}

export function formatUsd(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? formatDollars(value) : "—";
}

export function answersLabel(total: number): string {
  const n = Number.isFinite(total) ? Math.max(0, Math.trunc(total)) : 0;
  return `${n} réponse${n > 1 ? "s" : ""}`;
}

/** Phrase du score global : « 53 % des réponses citent votre site ». */
export function overallSentence(percent: number | null, partial = false): string {
  if (percent === null) return "Aucune réponse exploitable pour le moment";
  return partial
    ? `${formatScorePercent(percent)} des réponses obtenues citent votre site (relevé partiel)`
    : `${formatScorePercent(percent)} des réponses citent votre site`;
}

/** Vrai quand le relevé affiché n'est pas terminé (arrêté, annulé, en échec) : son score ne porte que sur les couples obtenus. */
export function isPartialRun(run: { state: string } | null | undefined): boolean {
  return !!run && run.state !== "DONE";
}

export const PARTIAL_RUN_SENTENCE = "Seuls les couples (question × modèle) obtenus comptent dans ce score. Reprenez le relevé pour le compléter.";

/** Devis de reprise : « Réponses manquantes : 5 · coût estimé au plus 0,14 $ » ; null si rien à afficher. */
export function resumeQuoteLabel(run: { total: number; succeeded: number; resumeEstimateUsd: number | null }): string | null {
  if (run.resumeEstimateUsd === null) return null;
  const missing = Math.max(0, run.total - run.succeeded);
  return `Réponses manquantes : ${missing} · coût estimé au plus ${formatUsd(run.resumeEstimateUsd)}`;
}

/* ------------------------------ Progression ------------------------------ */

export interface RunProgress {
  /** Réponses obtenues (réussies). */
  done: number;
  failed: number;
  total: number;
  /** 0-100. */
  percent: number;
  label: string;
}

/** « 7 réponses sur 12 » (+ « dont 1 en échec »). */
export function runProgress(run: Pick<VisibilityRunDto, "succeeded" | "failed" | "total">): RunProgress {
  const total = Math.max(0, Math.trunc(run.total) || 0);
  const done = Math.min(total, Math.max(0, Math.trunc(run.succeeded) || 0));
  const failed = Math.max(0, Math.trunc(run.failed) || 0);
  const percent = total === 0 ? 0 : Math.min(100, Math.round(((done + failed) / total) * 100));
  const base = `${done} réponse${done > 1 ? "s" : ""} sur ${total}`;
  return { done, failed, total, percent, label: failed > 0 ? `${base}, dont ${failed} en échec` : base };
}

/** Date lisible d'un relevé : « 12 oct. 2026 ». */
export function formatRunDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(d);
}

/** Historique → série du graphique (points sans pourcentage ignorés, dates en AAAA-MM-JJ). */
export function historyToSeries(history: VisibilityHistoryPoint[], label = "Réponses citant votre site"): TrendSeries {
  // Un seul point par jour (date AAAA-MM-JJ de l'ISO, comme l'affichage) : le dernier relevé du jour.
  const stamp = (d: string) => {
    const t = Date.parse(d);
    return Number.isNaN(t) ? 0 : t;
  };
  const lastOfDay = new Map<string, { at: number; value: number }>();
  for (const h of history) {
    if (typeof h.percent !== "number" || !Number.isFinite(h.percent) || !/^\d{4}-\d{2}-\d{2}/.test(h.date)) continue;
    const day = h.date.slice(0, 10);
    const at = stamp(h.date);
    const cur = lastOfDay.get(day);
    if (!cur || at >= cur.at) lastOfDay.set(day, { at, value: h.percent });
  }
  const points = [...lastOfDay.entries()].map(([date, v]) => ({ date, value: v.value })).sort((a, b) => a.date.localeCompare(b.date));
  return { id: "visibility", label, points };
}

/* --------------------------- Tableau des réponses --------------------------- */

export type MatrixStatusFilter = "all" | "cited" | "not_cited" | "failed" | "pending";
export type MatrixSortKey = "prompt" | "cited";
export type MatrixSentimentFilter = "all" | Sentiment;
export type MatrixTextMentionFilter = "all" | "in_text" | "not_in_text";
export interface MatrixView {
  query: string;
  status: MatrixStatusFilter;
  /** Garde les invites dont au moins une réponse a cette tonalité estimée. */
  sentiment: MatrixSentimentFilter;
  /** Marque nommée (ou non) dans le texte des réponses. */
  textMention: MatrixTextMentionFilter;
  sort: MatrixSortKey;
  direction: "asc" | "desc";
  /** Masque les invites désactivées. */
  hideInactive: boolean;
}

export const DEFAULT_MATRIX_VIEW: MatrixView = { query: "", status: "all", sentiment: "all", textMention: "all", sort: "prompt", direction: "asc", hideInactive: false };

export const MATRIX_STATUS_OPTIONS: { value: MatrixStatusFilter; label: string }[] = [
  { value: "all", label: "Toutes les questions" },
  { value: "cited", label: "Avec au moins une citation" },
  { value: "not_cited", label: "Avec au moins une réponse sans citation" },
  { value: "failed", label: "Avec un échec" },
  { value: "pending", label: "En attente de relevé" },
];

export const MATRIX_SENTIMENT_OPTIONS: { value: MatrixSentimentFilter; label: string }[] = [
  { value: "all", label: "Toutes les tonalités estimées" },
  { value: "positive", label: "Tonalité estimée positive" },
  { value: "neutral", label: "Tonalité estimée neutre" },
  { value: "negative", label: "Tonalité estimée négative" },
];

export const MATRIX_TEXT_MENTION_OPTIONS: { value: MatrixTextMentionFilter; label: string }[] = [
  { value: "all", label: "Marque citée ou non dans le texte" },
  { value: "in_text", label: "Marque citée dans le texte" },
  { value: "not_in_text", label: "Marque non citée dans le texte" },
];

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function citedCount(row: VisibilityMatrixRow): number {
  return row.cells.filter((c) => c.state === "cited").length;
}

const citedInText = (c: MatrixCellView): boolean => c.kind === "text" || c.kind === "both";
const answered = (c: MatrixCellView): boolean => c.state === "cited" || c.state === "not_cited";

export function filterMatrixRows(
  rows: VisibilityMatrixRow[],
  view: Pick<MatrixView, "query" | "status" | "hideInactive"> & Partial<Pick<MatrixView, "sentiment" | "textMention">>,
): VisibilityMatrixRow[] {
  const q = fold(view.query.trim());
  const sentiment = view.sentiment ?? "all";
  const textMention = view.textMention ?? "all";
  return rows.filter((row) => {
    if (view.hideInactive && !row.active) return false;
    if (q && !fold(row.promptText).includes(q)) return false;
    if (view.status !== "all" && !row.cells.some((c) => c.state === view.status)) return false;
    if (sentiment !== "all" && !row.cells.some((c) => effectiveSentiment(c.brandRank, c.sentiment) === sentiment)) return false;
    if (textMention === "in_text" && !row.cells.some(citedInText)) return false;
    if (textMention === "not_in_text" && !row.cells.some((c) => answered(c) && !citedInText(c))) return false;
    return true;
  });
}

export function sortMatrixRows(rows: VisibilityMatrixRow[], sort: MatrixSortKey, direction: "asc" | "desc"): VisibilityMatrixRow[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const byText = a.promptText.localeCompare(b.promptText, "fr", { sensitivity: "base" });
    if (sort === "cited") {
      const diff = citedCount(a) - citedCount(b);
      return diff !== 0 ? sign * diff : byText;
    }
    return sign * byText;
  });
}

export function applyMatrixView(rows: VisibilityMatrixRow[], view: MatrixView): VisibilityMatrixRow[] {
  return sortMatrixRows(filterMatrixRows(rows, view), view.sort, view.direction);
}

/* ------------------------------ Règles des boutons ------------------------------ */

export interface Gate {
  allowed: boolean;
  /** Raison affichée quand c'est refusé. */
  reason: string | null;
}

const OK: Gate = { allowed: true, reason: null };
const no = (reason: string): Gate => ({ allowed: false, reason });

export function activePromptCount(prompts: Pick<VisibilityPromptDto, "active">[]): number {
  return prompts.filter((p) => p.active).length;
}

/** Peut-on demander le devis d'un relevé ? Site actif, IA configurée, au moins une invite active, pas de relevé en cours. */
export function canStartRun(overview: Pick<VisibilityOverviewDto, "site" | "ai" | "activeRun"> & { prompts: Pick<VisibilityPromptDto, "active">[] }): Gate {
  if (overview.site.archived) return no("Ce site est archivé : aucun relevé ne peut être lancé.");
  if (!overview.ai.configured) return no(plainMessage(overview.ai.message) || "L'IA n'est pas configurée sur cette application : demandez à la personne qui l'a installée de l'activer pour lancer un relevé.");
  if (activePromptCount(overview.prompts) < 1) return no("Ajoutez au moins une question active avant de lancer un relevé.");
  if (overview.activeRun?.state === "RUNNING") return no("Un relevé est déjà en cours.");
  return OK;
}

/** Reprise d'un relevé interrompu : seulement s'il est reprenable, que le site est actif et l'IA configurée. */
export function canResumeRun(overview: Pick<VisibilityOverviewDto, "site" | "ai" | "activeRun">): Gate {
  const run = overview.activeRun;
  if (!run || run.state === "RUNNING" || !run.resumable) return no("Aucun relevé à reprendre.");
  if (overview.site.archived) return no("Ce site est archivé : le relevé ne peut pas être repris.");
  if (!overview.ai.configured) return no(plainMessage(overview.ai.message) || "L'IA n'est pas configurée sur cette application : demandez à la personne qui l'a installée de l'activer pour reprendre le relevé.");
  return OK;
}

export function canAddPrompt(count: number, max: number = MAX_PROMPTS_PER_SITE): Gate {
  return count >= max ? no(`Limite atteinte : ${max} questions au plus par site. Supprimez-en une pour en ajouter.`) : OK;
}

export function promptCounterLabel(count: number, max: number = MAX_PROMPTS_PER_SITE): string {
  return `${count}/${max}`;
}

/* ------------------------------ Saisie d'une invite ------------------------------ */

export type PromptInputResult = { ok: true; text: string } | { ok: false; message: string };

/**
 * Valide la saisie d'une invite (mêmes règles que le serveur) et refuse un doublon (accents, casse et ponctuation ignorés).
 * `ignoreId` : invite en cours de modification, exclue de la recherche de doublons.
 */
export function validatePromptInput(raw: string, existing: Pick<VisibilityPromptDto, "id" | "text">[] = [], ignoreId?: string): PromptInputResult {
  const parsed = promptTextSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: questionWording(parsed.error.issues[0]?.message ?? "Texte de question invalide.") };
  const key = promptKey(parsed.data);
  if (existing.some((p) => p.id !== ignoreId && promptKey(p.text) === key)) {
    return { ok: false, message: "Cette question existe déjà." };
  }
  return { ok: true, text: parsed.data };
}

export type PersonaInputResult = { ok: true; persona: string | null } | { ok: false; message: string };

/** Valide le profil facultatif de l'internaute (mêmes règles que le serveur) ; vide → aucun profil. */
export function validatePersonaInput(raw: string): PersonaInputResult {
  const parsed = personaSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Profil invalide." };
  return { ok: true, persona: parsed.data };
}

const TEMPLATE_LABELS: Record<SuggestionTemplate, string> = {
  about: "Présentation",
  reviews: "Avis",
  compare: "Comparatif",
  alternative: "Alternative",
  best: "Meilleur choix",
  price: "Prix",
};

export function suggestionTemplateLabel(template: SuggestionTemplate): string {
  return TEMPLATE_LABELS[template] ?? "Idée";
}

/* ------------------------------ Adresses de sources ------------------------------ */

/** Adresse sûre pour un lien : http(s) uniquement, sans identifiants intégrés ; sinon null. */
export function safeHttpUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

/* ------------------------------ Divers ------------------------------ */

/** Libellé d'un modèle : celui de l'aperçu, à défaut le libellé calculé. */
export function modelLabelOf(models: Pick<VisibilityModelDto, "id" | "label">[], id: string): string {
  return models.find((m) => m.id === id)?.label ?? modelLabel(id);
}

/** Résumé d'un import de mots-clés : « 3 invites ajoutées, 1 doublon ignoré. » */
export function importSummary(result: Pick<ImportPromptsResult, "added" | "skippedDuplicates" | "skippedNoRoom">): string {
  const parts: string[] = [];
  const { added, skippedDuplicates: dup, skippedNoRoom: room } = result;
  parts.push(added === 0 ? "Aucune question ajoutée" : `${added} question${added > 1 ? "s" : ""} ajoutée${added > 1 ? "s" : ""}`);
  if (dup > 0) parts.push(`${dup} doublon${dup > 1 ? "s" : ""} ignoré${dup > 1 ? "s" : ""}`);
  if (room > 0) parts.push(`${room} ignorée${room > 1 ? "s" : ""} faute de place`);
  return `${parts.join(", ")}.`;
}
