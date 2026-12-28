/**
 * Logique pure de la boîte de réception du superviseur (aucun React, aucun accès réseau) : regroupement des statuts
 * en grandes étapes, filtres et leur passage par l'URL, actions possibles par ligne, textes de confirmation,
 * durées et messages d'erreur. Testée dans logic.test.ts.
 */
import { redactSecrets } from "@/lib/claude-run-events";
import { allowedTransitions } from "@/lib/seo/superviseur/statuts";
import {
  NO_CHANGE_PREFIX,
  NO_CHANGE_UNCONFIRMED_PREFIX,
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  RECOMMENDATION_SOURCES,
  RECOMMENDATION_STATUSES,
  type RecommendationStatus,
} from "@/lib/seo/superviseur/types";
import type { ApplyErrorCode, InboxFilters, PassDto, RecommendationDto, StageId } from "./types";
import { messageLisible } from "./messages-lisibles";

// ── Grandes étapes ───────────────────────────────────────────

export interface Stage {
  id: StageId;
  label: string;
  hint: string;
  statuses: readonly RecommendationStatus[];
}

/** Les cinq grandes étapes affichées en compteurs ; chaque statut appartient à exactement une étape. */
export const STAGES: readonly Stage[] = [
  { id: "decide", label: "À décider", hint: "Recommandations qui attendent votre décision", statuses: ["PROPOSED"] },
  { id: "running", label: "En cours", hint: "Approuvées, en cours de réalisation ou en attente de test", statuses: ["APPROVED", "IN_PROGRESS", "PR_OPEN", "INTEGRATED", "VERIFYING"] },
  { id: "ready", label: "Prêt à fusionner", hint: "Testées : il ne reste qu'à fusionner puis déployer", statuses: ["READY_TO_MERGE"] },
  { id: "done", label: "Terminé", hint: "Fusionnées, en cours de mise en ligne ou terminées", statuses: ["MERGED", "DEPLOYING", "DONE"] },
  { id: "closed", label: "Rejeté, résolu ou en échec", hint: "Rejetées, résolues d'elles-mêmes, en échec ou annulées après la mise en ligne", statuses: ["DISMISSED", "RESOLVED", "FAILED", "ROLLED_BACK"] },
];

export const stageById = (id: StageId): Stage => STAGES.find((s) => s.id === id) ?? STAGES[0];

/** Étape d'un statut. */
export function stageOf(status: RecommendationStatus): StageId {
  return (STAGES.find((s) => s.statuses.includes(status)) ?? STAGES[0]).id;
}

/** Total par étape à partir des compteurs par statut (statut absent = 0). */
export function stageTotals(counts: Partial<Record<RecommendationStatus, number>>): Record<StageId, number> {
  const totals: Record<StageId, number> = { decide: 0, running: 0, ready: 0, done: 0, closed: 0 };
  for (const status of RECOMMENDATION_STATUSES) totals[stageOf(status)] += counts[status] ?? 0;
  return totals;
}

// ── Filtres ──────────────────────────────────────────────────

export const DEFAULT_STAGE: StageId = "decide";

/** Filtres par défaut : l'étape « À décider ». */
export const DEFAULT_FILTERS: InboxFilters = { site: "", stage: DEFAULT_STAGE, status: "", priority: "", kind: "", source: "", q: "" };

/** Statuts demandés par les filtres (le statut précis prime sur l'étape) ; null = tous. */
export function statusesOfFilters(f: Pick<InboxFilters, "stage" | "status">): RecommendationStatus[] | null {
  if (f.status) return [f.status];
  if (f.stage) return [...stageById(f.stage).statuses];
  return null;
}

export const PAGE_SIZE = 50;

/** Paramètres d'URL de `GET /api/seo/superviseur/recommandations` (listes séparées par des virgules, filtres vides omis). */
export function listQuery(f: InboxFilters, page: { limit: number; offset: number }): string {
  const p = new URLSearchParams();
  if (f.site) p.set("site", f.site);
  const statuses = statusesOfFilters(f);
  if (statuses) p.set("status", statuses.join(","));
  if (f.priority) p.set("priority", f.priority);
  if (f.kind) p.set("kind", f.kind);
  if (f.source) p.set("source", f.source);
  if (f.q.trim()) p.set("q", f.q.trim());
  p.set("sort", "priority");
  p.set("limit", String(page.limit));
  p.set("offset", String(page.offset));
  return p.toString();
}

const STAGE_IDS: readonly StageId[] = STAGES.map((s) => s.id);
const oneOf = <T extends string>(list: readonly T[], v: string | null | undefined): T | "" => (v && (list as readonly string[]).includes(v) ? (v as T) : "");

/**
 * Filtres lus dans l'adresse de la page (`?site=…&etape=…&statut=…&priorite=…&type=…&source=…&q=…`).
 * Sans `etape` ni `statut`, l'étape « À décider » s'applique ; `etape=tout` affiche tout. Une valeur inconnue est ignorée.
 */
export function filtersFromSearch(search: URLSearchParams | string): InboxFilters {
  const sp = typeof search === "string" ? new URLSearchParams(search) : search;
  const status = oneOf(RECOMMENDATION_STATUSES, sp.get("statut"));
  const etape = sp.get("etape");
  const stage: StageId | "" = status ? "" : etape === "tout" ? "" : oneOf(STAGE_IDS, etape) || DEFAULT_STAGE;
  return {
    site: sp.get("site")?.trim() ?? "",
    stage,
    status,
    priority: oneOf(RECOMMENDATION_PRIORITIES, sp.get("priorite")),
    kind: oneOf(RECOMMENDATION_KINDS, sp.get("type")),
    source: oneOf(RECOMMENDATION_SOURCES, sp.get("source")),
    q: sp.get("q")?.trim() ?? "",
  };
}

/** Requête d'adresse de la page pour ces filtres (sans « ? ») ; vide pour les filtres par défaut. Aller-retour avec `filtersFromSearch`. */
export function filtersToSearch(f: InboxFilters): string {
  const p = new URLSearchParams();
  if (f.site) p.set("site", f.site);
  if (f.status) p.set("statut", f.status);
  else if (f.stage === "") p.set("etape", "tout");
  else if (f.stage !== DEFAULT_STAGE) p.set("etape", f.stage);
  if (f.priority) p.set("priorite", f.priority);
  if (f.kind) p.set("type", f.kind);
  if (f.source) p.set("source", f.source);
  if (f.q.trim()) p.set("q", f.q.trim());
  return p.toString();
}

/** Lien vers le superviseur filtré sur un site (toutes les étapes, pour ne rien cacher). */
export const supervisorHrefForSite = (siteId: string): string => `/seo/superviseur?site=${encodeURIComponent(siteId)}&etape=tout`;

/** Y a-t-il un filtre autre que celui par défaut ? */
export const hasActiveFilters = (f: InboxFilters): boolean => filtersToSearch(f) !== "";

// ── Actions par ligne ────────────────────────────────────────

export interface RowActions {
  /** « apply » = Appliquer ; « retry » = Relancer l'exécution (après un échec, ou si elle n'est pas partie). */
  apply: "apply" | "retry" | null;
  dismiss: boolean;
  reopen: boolean;
  /** « Marquer comme fait » : action manuelle, brouillon WordPress ou action automatique approuvée ou en cours. */
  done: boolean;
}

/** Verbe du bouton qui lance l'exécution : Appliquer (première fois), Réessayer (après un échec), Relancer (approuvée mais pas partie). */
export function applyVerb(rec: Pick<RecommendationDto, "status">): "Appliquer" | "Relancer" | "Réessayer" {
  if (rec.status === "FAILED") return "Réessayer";
  if (rec.status === "APPROVED") return "Relancer";
  return "Appliquer";
}

/** Types d'action qu'on peut marquer comme faits à la main (le superviseur ne peut pas le constater lui-même). */
const MARKABLE_DONE_KINDS: readonly string[] = ["EXTERNAL_MANUAL", "WORDPRESS_DRAFT", "EXTERNAL_AUTO"];

/** Vrai si `lastError` d'une recommandation résolue est en fait le motif « rien à modifier » de Claude (pas une erreur). */
export function isNoChangeReason(rec: { status: string; lastError: string | null }): boolean {
  return rec.status === "RESOLVED" && !!rec.lastError && (rec.lastError.startsWith(NO_CHANGE_PREFIX) || rec.lastError.startsWith(NO_CHANGE_UNCONFIRMED_PREFIX));
}

/** Actions proposées pour une recommandation, d'après le cycle de vie (`allowedTransitions`). */
export function rowActions(rec: Pick<RecommendationDto, "status" | "kind">): RowActions {
  const allowed = allowedTransitions(rec.status, rec.kind);
  return {
    apply: rec.status === "PROPOSED" ? "apply" : rec.status === "FAILED" || rec.status === "APPROVED" ? "retry" : null,
    dismiss: allowed.includes("DISMISSED"),
    reopen: rec.status === "DISMISSED" || rec.status === "RESOLVED",
    done: MARKABLE_DONE_KINDS.includes(rec.kind) && (rec.status === "APPROVED" || rec.status === "IN_PROGRESS"),
  };
}

export interface ApplyConfirmation {
  title: string;
  intro: string;
  steps: string[];
  confirmLabel: string;
}

/** Ce qui va se passer quand on clique sur « Appliquer », selon le type d'action (vouvoiement). */
export function applyConfirmation(rec: Pick<RecommendationDto, "kind" | "status">): ApplyConfirmation {
  const retry = rec.status === "FAILED" || rec.status === "APPROVED";
  const verb = applyVerb(rec);
  const confirmLabel: string = verb;
  const failedNote = rec.status === "FAILED" ? " La cause de l'échec précédent est conservée dans le détail ; l'erreur est effacée au nouvel essai." : "";
  switch (rec.kind) {
    case "CODE":
      return {
        title: retry ? `${verb} la modification du site ?` : "Appliquer cette modification du site ?",
        intro: `Une modification du site va être préparée par Claude. Rien n'est mis en ligne tant que la proposition n'est pas fusionnée ; selon votre politique d'autonomie, la fusion peut aussi se faire automatiquement.${failedNote}`,
        steps: [
          "Claude prépare la modification dans le dépôt du site, sur une branche à part.",
          "Une proposition de modification (PR) est ouverte sur GitHub, puis testée avec les autres sur un site de test.",
          "Quand elle est « Prête à fusionner », il ne vous reste qu'à la fusionner sur GitHub puis à déployer.",
          "Cette exécution peut consommer du crédit Claude.",
        ],
        confirmLabel,
      };
    case "WORDPRESS_DRAFT":
      return {
        title: retry ? `${verb} le brouillon WordPress ?` : "Préparer un brouillon WordPress ?",
        intro: `Un texte va être préparé puis envoyé vers le WordPress du site, toujours en brouillon.${failedNote}`,
        steps: [
          "Le texte est rédigé à partir de la recommandation.",
          "Il est déposé dans WordPress en brouillon : il n'est jamais publié ni planifié.",
          "Vous le relisez et le publiez vous-même depuis WordPress.",
          "La rédaction utilise l'IA et peut entraîner un coût (plafond mensuel de rédaction respecté). Le texte est envoyé en brouillon, jamais publié.",
        ],
        confirmLabel,
      };
    case "EXTERNAL_AUTO":
      return {
        title: retry ? `${verb} l'action automatique ?` : "Lancer l'action automatique ?",
        intro: `Le superviseur exécute lui-même cette action avec un service déjà connecté (nouvelle indexation, relevé interne…).${failedNote}`,
        steps: ["La demande est mise en file : elle démarre au prochain passage du programme de fond.", "Son déroulement est noté dans le journal des exécutions, visible dans le détail."],
        confirmLabel,
      };
    case "EXTERNAL_MANUAL":
    default:
      return {
        title: "Préparer la marche à suivre ?",
        intro: `Cette action ne peut être faite que par vous (fiche Google, annuaire, demande de lien…). Le superviseur ne fait rien à votre place.${failedNote}`,
        steps: [
          "La recommandation passe en cours : la marche à suivre apparaît dans son détail.",
          "Vous réalisez l'action de votre côté, sur le service concerné.",
          "Quand vous l'avez faite, cliquez sur « Marquer comme fait ».",
        ],
        confirmLabel: retry ? verb : "Préparer la marche à suivre",
      };
  }
}

/** Statuts où une exécution ou une pull request a déjà été lancée : la rejeter ne l'annule pas. */
const ACTIVE_STATUSES: readonly RecommendationStatus[] = ["IN_PROGRESS", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"];

/** Avertissement affiché dans le dialogue « Rejeter » d'une recommandation déjà lancée ; null sinon. */
export const dismissWarning = (rec: Pick<RecommendationDto, "status">): string | null =>
  ACTIVE_STATUSES.includes(rec.status) ? "L'exécution ou la proposition de modification (PR) déjà lancée n'est pas annulée automatiquement : fermez-la sur GitHub si besoin." : null;

/** Ce que l'utilisateur doit faire pour une recommandation « Prête à fusionner » (section d'en-tête). */
export const READY_TO_MERGE_STEPS: readonly string[] = [
  "Ouvrez la proposition de modification (PR) sur GitHub et relisez-la.",
  "Vérifiez le site de test (lien « Prévisualisation ») si vous le souhaitez.",
  "Fusionnez la proposition de modification (PR) sur la branche principale.",
  "Déployez le site : le superviseur ne déploie jamais à votre place.",
];

// ── Textes ───────────────────────────────────────────────────

/** « il y a 3 h » ; date inconnue : « — » ; date future proche : « à l'instant ». */
export function ageLabel(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  const s = Math.max(0, Math.floor((now.getTime() - t) / 1000));
  if (s < 60) return "à l'instant";
  const m = Math.floor(s / 60);
  if (m < 60) return `il y a ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 31) return `il y a ${d} ${d > 1 ? "jours" : "jour"}`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `il y a ${mo} mois`;
  const y = Math.floor(d / 365);
  return `il y a ${y} ${y > 1 ? "ans" : "an"}`;
}

/** « vue 1 fois », « vue 3 fois ». */
export const seenLabel = (n: number): string => `vue ${n} fois`;

/** Date et heure en français (fuseau du navigateur). */
export function dateTimeLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(d);
}

/** Lignes d'erreur d'un passage (une par ligne, vides retirées). */
export const passErrorLines = (errors: string | null | undefined): string[] =>
  redactSecrets(errors ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Résumé d'un passage terminé : « 4 sites inspectés, 7 nouvelles recommandations, aucune erreur ». */
export function passSummary(pass: Pick<PassDto, "sitesChecked" | "newRecommendations" | "errors">): string {
  const errors = passErrorLines(pass.errors).length;
  return [
    plural(pass.sitesChecked, "site inspecté", "sites inspectés"),
    plural(pass.newRecommendations, "nouvelle recommandation", "nouvelles recommandations"),
    errors === 0 ? "aucune erreur" : plural(errors, "erreur", "erreurs"),
  ].join(", ");
}

// ── Erreurs d'appel ──────────────────────────────────────────

/** Contexte de l'appel, pour un message de repli précis. */
export type ApiContext = "liste" | "detail" | "appliquer" | "fait" | "rejeter" | "rouvrir" | "passage" | "etat-passage" | "attente";

const CONTEXT_FALLBACK: Record<ApiContext, string> = {
  liste: "La liste des recommandations n'a pas pu être chargée.",
  detail: "Le détail de la recommandation n'a pas pu être chargé.",
  appliquer: "L'application de la recommandation a échoué.",
  fait: "La recommandation n'a pas pu être marquée comme faite.",
  rejeter: "Le rejet de la recommandation a échoué.",
  rouvrir: "La réouverture de la recommandation a échoué.",
  passage: "Le passage n'a pas pu être lancé.",
  "etat-passage": "L'état du passage n'a pas pu être lu.",
  attente: "L'état de l'attente n'a pas pu être lu.",
};

interface ErrorLike {
  name?: unknown;
  status?: unknown;
  message?: unknown;
}

const statusOf = (err: unknown): number | null => {
  const e = (err ?? {}) as ErrorLike;
  return e.name === "ApiError" && typeof e.status === "number" ? e.status : null;
};

/**
 * Message français pour une erreur d'appel. Une route absente (404 sans message du serveur, par exemple une fonction pas encore
 * déployée) devient « pas encore disponible » ; un 409 reprend le message du serveur ; un échec réseau est expliqué.
 */
export function apiErrorText(err: unknown, context: ApiContext): string {
  const e = (err ?? {}) as ErrorLike;
  const message = typeof e.message === "string" ? e.message : "";
  const status = statusOf(err);
  if (status === null) {
    return err instanceof TypeError ? "Le serveur ne répond pas. Vérifiez votre connexion puis réessayez." : CONTEXT_FALLBACK[context];
  }
  const generic = message === "" || /^Erreur \d+$/.test(message);
  if (status === 404) return generic ? "Cette fonction n'est pas encore disponible sur ce serveur." : messageLisible(message);
  if (status === 409) return generic ? "L'état a changé entre-temps : la liste est rechargée, vérifiez puis réessayez." : messageLisible(message);
  if (status === 401) return "Votre session a expiré : reconnectez-vous.";
  if (status === 403) return "Action refusée.";
  return generic ? CONTEXT_FALLBACK[context] : messageLisible(message);
}

const codeOf = (err: unknown): string | null => {
  const c = ((err ?? {}) as { errorCode?: unknown }).errorCode;
  return typeof c === "string" ? c : null;
};

const ACTION_CODES: readonly string[] = ["INTROUVABLE", "DEJA_EN_COURS", "STATUT_REFUSE", "PREREQUIS_MANQUANT", "PLAFOND_ATTEINT", "TYPE_REFUSE", "INVALIDE"];

/** Texte de repli par code quand le serveur n'envoie pas de message précis. */
const CODE_FALLBACK: Record<ApplyErrorCode, string> = {
  INTROUVABLE: "Recommandation introuvable.",
  DEJA_EN_COURS: "Une exécution est déjà en cours pour cette recommandation.",
  STATUT_REFUSE: "Cette action n'est pas possible dans le statut actuel de la recommandation.",
  PREREQUIS_MANQUANT: "Un prérequis manque pour lancer cette action (dépôt ou WordPress non relié, site archivé).",
  PLAFOND_ATTEINT: "Le plafond de propositions de modification (PR) ou le budget du mois est atteint.",
  TYPE_REFUSE: "Ce type de recommandation ne se traite pas ainsi.",
  INVALIDE: "La demande n'est pas valide.",
};

/** Consigne ajoutée au message du serveur, par code (jamais à sa place). */
const CODE_HINT: Partial<Record<ApplyErrorCode, string>> = {
  PREREQUIS_MANQUANT: "Une fois le point réglé, relancez l'action.",
  PLAFOND_ATTEINT: "La recommandation reste « Approuvée » : vous pourrez la relancer plus tard.",
  DEJA_EN_COURS: "Patientez la fin de l'exécution en cours ; la liste est rechargée.",
  STATUT_REFUSE: "Le statut a changé entre-temps ; la liste est rechargée.",
  TYPE_REFUSE: "Cette modification suit son propre cycle (proposition de modification (PR), test, fusion par vos soins).",
};

const knownCodeOf = (err: unknown): ApplyErrorCode | null => {
  const c = codeOf(err);
  return c !== null && ACTION_CODES.includes(c) ? (c as ApplyErrorCode) : null;
};

/** Vrai pour un refus métier (409 ou 422) qui porte un code connu : la liste mérite alors d'être rechargée. */
export function isActionRefusal(err: unknown): boolean {
  const status = statusOf(err);
  return (status === 409 || status === 422) && knownCodeOf(err) !== null;
}

/**
 * Message d'une erreur d'`appliquer` ou de `fait` : celui du serveur (précis : dépôt non relié, plafond atteint…), complété
 * d'une consigne selon le code. Sans message précis du serveur, texte par code. Aucun secret n'est laissé dans le texte.
 */
export function actionErrorText(err: unknown, context: "appliquer" | "fait"): string {
  const code = knownCodeOf(err);
  const message = typeof (err as ErrorLike | null)?.message === "string" ? ((err as ErrorLike).message as string) : "";
  const generic = message.trim() === "" || /^Erreur \d+$/.test(message);
  const base = code && statusOf(err) !== null && generic ? CODE_FALLBACK[code] : apiErrorText(err, context);
  const hint = code ? CODE_HINT[code] : undefined;
  return redactSecrets(hint ? `${base} ${hint}` : base);
}

/** Identifiant du passage déjà en cours renvoyé par un 409 de `POST …/passage` (`{ error, passId }`), sinon null. */
export function conflictPassId(err: unknown): string | null {
  const id = ((err ?? {}) as { body?: { passId?: unknown } }).body?.passId;
  return typeof id === "string" && id !== "" ? id : null;
}

/** Vrai si l'erreur est un 409 (conflit : statut changé, passage déjà en cours). */
export const isConflict = (err: unknown): boolean => statusOf(err) === 409;

/** Vrai si l'erreur est un 404 (route absente ou recommandation disparue). */
export const isNotFound = (err: unknown): boolean => statusOf(err) === 404;

/** La recommandation a-t-elle au moins un lien ou un état de suivi à montrer (PR, branche d'intégration, prévisualisation) ? */
export const hasTrackingLinks = (rec: Pick<RecommendationDto, "prUrl" | "previewUrl" | "integrationState">): boolean =>
  Boolean(rec.prUrl || rec.previewUrl || rec.integrationState);
