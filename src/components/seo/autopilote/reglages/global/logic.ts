import type { GlobalPolicyPatch } from "@/lib/seo/autopilote/schemas";
import {
  DEFAULT_API_UNTIL,
  NEVER_AUTO_APPROVED_KINDS,
  NEVER_AUTO_APPROVED_SOURCES,
  POLICY_LIMITS,
  type AuthMode,
  type AutopilotRule,
} from "@/lib/seo/autopilote/types";
import {
  RECOMMENDATION_KINDS,
  type RecommendationEffort,
  type RecommendationKind,
  type RecommendationPriority,
  type RecommendationSource,
} from "@/lib/seo/superviseur/types";
import { RULE_LABELS, generalStopReason, mergeStopReason } from "../labels";
import type { GeneralState, GlobalPolicyDto, MergeState, SiteSummaryDto } from "../types";

/** Logique pure de l'écran global des réglages : formulaire <-> politique, différences, validation, libellés. */

// ── État du formulaire ───────────────────────────────────────

/** Valeurs du formulaire : les nombres restent du texte tant que la personne tape. */
export interface FormState {
  kinds: RecommendationKind[];
  sources: RecommendationSource[];
  priorities: RecommendationPriority[];
  efforts: RecommendationEffort[];
  maxApprovalsPerDay: string;
  maxOpenPrs: string;
  maxMergesPerDay: string;
  siteMonthlyBudgetUsd: string;
  monthlyBudgetUsd: string;
  subscriptionMonthlyBudgetUsd: string;
  authMode: AuthMode;
  apiUntil: string;
  eventMinIntervalMinutes: string;
  weeklyAnalysis: boolean;
  weeklyAnalysisIntervalDays: string;
  deployTimeoutMinutes: string;
  postDeploySettleSeconds: string;
  /** Un motif par ligne. */
  protectedPaths: string;
}

/** Types d'actions qu'une personne peut cocher : EXTERNAL_MANUAL n'en fait jamais partie. */
export const SELECTABLE_KINDS: readonly RecommendationKind[] = RECOMMENDATION_KINDS.filter(
  (k) => !(NEVER_AUTO_APPROVED_KINDS as readonly string[]).includes(k),
);

const isNeverAuto = (k: string) => (NEVER_AUTO_APPROVED_KINDS as readonly string[]).includes(k);
/** Origines jamais approuvées seules (POSITIONS) : jamais cochées, même si la base les contient encore. */
export const isNeverAutoSource = (s: string) => (NEVER_AUTO_APPROVED_SOURCES as readonly string[]).includes(s);

/** Politique reçue du serveur -> valeurs du formulaire. */
export function policyToForm(p: GlobalPolicyDto): FormState {
  return {
    kinds: p.autoApproveKinds.filter((k) => !isNeverAuto(k)),
    sources: p.autoApproveSources.filter((s) => !isNeverAutoSource(s)),
    priorities: [...p.autoApprovePriorities],
    efforts: [...p.autoApproveEfforts],
    maxApprovalsPerDay: String(p.maxApprovalsPerDay),
    maxOpenPrs: String(p.maxOpenPrs),
    maxMergesPerDay: String(p.maxMergesPerDay),
    siteMonthlyBudgetUsd: String(p.siteMonthlyBudgetUsd),
    monthlyBudgetUsd: String(p.monthlyBudgetUsd),
    subscriptionMonthlyBudgetUsd: String(p.subscriptionMonthlyBudgetUsd),
    authMode: p.authMode,
    apiUntil: p.apiUntil || DEFAULT_API_UNTIL,
    eventMinIntervalMinutes: String(p.eventMinIntervalMinutes),
    weeklyAnalysis: p.weeklyAnalysis,
    weeklyAnalysisIntervalDays: String(p.weeklyAnalysisIntervalDays),
    deployTimeoutMinutes: String(p.deployTimeoutMinutes),
    postDeploySettleSeconds: String(p.postDeploySettleSeconds),
    protectedPaths: p.protectedPaths.join("\n"),
  };
}

// ── Lecture des saisies ──────────────────────────────────────

/** Entier positif ou nul écrit en chiffres ; null si la saisie n'en est pas un. */
export function parseIntStrict(text: string): number | null {
  const t = text.trim();
  return /^\d{1,9}$/.test(t) ? Number(t) : null;
}

/** Montant en dollars (virgule ou point, 2 décimales au plus) ; null si illisible. */
export function parseUsd(text: string): number | null {
  const t = text.trim().replace(",", ".");
  return /^\d{1,7}(\.\d{1,2})?$/.test(t) ? Number(t) : null;
}

/** Un motif par ligne, espaces retirés, lignes vides et doublons écartés. */
export function parsePaths(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const p = line.trim();
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

const sameSet = <T extends string>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x) => b.includes(x));
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Texte numérique équivalent (« 05 » = « 5 », « 30,50 » = « 30.5 »). */
const sameNumber = (a: string, b: string, parse: (t: string) => number | null) => {
  const pa = parse(a);
  const pb = parse(b);
  return pa !== null && pb !== null ? pa === pb : a.trim() === b.trim();
};

// ── Différences et envoi ─────────────────────────────────────

const INT_FIELDS = [
  "maxApprovalsPerDay",
  "maxOpenPrs",
  "maxMergesPerDay",
  "eventMinIntervalMinutes",
  "weeklyAnalysisIntervalDays",
  "deployTimeoutMinutes",
  "postDeploySettleSeconds",
] as const;
const USD_FIELDS = ["siteMonthlyBudgetUsd", "monthlyBudgetUsd", "subscriptionMonthlyBudgetUsd"] as const;

export type FormField = keyof FormState;

/** Champs du formulaire dont la valeur diffère de l'initiale (comparaison sans tenir compte de l'ordre ni de la mise en forme). */
export function changedFields(initial: FormState, draft: FormState): FormField[] {
  const out: FormField[] = [];
  if (!sameSet(initial.kinds, draft.kinds.filter((k) => !isNeverAuto(k)))) out.push("kinds");
  if (!sameSet(initial.sources, draft.sources.filter((s) => !isNeverAutoSource(s)))) out.push("sources");
  if (!sameSet(initial.priorities, draft.priorities)) out.push("priorities");
  if (!sameSet(initial.efforts, draft.efforts)) out.push("efforts");
  for (const f of INT_FIELDS) if (!sameNumber(initial[f], draft[f], parseIntStrict)) out.push(f);
  for (const f of USD_FIELDS) if (!sameNumber(initial[f], draft[f], parseUsd)) out.push(f);
  if (initial.authMode !== draft.authMode) out.push("authMode");
  if (initial.apiUntil.trim() !== draft.apiUntil.trim()) out.push("apiUntil");
  if (initial.weeklyAnalysis !== draft.weeklyAnalysis) out.push("weeklyAnalysis");
  if (!sameList(parsePaths(initial.protectedPaths), parsePaths(draft.protectedPaths))) out.push("protectedPaths");
  return out;
}

export const hasChanges = (initial: FormState, draft: FormState) => changedFields(initial, draft).length > 0;

/**
 * Corps de la demande d'enregistrement : UNIQUEMENT les champs modifiés.
 * `enabled` et `mergeEnabled` n'y figurent jamais (actions immédiates à part) ; EXTERNAL_MANUAL est toujours écarté.
 * Une saisie illisible est omise (la validation la signale avant l'envoi).
 */
export function buildPatch(initial: FormState, draft: FormState): GlobalPolicyPatch {
  const changed = new Set(changedFields(initial, draft));
  const patch: GlobalPolicyPatch = {};
  if (changed.has("kinds")) patch.autoApproveKinds = draft.kinds.filter((k) => !isNeverAuto(k));
  if (changed.has("sources")) patch.autoApproveSources = draft.sources.filter((s) => !isNeverAutoSource(s));
  if (changed.has("priorities")) patch.autoApprovePriorities = [...draft.priorities];
  if (changed.has("efforts")) patch.autoApproveEfforts = [...draft.efforts];
  const setInt = <K extends (typeof INT_FIELDS)[number]>(f: K) => {
    const n = parseIntStrict(draft[f]);
    if (changed.has(f) && n !== null) patch[f] = n;
  };
  INT_FIELDS.forEach(setInt);
  for (const f of USD_FIELDS) {
    const n = parseUsd(draft[f]);
    if (changed.has(f) && n !== null) patch[f] = n;
  }
  if (changed.has("authMode")) patch.authMode = draft.authMode;
  if (changed.has("apiUntil")) patch.apiUntil = draft.apiUntil.trim();
  if (changed.has("weeklyAnalysis")) patch.weeklyAnalysis = draft.weeklyAnalysis;
  if (changed.has("protectedPaths")) patch.protectedPaths = parsePaths(draft.protectedPaths);
  return patch;
}

// ── Brouillon et relecture du serveur ────────────────────────

export interface FormDraft {
  /** Dernières valeurs lues sur le serveur. */
  server: FormState;
  /** Valeurs d'où part la saisie : seules les différences avec elles sont des modifications de la personne, et sont envoyées. */
  base: FormState;
  draft: FormState;
  /** Le serveur a changé pendant une saisie, qui a été conservée. */
  serverChanged: boolean;
}

export const freshDraft = (server: FormState): FormDraft => ({ server, base: server, draft: server, serverChanged: false });

/** Nouvelles valeurs du serveur : reprises si rien n'est en cours de saisie, sinon la saisie est conservée et le changement signalé. */
export function rebaseDraft(form: FormDraft, server: FormState): FormDraft {
  return hasChanges(form.base, form.draft) ? { ...form, server, serverChanged: hasChanges(form.base, server) } : freshDraft(server);
}

/** Enregistrement réussi de `sent` : la saisie repart des valeurs enregistrées, sans perdre ce qui a été tapé pendant l'envoi. */
export function savedDraft(form: FormDraft, sent: FormState, saved: FormState): FormDraft {
  return { ...form, base: saved, draft: hasChanges(sent, form.draft) ? form.draft : saved, serverChanged: false };
}

// ── Validation (mêmes bornes que le serveur) ─────────────────

export type FormErrors = Partial<Record<FormField, string>>;

const INT_RULES: Record<(typeof INT_FIELDS)[number], { limit: { min: number; max: number }; label: string }> = {
  maxApprovalsPerDay: { limit: POLICY_LIMITS.maxApprovalsPerDay, label: "Approbations par jour" },
  maxOpenPrs: { limit: POLICY_LIMITS.maxOpenPrs, label: "Propositions ouvertes" },
  maxMergesPerDay: { limit: POLICY_LIMITS.maxMergesPerDay, label: "Fusions par jour" },
  eventMinIntervalMinutes: { limit: POLICY_LIMITS.eventMinIntervalMinutes, label: "Délai entre deux passages" },
  weeklyAnalysisIntervalDays: { limit: POLICY_LIMITS.weeklyAnalysisIntervalDays, label: "Jours entre deux analyses" },
  deployTimeoutMinutes: { limit: POLICY_LIMITS.deployTimeoutMinutes, label: "Attente du déploiement" },
  postDeploySettleSeconds: { limit: POLICY_LIMITS.postDeploySettleSeconds, label: "Pause avant le contrôle en ligne" },
};

const USD_RULES: Record<(typeof USD_FIELDS)[number], string> = {
  siteMonthlyBudgetUsd: "Budget mensuel par site",
  monthlyBudgetUsd: "Budget mensuel global (clé API)",
  subscriptionMonthlyBudgetUsd: "Plafond mensuel (abonnement)",
};

/** Vrai pour une date AAAA-MM-JJ qui existe réellement. */
export function isValidIsoDay(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** Erreurs de saisie par champ (objet vide = formulaire valide). Les messages sont en français et s'affichent tels quels. */
export function validateForm(draft: FormState): FormErrors {
  const errors: FormErrors = {};
  for (const f of INT_FIELDS) {
    const { limit, label } = INT_RULES[f];
    const n = parseIntStrict(draft[f]);
    if (n === null) errors[f] = `${label} : un nombre entier est attendu.`;
    else if (n < limit.min) errors[f] = `${label} : ${limit.min} au minimum.`;
    else if (n > limit.max) errors[f] = `${label} : ${limit.max} au maximum.`;
  }
  for (const f of USD_FIELDS) {
    const label = USD_RULES[f];
    const n = parseUsd(draft[f]);
    const { min, max } = POLICY_LIMITS.monthlyBudgetUsd;
    if (n === null) errors[f] = `${label} : un montant en dollars est attendu.`;
    else if (n < min) errors[f] = `${label} : ${min} $ au minimum.`;
    else if (n > max) errors[f] = `${label} : ${max} $ au maximum.`;
  }
  if (!isValidIsoDay(draft.apiUntil.trim())) errors.apiUntil = "Date de bascule : une date valide est attendue (AAAA-MM-JJ).";
  const paths = parsePaths(draft.protectedPaths);
  if (paths.length > 100) errors.protectedPaths = "Chemins protégés : 100 motifs au maximum.";
  else {
    const bad = paths.find((p) => p.length > 200 || p.split("/").includes("..") || p.startsWith("/") || /^[a-z]:[\\/]/i.test(p));
    if (bad) errors.protectedPaths = `Chemin protégé refusé « ${bad.slice(0, 40)} » : un chemin relatif à la racine du dépôt, sans « .. », de 200 caractères au plus.`;
  }
  return errors;
}

/** Date de bascule modifiable seulement pour « clé API, puis abonnement ». */
export const apiUntilEditable = (mode: AuthMode) => mode === "API_THEN_SUBSCRIPTION";

// ── Interrupteurs et actions immédiates ──────────────────────

export type ImmediateAction = "cut" | "relight" | "suspendMerge" | "resumeMerge";

/** Nom de l'action, comme sur son bouton (la boîte, elle, demande « Oui, tout couper »). */
export const ACTION_NAMES: Record<ImmediateAction, string> = {
  cut: "Tout couper",
  relight: "Rallumer l'autopilote",
  suspendMerge: "Suspendre toutes les fusions",
  resumeMerge: "Reprendre les fusions",
};

export interface ConfirmationInfo {
  title: string;
  intro: string;
  /** Ce qui s'arrête / ce qui continue (listes à puces). */
  stops: string[];
  continues: string[];
  /** Réversibilité, dite clairement : ce qu'il reste à faire pour revenir en arrière. */
  reversibility: string;
  confirmLabel: string;
  patch: Pick<GlobalPolicyPatch, "enabled" | "mergeEnabled">;
  destructive: boolean;
}

/** Texte de la boîte de confirmation de chaque action immédiate, et le champ unique à envoyer. */
export function confirmationFor(action: ImmediateAction): ConfirmationInfo {
  switch (action) {
    case "cut":
      return {
        title: "Tout couper ?",
        intro: "L'autopilote cessera immédiatement d'agir seul sur tous vos sites. Vous pourrez le rallumer quand vous voulez.",
        stops: [
          "Plus aucune approbation automatique.",
          "Plus aucune vérification automatique.",
          "Plus aucune fusion automatique (une fusion met une modification en ligne).",
          "Plus aucun passage déclenché par un événement (relevé, audit, alerte importante).",
          "Plus aucune analyse hebdomadaire planifiée.",
          "Plus aucun rapport automatique.",
        ],
        continues: ["La surveillance et le retour arrière des fusions déjà faites continuent, pour protéger vos sites."],
        reversibility: "Réversible : un clic sur « Rallumer l'autopilote » suffit. Rien n'est supprimé, vos réglages sont conservés ; seul le travail manqué pendant la coupure ne sera pas rattrapé.",
        confirmLabel: "Oui, tout couper",
        patch: { enabled: false },
        destructive: true,
      };
    case "relight":
      return {
        title: "Rallumer l'autopilote ?",
        intro: "L'autopilote reprendra son travail seul, dans les limites des réglages ci-dessous.",
        stops: [],
        continues: [
          "Il détectera, approuvera, vérifiera et, si les fusions sont actives, fusionnera de nouveau seul.",
          "Les plafonds et le budget que vous avez réglés restent en vigueur.",
        ],
        reversibility: "Réversible : vous pourrez de nouveau tout couper à tout moment.",
        confirmLabel: "Oui, rallumer",
        patch: { enabled: true },
        destructive: false,
      };
    case "suspendMerge":
      return {
        title: "Suspendre toutes les fusions ?",
        intro: "Plus aucune modification ne sera mise en ligne sans vous. Une fusion est le moment où une modification vérifiée est ajoutée au site.",
        stops: ["Plus aucune fusion automatique, sur aucun site."],
        continues: [
          "Les recommandations, les propositions de modification (PR) et les vérifications continuent.",
          "Vous pourrez reprendre les fusions à tout moment.",
        ],
        reversibility: "Réversible : « Reprendre les fusions » rétablit le fonctionnement normal. Les modifications déjà en ligne ne sont pas retirées.",
        confirmLabel: "Oui, suspendre les fusions",
        patch: { mergeEnabled: false },
        destructive: true,
      };
    case "resumeMerge":
      return {
        title: "Reprendre les fusions ?",
        intro: "Les modifications vérifiées, dont les contrôles sont verts, pourront de nouveau être mises en ligne seules.",
        stops: [],
        continues: ["Chaque fusion reste limitée par vos plafonds par jour, par site."],
        reversibility: "Réversible : vous pourrez de nouveau suspendre les fusions à tout moment. Une modification déjà mise en ligne ne peut être retirée que par un retour arrière.",
        confirmLabel: "Oui, reprendre les fusions",
        patch: { mergeEnabled: true },
        destructive: false,
      };
  }
}

export type BannerTone = "ok" | "danger" | "warning";

/** Couleur du bandeau : vert si actif, rouge si coupé par vous, ambre si éteint par le serveur. */
export function bannerTone(state: GeneralState): BannerTone {
  if (state === "ACTIVE") return "ok";
  if (state === "OFF_POLICY") return "danger";
  return "warning";
}

/** Bouton du bandeau : « Tout couper » si actif, « Rallumer » si coupé par vous, aucun sinon (cela se règle côté serveur). */
export function bannerAction(state: GeneralState): "cut" | "relight" | null {
  if (state === "ACTIVE") return "cut";
  if (state === "OFF_POLICY") return "relight";
  return null;
}

export interface MergeControl {
  action: "suspendMerge" | "resumeMerge" | null;
  /** Précision affichée sous le bouton. */
  note: string | null;
}

/** Bouton des fusions : suspendre si elles sont actives ; reprendre si VOS réglages les ont suspendues (même si autre chose les bloque aussi). */
export function mergeControl(policy: Pick<GlobalPolicyDto, "mergeEnabled">, mergeState: MergeState): MergeControl {
  if (!policy.mergeEnabled) {
    return {
      action: "resumeMerge",
      note:
        mergeState === "OFF_POLICY"
          ? null
          : "Les fusions resteront à l'arrêt tant que l'autre raison indiquée plus haut n'est pas levée.",
    };
  }
  if (mergeState === "ACTIVE") return { action: "suspendMerge", note: null };
  return { action: null, note: null };
}

// ── Sites ────────────────────────────────────────────────────

const RULE_SHORT: Partial<Record<AutopilotRule, string>> = {
  REPO_NOT_LINKED: "aucun dépôt relié",
  KILL_SWITCH: "autopilote coupé",
  SITE_DISABLED: "coupé pour ce site",
};

const MERGE_RULE_SHORT: Partial<Record<AutopilotRule, string>> = {
  SITE_PAUSED: "fusions suspendues pour ce site",
  MERGE_DISABLED: "fusions coupées",
  KILL_SWITCH: "autopilote coupé",
  SITE_DISABLED: "coupé pour ce site",
  REPO_NOT_LINKED: "aucun dépôt relié",
  MERGE_TOKEN_MISSING: "autorisation de mise en ligne absente",
};

const ruleLabel = (rule: string, short: Partial<Record<AutopilotRule, string>>): string =>
  short[rule as AutopilotRule] ?? RULE_LABELS[rule as AutopilotRule] ?? "raison inconnue";

/** Raison courte pour laquelle un site est inactif ; null s'il est actif. */
export function siteInactiveLabel(site: Pick<SiteSummaryDto, "active" | "inactiveReason" | "repoLinked">): string | null {
  if (site.active) return null;
  if (site.inactiveReason) return ruleLabel(site.inactiveReason, RULE_SHORT);
  return site.repoLinked ? "inactif" : RULE_SHORT.REPO_NOT_LINKED!;
}

/**
 * « Fusions actives » ou « Fusions à l'arrêt : raison ». Jamais « actives » si l'état global des fusions n'est pas ACTIVE,
 * même si le site, pris seul, pourrait fusionner.
 */
export function siteMergeLabel(
  site: Pick<SiteSummaryDto, "mergeActive" | "mergeInactiveReason" | "paused">,
  mergeState: MergeState,
  state: GeneralState = "ACTIVE",
): string {
  if (state !== "ACTIVE") return `Fusions à l'arrêt : ${generalStopReason(state)}`;
  const globalReason = mergeStopReason(mergeState);
  if (globalReason) return `Fusions à l'arrêt : ${globalReason}`;
  if (site.mergeActive) return "Fusions actives";
  const reason = site.mergeInactiveReason ? ruleLabel(site.mergeInactiveReason, MERGE_RULE_SHORT) : site.paused ? MERGE_RULE_SHORT.SITE_PAUSED! : null;
  return reason ? `Fusions à l'arrêt : ${reason}` : "Fusions à l'arrêt";
}

/** Adresse des réglages d'un site (identifiant encodé). */
export const siteSettingsHref = (siteId: string) => `/seo/${encodeURIComponent(siteId)}/parametres#autopilote`;

// ── Mise en forme ────────────────────────────────────────────

/** « 30 $ », « 12,50 $ » (espace insécable avant le symbole). */
export function formatUsd(n: number): string {
  const fixed = Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ",");
  const [int, dec] = fixed.split(",");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${dec ? `${grouped},${dec}` : grouped} $`;
}

/** Dépense du mois, ou « non mesurable pour l'instant ». */
export const formatSpent = (n: number | null) => (n === null ? "non mesurable pour l'instant" : formatUsd(n));

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « 2026-11-16 » -> « 16 novembre 2026 » ; texte inchangé si ce n'est pas une date. */
export function formatDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  if (!m || !isValidIsoDay(`${m[1]}-${m[2]}-${m[3]}`)) return day;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** Date ISO complète -> jour en toutes lettres (fuseau UTC, comme la date de bascule). */
export function formatIsoDate(iso: string | null): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : formatDay(new Date(t).toISOString().slice(0, 10));
}
