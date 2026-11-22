import {
  DEFAULT_EDITORIAL_RULES_PATHS,
  NEVER_AUTO_APPROVED_KINDS,
  NEVER_AUTO_APPROVED_SOURCES,
  POLICY_LIMITS,
} from "@/lib/seo/autopilote/types";
import type { SitePolicyPatch } from "@/lib/seo/autopilote/schemas";
import {
  EFFORT_LABELS,
  PRIORITY_LABELS,
  RECOMMENDATION_EFFORTS,
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  RECOMMENDATION_SOURCES,
  SOURCE_LABELS,
} from "@/lib/seo/superviseur/types";
import type { RecommendationEffort, RecommendationKind, RecommendationPriority, RecommendationSource } from "@/lib/seo/superviseur/types";
import {
  GENERAL_STATE_TITLES,
  KIND_DISPLAY,
  MERGE_STATE_HINTS,
  MERGE_STATE_LABELS,
  RULE_LABELS,
  generalStateReason,
  generalTechnicalDetail,
  mergeTechnicalDetail,
} from "../labels";
import type { SitePolicyResponse } from "../types";

/** Logique pure de la section « Autopilote » des paramètres d'un site : formulaire <-> surcharge, validation, textes d'état. */

// ── Brouillon du formulaire ──────────────────────────────────

/** Un réglage : `custom` faux = hérite du réglage général ; `value` est conservée pour qu'un aller-retour ne fasse rien perdre. */
export interface Field<T> {
  custom: boolean;
  value: T;
}

export interface SiteDraft {
  enabled: Field<boolean>;
  mergeEnabled: Field<boolean>;
  autoApproveKinds: Field<RecommendationKind[]>;
  autoApproveSources: Field<RecommendationSource[]>;
  autoApprovePriorities: Field<RecommendationPriority[]>;
  autoApproveEfforts: Field<RecommendationEffort[]>;
  maxApprovalsPerDay: Field<string>;
  maxOpenPrs: Field<string>;
  maxMergesPerDay: Field<string>;
  monthlyBudgetUsd: Field<string>;
  weeklyAnalysis: Field<boolean>;
  /** Listes saisies une valeur par ligne. */
  protectedPaths: Field<string>;
  editorialRulesPaths: Field<string>;
  keyPages: Field<string>;
  deployWorkflow: Field<string>;
}
export type FieldKey = keyof SiteDraft;

export const FIELD_KEYS: readonly FieldKey[] = [
  "enabled",
  "mergeEnabled",
  "autoApproveKinds",
  "autoApproveSources",
  "autoApprovePriorities",
  "autoApproveEfforts",
  "maxApprovalsPerDay",
  "maxOpenPrs",
  "maxMergesPerDay",
  "monthlyBudgetUsd",
  "weeklyAnalysis",
  "protectedPaths",
  "editorialRulesPaths",
  "keyPages",
  "deployWorkflow",
];

/** Libellés courts, repris dans les messages d'erreur (mêmes termes que ceux du serveur). */
export const FIELD_LABELS: Record<FieldKey, string> = {
  enabled: "Autopilote activé pour ce site",
  mergeEnabled: "Fusions autorisées pour ce site",
  autoApproveKinds: "Types d'actions approuvés",
  autoApproveSources: "Sources approuvées",
  autoApprovePriorities: "Priorités approuvées",
  autoApproveEfforts: "Efforts approuvés",
  maxApprovalsPerDay: "Approbations par jour",
  maxOpenPrs: "Propositions ouvertes",
  maxMergesPerDay: "Fusions par jour",
  monthlyBudgetUsd: "Budget IA mensuel du site",
  weeklyAnalysis: "Analyse hebdomadaire",
  protectedPaths: "Chemins protégés du dépôt",
  editorialRulesPaths: "Fichiers de règles éditoriales",
  keyPages: "Pages clés",
  deployWorkflow: "Fichier de mise en ligne (workflow)",
};

type Values = { [K in FieldKey]: SiteDraft[K]["value"] };

// ── Listes <-> texte multi-lignes ────────────────────────────

/** Texte -> valeurs : une par ligne, espaces retirés, lignes vides et doublons écartés. */
export function parseLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}

export function linesToText(list: readonly string[]): string {
  return list.join("\n");
}

// ── Valeurs héritées et construction du brouillon ────────────

const withoutManual = <T extends RecommendationKind>(list: readonly T[]): T[] =>
  list.filter((k) => !(NEVER_AUTO_APPROVED_KINDS as readonly string[]).includes(k));

/** Origines jamais approuvées seules (POSITIONS) : retirées de ce qui est affiché ou envoyé, même si la base les contient encore. */
export const isNeverAutoSource = (v: string) => (NEVER_AUTO_APPROVED_SOURCES as readonly string[]).includes(v);
const withoutNeverSources = <T extends string>(list: readonly T[]): T[] => list.filter((v) => !isNeverAutoSource(v));

/** Valeurs qui s'appliquent quand un réglage est « comme le réglage général ». */
export function inheritedValues(resp: SitePolicyResponse): Values {
  const g = resp.global;
  return {
    enabled: g.enabled,
    mergeEnabled: g.mergeEnabled,
    autoApproveKinds: withoutManual(g.autoApproveKinds),
    autoApproveSources: withoutNeverSources(g.autoApproveSources),
    autoApprovePriorities: [...g.autoApprovePriorities],
    autoApproveEfforts: [...g.autoApproveEfforts],
    maxApprovalsPerDay: String(g.maxApprovalsPerDay),
    maxOpenPrs: String(g.maxOpenPrs),
    maxMergesPerDay: String(g.maxMergesPerDay),
    monthlyBudgetUsd: String(g.siteMonthlyBudgetUsd),
    weeklyAnalysis: g.weeklyAnalysis,
    protectedPaths: "",
    editorialRulesPaths: linesToText(DEFAULT_EDITORIAL_RULES_PATHS),
    keyPages: "/",
    deployWorkflow: "",
  };
}

/** Brouillon correspondant à l'état enregistré : un champ de la surcharge à `null` hérite. */
export function draftFromResponse(resp: SitePolicyResponse): SiteDraft {
  const inh = inheritedValues(resp);
  const o = resp.override;
  const pick = <T>(saved: T | null | undefined, inherited: T): Field<T> =>
    saved === null || saved === undefined ? { custom: false, value: inherited } : { custom: true, value: saved };
  const num = (saved: number | null | undefined, inherited: string): Field<string> =>
    saved === null || saved === undefined ? { custom: false, value: inherited } : { custom: true, value: String(saved) };
  const text = (saved: string[] | null | undefined, inherited: string): Field<string> =>
    saved === null || saved === undefined ? { custom: false, value: inherited } : { custom: true, value: linesToText(saved) };
  return {
    enabled: pick(o?.enabled, inh.enabled),
    mergeEnabled: pick(o?.mergeEnabled, inh.mergeEnabled),
    autoApproveKinds: o?.autoApproveKinds ? { custom: true, value: withoutManual(o.autoApproveKinds) } : { custom: false, value: inh.autoApproveKinds },
    autoApproveSources: o?.autoApproveSources ? { custom: true, value: withoutNeverSources(o.autoApproveSources) } : { custom: false, value: inh.autoApproveSources },
    autoApprovePriorities: pick(o?.autoApprovePriorities, inh.autoApprovePriorities),
    autoApproveEfforts: pick(o?.autoApproveEfforts, inh.autoApproveEfforts),
    maxApprovalsPerDay: num(o?.maxApprovalsPerDay, inh.maxApprovalsPerDay),
    maxOpenPrs: num(o?.maxOpenPrs, inh.maxOpenPrs),
    maxMergesPerDay: num(o?.maxMergesPerDay, inh.maxMergesPerDay),
    monthlyBudgetUsd: num(o?.monthlyBudgetUsd, inh.monthlyBudgetUsd),
    weeklyAnalysis: pick(o?.weeklyAnalysis, inh.weeklyAnalysis),
    protectedPaths: text(o?.protectedPaths, inh.protectedPaths),
    editorialRulesPaths: text(o?.editorialRulesPaths, inh.editorialRulesPaths),
    keyPages: text(o?.keyPages, inh.keyPages),
    deployWorkflow:
      o?.deployWorkflow === null || o?.deployWorkflow === undefined
        ? { custom: false, value: inh.deployWorkflow }
        : { custom: true, value: o.deployWorkflow },
  };
}

// ── Enregistrement : seuls les champs modifiés partent ───────

const ENUM_ORDER = {
  autoApproveKinds: RECOMMENDATION_KINDS as readonly string[],
  autoApproveSources: RECOMMENDATION_SOURCES as readonly string[],
  autoApprovePriorities: RECOMMENDATION_PRIORITIES as readonly string[],
  autoApproveEfforts: RECOMMENDATION_EFFORTS as readonly string[],
} as const;

/** Nombre saisi (virgule décimale acceptée) ; NaN si le texte n'est pas un nombre. */
export function parseNumber(text: string): number {
  const t = text.trim().replace(",", ".");
  return t === "" ? Number.NaN : Number(t);
}

/** Valeur envoyée au serveur pour un champ (forme canonique : sert aussi à comparer deux brouillons). */
function serialize(key: FieldKey, value: unknown): unknown {
  switch (key) {
    case "enabled":
    case "mergeEnabled":
    case "weeklyAnalysis":
      return value;
    case "autoApproveKinds":
    case "autoApproveSources":
    case "autoApprovePriorities":
    case "autoApproveEfforts": {
      const list = value as string[];
      const kept =
        key === "autoApproveKinds"
          ? list.filter((k) => !(NEVER_AUTO_APPROVED_KINDS as readonly string[]).includes(k))
          : key === "autoApproveSources"
            ? list.filter((v) => !isNeverAutoSource(v))
            : list;
      return ENUM_ORDER[key].filter((v) => kept.includes(v));
    }
    case "maxApprovalsPerDay":
    case "maxOpenPrs":
    case "maxMergesPerDay":
    case "monthlyBudgetUsd":
      return parseNumber(value as string);
    case "protectedPaths":
    case "editorialRulesPaths":
    case "keyPages":
      return parseLines(value as string);
    case "deployWorkflow":
      return (value as string).trim();
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Vrai si le champ du brouillon diffère de l'état enregistré. */
export function fieldChanged(key: FieldKey, initial: SiteDraft, draft: SiteDraft): boolean {
  const a = initial[key] as Field<unknown>;
  const b = draft[key] as Field<unknown>;
  if (a.custom !== b.custom) return true;
  if (!b.custom) return false;
  return !same(serialize(key, a.value), serialize(key, b.value));
}

/** Corps du PUT : uniquement les champs modifiés ; repasser en « comme le réglage général » envoie `null`. */
export function buildSitePatch(initial: SiteDraft, draft: SiteDraft): SitePolicyPatch {
  const patch: Record<string, unknown> = {};
  for (const key of FIELD_KEYS) {
    if (!fieldChanged(key, initial, draft)) continue;
    const f = draft[key] as Field<unknown>;
    patch[key] = f.custom ? serialize(key, f.value) : null;
  }
  return patch as SitePolicyPatch;
}

export const hasDraftChanges = (initial: SiteDraft, draft: SiteDraft): boolean => FIELD_KEYS.some((k) => fieldChanged(k, initial, draft));

// ── Validation côté navigateur (mêmes bornes que le serveur) ─

export type DraftErrors = Partial<Record<FieldKey, string>>;

const NUMBER_FIELDS = {
  maxApprovalsPerDay: POLICY_LIMITS.maxApprovalsPerDay,
  maxOpenPrs: POLICY_LIMITS.maxOpenPrs,
  maxMergesPerDay: POLICY_LIMITS.maxMergesPerDay,
} as const;

function numberError(label: string, text: string, limit: { min: number; max: number }, integer: boolean): string | null {
  const n = parseNumber(text);
  if (!Number.isFinite(n)) return integer ? `${label} : un nombre est attendu.` : `${label} : un montant est attendu.`;
  if (integer && !Number.isInteger(n)) return `${label} : un nombre entier est attendu.`;
  if (n < limit.min) return integer ? `${label} : ${limit.min} au minimum.` : `${label} : ${limit.min} $ au minimum.`;
  if (n > limit.max) return integer ? `${label} : ${limit.max} au maximum.` : `${label} : ${limit.max} $ au maximum.`;
  return null;
}

function globLineError(label: string, line: string): string | null {
  if (line.length > 200) return `${label} : « ${line.slice(0, 30)}… » dépasse 200 caractères.`;
  if (line.split("/").includes("..")) return `${label} : « ${line} » ne peut pas remonter dans les dossiers (« .. »).`;
  if (line.startsWith("/") || /^[a-z]:[\\/]/i.test(line)) return `${label} : « ${line} » doit être relatif à la racine du dépôt (sans « / » au début).`;
  return null;
}

function listError(key: "protectedPaths" | "editorialRulesPaths" | "keyPages", text: string): string | null {
  const label = FIELD_LABELS[key];
  const lines = parseLines(text);
  const max = key === "protectedPaths" ? 100 : 20;
  if (lines.length > max) return `${label} : ${max} valeurs au maximum.`;
  for (const line of lines) {
    if (key === "keyPages") {
      if (line.length > 300) return `${label} : « ${line.slice(0, 30)}… » dépasse 300 caractères.`;
      if ((!line.startsWith("/") || line.startsWith("//")) && !/^https?:\/\//i.test(line)) return `${label} : « ${line} » doit être un chemin du site (/tarifs) ou une adresse http(s).`;
    } else {
      const err = globLineError(label, line);
      if (err) return err;
    }
  }
  return null;
}

/** Erreurs par champ ; seuls les champs personnalisés sont contrôlés. */
export function validateDraft(draft: SiteDraft): DraftErrors {
  const errors: DraftErrors = {};
  for (const key of Object.keys(NUMBER_FIELDS) as (keyof typeof NUMBER_FIELDS)[]) {
    if (!draft[key].custom) continue;
    const err = numberError(FIELD_LABELS[key], draft[key].value, NUMBER_FIELDS[key], true);
    if (err) errors[key] = err;
  }
  if (draft.monthlyBudgetUsd.custom) {
    const err = numberError(FIELD_LABELS.monthlyBudgetUsd, draft.monthlyBudgetUsd.value, POLICY_LIMITS.monthlyBudgetUsd, false);
    if (err) errors.monthlyBudgetUsd = err;
  }
  for (const key of ["protectedPaths", "editorialRulesPaths", "keyPages"] as const) {
    if (!draft[key].custom) continue;
    const err = listError(key, draft[key].value);
    if (err) errors[key] = err;
  }
  if (draft.deployWorkflow.custom) {
    const v = draft.deployWorkflow.value.trim();
    if (!v) errors.deployWorkflow = `${FIELD_LABELS.deployWorkflow} : indiquez un nom de fichier, ou revenez au réglage général.`;
    else if (v.length > 200) errors.deployWorkflow = `${FIELD_LABELS.deployWorkflow} : 200 caractères au maximum.`;
  }
  return errors;
}

// ── Affichage de la valeur héritée ───────────────────────────

const onOff = (v: boolean) => (v ? "activé" : "désactivé");

function listOf<T extends string>(list: readonly T[], labels: Record<T, string>): string {
  return list.length ? list.map((v) => labels[v]).join(", ") : "aucun";
}

/** Valeur héritée, en français, pour « Comme le réglage général (…) ». */
export function inheritedText(key: FieldKey, resp: SitePolicyResponse): string {
  const g = resp.global;
  const e = resp.effective;
  switch (key) {
    case "enabled":
      return onOff(g.enabled);
    case "mergeEnabled":
      return onOff(g.mergeEnabled);
    case "autoApproveKinds":
      return listOf(withoutManual(g.autoApproveKinds), KIND_DISPLAY);
    case "autoApproveSources":
      return listOf(withoutNeverSources(g.autoApproveSources), SOURCE_LABELS);
    case "autoApprovePriorities":
      return listOf(g.autoApprovePriorities, PRIORITY_LABELS);
    case "autoApproveEfforts":
      return listOf(g.autoApproveEfforts, EFFORT_LABELS);
    case "maxApprovalsPerDay":
      return `${g.maxApprovalsPerDay} par jour`;
    case "maxOpenPrs":
      return `${g.maxOpenPrs} en même temps`;
    case "maxMergesPerDay":
      return `${g.maxMergesPerDay} par jour`;
    case "monthlyBudgetUsd":
      return `${g.siteMonthlyBudgetUsd} $ par mois`;
    case "weeklyAnalysis":
      return `${onOff(g.weeklyAnalysis)}, tous les ${g.weeklyAnalysisIntervalDays} jours`;
    case "protectedPaths":
      return `aucun en plus des ${e.protectedPaths.length} chemins déjà protégés`;
    case "editorialRulesPaths":
      return "les fichiers habituels sont cherchés";
    case "keyPages":
      return "la page d'accueil seulement";
    case "deployWorkflow":
      return "détecté automatiquement";
  }
}

// ── État effectif en tête de section ─────────────────────────

export interface StateLink {
  href: string;
  label: string;
}

export interface StateReason {
  text: string;
  link?: StateLink;
  /** Nom exact du réglage du serveur : affiché seulement dans un bloc repliable « Détail technique ». */
  technical?: string;
}

export interface SiteStateView {
  working: boolean;
  title: string;
  reasons: StateReason[];
}

export const GLOBAL_SETTINGS_HREF = "/seo/autopilote/reglages";
export const JOURNAL_HREF = "/seo/autopilote";
export const ENABLED_ANCHOR = "autopilote-site-enabled";

/** « L'autopilote travaille sur ce site » ou la raison, en français clair. Un arrêt sur le serveur passe avant le reste. */
export function describeWorking(resp: SitePolicyResponse): SiteStateView {
  const { state, effective } = resp;
  const title = "L'autopilote ne travaille pas sur ce site";
  if (state !== "ACTIVE") {
    const technical = generalTechnicalDetail(state) ?? undefined;
    return { working: false, title, reasons: [{ text: `${GENERAL_STATE_TITLES[state]}. ${generalStateReason(state, resp.mergeState)}`, technical }] };
  }
  if (effective.active) return { working: true, title: "L'autopilote travaille sur ce site", reasons: [] };
  switch (effective.inactiveReason) {
    case "REPO_NOT_LINKED":
      return {
        working: false,
        title,
        reasons: [
          {
            text: "Aucun dépôt n'est relié à ce site. Reliez son dépôt dans la section « Sources de données » ci-dessus.",
            link: { href: "#sources", label: "Aller aux sources de données" },
          },
        ],
      };
    case "SITE_DISABLED":
      return {
        working: false,
        title,
        reasons: [
          {
            text: "Vous l'avez coupé pour ce site. Il se rallume avec le réglage « Autopilote activé pour ce site » ci-dessous.",
            link: { href: `#${ENABLED_ANCHOR}`, label: "Aller à ce réglage" },
          },
        ],
      };
    case "KILL_SWITCH":
      return {
        working: false,
        title,
        reasons: [
          {
            text: "L'autopilote est coupé pour tous les sites (interrupteur général).",
            link: { href: GLOBAL_SETTINGS_HREF, label: "Ouvrir les réglages généraux" },
          },
        ],
      };
    default:
      return {
        working: false,
        title,
        reasons: [{ text: effective.inactiveReason ? RULE_LABELS[effective.inactiveReason] : "Une règle de votre politique l'en empêche." }],
      };
  }
}

/** Date et heure en français (UTC par défaut, soit l'heure de la Côte d'Ivoire). */
export function formatSince(iso: string, timeZone = "UTC"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone }).format(d);
}

export interface MergeStateView {
  merging: boolean;
  title: string;
  details: string[];
  /** Nom exact du réglage du serveur, pour le bloc repliable « Détail technique ». */
  technical?: string;
}

/** Fusions : actives, ou suspendues avec la raison (depuis quand et pourquoi pour une suspension). */
export function describeMerging(resp: SitePolicyResponse, timeZone = "UTC"): MergeStateView {
  const { effective, mergeState, override } = resp;
  if (resp.state !== "ACTIVE" || !effective.active) {
    return { merging: false, title: "Fusions à l'arrêt", details: ["Tant que l'autopilote ne travaille pas sur ce site, rien n'est fusionné."] };
  }
  if (effective.mergeActive && mergeState === "ACTIVE") return { merging: true, title: "Fusions automatiques actives", details: [] };

  const details: string[] = [];
  if (mergeState !== "ACTIVE") details.push(`${MERGE_STATE_LABELS[mergeState].replace(/\.+$/, "")}. ${MERGE_STATE_HINTS[mergeState]}`);
  const reason = effective.mergeInactiveReason;
  if (effective.paused || reason === "SITE_PAUSED") {
    const since = override?.pausedAt ? formatSince(override.pausedAt, timeZone) : "";
    const why = effective.pauseReason ?? override?.pauseReason ?? null;
    details.push(`Suspendues${since ? ` depuis le ${since}` : ""}${why ? ` : ${why}` : ""}.`);
    details.push("Les recommandations, les propositions de modification (PR) et les vérifications continuent ; rien n'est fusionné tant que vous ne reprenez pas.");
  } else if (reason === "MERGE_DISABLED") {
    if (mergeState === "ACTIVE") details.push("Les fusions automatiques sont coupées par vos réglages (pour ce site ou pour tous les sites).");
  } else if (reason) {
    details.push(RULE_LABELS[reason]);
  }
  if (details.length === 0) details.push("Une règle de votre politique empêche les fusions.");
  // « Suspendues » seulement si une personne a mis le site en pause ; sinon (réglage, serveur...) les fusions sont simplement à l'arrêt.
  const byPerson = Boolean(effective.paused || reason === "SITE_PAUSED");
  const technical = mergeTechnicalDetail(mergeState) ?? undefined;
  return { merging: false, title: byPerson ? "Fusions suspendues" : "Fusions à l'arrêt", details, technical };
}

// ── Suspension / reprise des fusions ─────────────────────────

export interface SuspensionCopy {
  buttonLabel: string;
  title: string;
  intro: string;
  points: string[];
  /** Réversibilité, dite clairement. */
  reversibility: string;
  confirmLabel: string;
  hasReason: boolean;
}

export function suspensionCopy(paused: boolean): SuspensionCopy {
  if (!paused) {
    return {
      buttonLabel: "Suspendre les fusions",
      title: "Suspendre les fusions de ce site ?",
      intro: "Rien ne sera fusionné sur ce site tant que vous ne reprendrez pas les fusions.",
      points: [
        "Les recommandations, les propositions de modification (PR), c'est-à-dire les modifications soumises à relecture avant d'être mises en ligne, et les vérifications continuent.",
        "Vous gardez la main : vous pouvez toujours fusionner une modification vous-même.",
      ],
      reversibility: "Réversible : « Reprendre les fusions » remet ce site en marche. Les autres sites ne sont pas touchés.",
      confirmLabel: "Suspendre les fusions",
      hasReason: true,
    };
  }
  return {
    buttonLabel: "Reprendre les fusions",
    title: "Reprendre les fusions de ce site ?",
    intro: "C'est généralement utile après un retour arrière, c'est-à-dire une modification annulée automatiquement après sa mise en ligne.",
    points: [
      "Avant de reprendre, vérifiez que le site fonctionne bien.",
      "Les modifications prêtes, vérifiées et dont les contrôles sont verts pourront de nouveau être fusionnées seules.",
    ],
    reversibility: "Réversible : vous pourrez de nouveau suspendre les fusions de ce site à tout moment.",
    confirmLabel: "Reprendre les fusions",
    hasReason: false,
  };
}

export const SUSPENSION_REASON_MAX = 300;
