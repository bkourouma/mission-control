/**
 * Logique pure des règles personnalisées : état du formulaire, validation par les schémas du contrat, construction des
 * entrées de création et de modification (champs changés seulement), aperçu en direct et limite de règles.
 */
import {
  ALERT_RULE_TARGET_LABELS,
  MAX_ALERT_RULES_PER_SITE,
  alertRuleCreateSchema,
  alertRuleUpdateSchema,
  canAddAlertRule,
  describeAlertRule,
  type AlertRuleCondition,
  type AlertRuleCreate,
  type AlertRuleDevice,
  type AlertRuleTarget,
  type AlertRuleUpdate,
  type SeoAlertRuleDto,
} from "@/lib/seo/alerts/types";
import type { KeywordChoice } from "./api-types";

export const RULE_LIMIT_MESSAGE = `Vous avez atteint la limite de ${MAX_ALERT_RULES_PER_SITE} règles personnalisées.`;
export const RULE_LIMIT_HELP = "Supprimez une règle pour en créer une nouvelle : une règle désactivée compte toujours dans la limite.";

/** Choix d'appareil du formulaire : texte vide = les deux appareils. */
export type RuleDeviceChoice = "" | AlertRuleDevice;
export const RULE_DEVICE_OPTIONS: Array<{ value: RuleDeviceChoice; label: string }> = [
  { value: "", label: "Les deux appareils" },
  { value: "desktop", label: "Ordinateur" },
  { value: "mobile", label: "Mobile" },
];

export function deviceLabel(device: AlertRuleDevice | null | undefined): string {
  return RULE_DEVICE_OPTIONS.find((o) => o.value === (device ?? ""))?.label ?? "Les deux appareils";
}

/** Valeurs du formulaire d'une règle ; le seuil est un texte (saisie en cours). */
export interface RuleForm {
  name: string;
  target: AlertRuleTarget;
  keywordId: string;
  tag: string;
  condition: AlertRuleCondition;
  threshold: string;
  device: RuleDeviceChoice;
  enabled: boolean;
}

export type RuleField = "name" | "target" | "keywordId" | "tag" | "condition" | "threshold" | "device" | "form";
export type RuleErrors = Partial<Record<RuleField, string>>;

export function emptyRuleForm(): RuleForm {
  return { name: "", target: "keyword", keywordId: "", tag: "", condition: "drop", threshold: "5", device: "", enabled: true };
}

export function ruleToForm(rule: SeoAlertRuleDto): RuleForm {
  return {
    name: rule.name,
    target: rule.target,
    keywordId: rule.keywordId ?? "",
    tag: rule.tag ?? "",
    condition: rule.condition,
    threshold: String(rule.threshold),
    device: rule.device ?? "",
    enabled: rule.enabled,
  };
}

/** Changement de cible : l'autre champ est vidé (le contrat refuse une règle qui porte les deux). */
export function withTarget(form: RuleForm, target: AlertRuleTarget): RuleForm {
  return target === form.target ? form : { ...form, target, keywordId: "", tag: "" };
}

const FIELDS: RuleField[] = ["name", "target", "keywordId", "tag", "condition", "threshold", "device", "form"];

/** Erreurs du schéma rangées par champ (première erreur de chaque champ) ; une erreur sans champ va dans « form ». */
export function issuesToErrors(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): RuleErrors {
  const errors: RuleErrors = {};
  for (const issue of issues) {
    const head = String(issue.path[0] ?? "form");
    const field = (FIELDS as string[]).includes(head) ? (head as RuleField) : "form";
    errors[field] ??= issue.message;
  }
  return errors;
}

/** Seuil saisi → entier ; null si le texte n'est pas un entier positif. */
export function parseThreshold(text: string): number | null {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

function thresholdError(text: string): string {
  return text.trim() === "" ? "Saisissez un seuil entre 1 et 100." : "Entier attendu.";
}

/** Valeur envoyée au contrat pour l'appareil : null = les deux. */
const deviceValue = (d: RuleDeviceChoice): AlertRuleDevice | null => (d === "" ? null : d);

export type RuleBuild<T> = { ok: true; input: T } | { ok: false; errors: RuleErrors };

/** Entrée de création validée par `alertRuleCreateSchema`. */
export function buildRuleCreate(form: RuleForm): RuleBuild<AlertRuleCreate> {
  const threshold = parseThreshold(form.threshold);
  const candidate = {
    name: form.name,
    target: form.target,
    keywordId: form.target === "keyword" ? form.keywordId || null : null,
    tag: form.target === "tag" ? form.tag || null : null,
    condition: form.condition,
    threshold: threshold ?? Number.NaN,
    device: deviceValue(form.device),
    enabled: form.enabled,
  };
  const r = alertRuleCreateSchema.safeParse(candidate);
  if (r.success && threshold !== null) return { ok: true, input: r.data };
  const errors = r.success ? {} : issuesToErrors(r.error.issues);
  if (threshold === null) errors.threshold = thresholdError(form.threshold);
  // Le contrôle de la cible n'a pas lieu quand un autre champ est invalide : on le refait pour tout signaler d'un coup.
  if (form.target === "keyword" && !form.keywordId) errors.keywordId ??= "Choisissez un mot-clé.";
  if (form.target === "tag" && !form.tag) errors.tag ??= "Choisissez une étiquette.";
  return { ok: false, errors };
}

/**
 * Modification : seuls les champs changés sont envoyés. Si la cible change, le champ de la nouvelle cible est envoyé et
 * l'autre est mis à null ; si la cible ne change pas, seul le mot-clé ou l'étiquette modifié part.
 */
export function buildRuleUpdate(rule: SeoAlertRuleDto, form: RuleForm): RuleBuild<AlertRuleUpdate> {
  const threshold = parseThreshold(form.threshold);
  const update: Record<string, unknown> = {};
  if (form.name.trim() !== rule.name) update.name = form.name;
  if (form.target !== rule.target) {
    update.target = form.target;
    update.keywordId = form.target === "keyword" ? form.keywordId || null : null;
    update.tag = form.target === "tag" ? form.tag || null : null;
  } else if (form.target === "keyword" && form.keywordId !== (rule.keywordId ?? "")) {
    update.keywordId = form.keywordId || null;
  } else if (form.target === "tag" && form.tag.trim().toLowerCase() !== (rule.tag ?? "")) {
    update.tag = form.tag || null;
  }
  if (form.condition !== rule.condition) update.condition = form.condition;
  if (threshold === null || threshold !== rule.threshold) update.threshold = threshold ?? Number.NaN;
  if (deviceValue(form.device) !== rule.device) update.device = deviceValue(form.device);
  if (form.enabled !== rule.enabled) update.enabled = form.enabled;

  if (Object.keys(update).length === 0) return { ok: false, errors: { form: "Aucune modification à enregistrer." } };
  const r = alertRuleUpdateSchema.safeParse(update);
  if (r.success && threshold !== null) return { ok: true, input: r.data };
  const errors = r.success ? {} : issuesToErrors(r.error.issues);
  if (threshold === null) errors.threshold = thresholdError(form.threshold);
  return { ok: false, errors };
}

/** Vrai si le formulaire diffère de la règle enregistrée (même de façon invalide). */
export function ruleFormChanged(rule: SeoAlertRuleDto, form: RuleForm): boolean {
  const built = buildRuleUpdate(rule, form);
  return built.ok || built.errors.form === undefined;
}

/** Cible lisible : « Un mot-clé : velo route », « Les mots-clés d'une étiquette : prioritaire ». */
export function ruleTargetText(rule: Pick<SeoAlertRuleDto, "target" | "keywordId" | "tag">, keywords: readonly KeywordChoice[]): string {
  const label = ALERT_RULE_TARGET_LABELS[rule.target];
  const value = rule.target === "keyword" ? (keywords.find((k) => k.id === rule.keywordId)?.keyword ?? "mot-clé introuvable") : (rule.tag ?? "");
  return value ? `${label} : ${value}` : label;
}

export interface RulePreview {
  /** « Perd 5 places ou plus (mobile) » ; null tant que le seuil n'est pas valide. */
  sentence: string | null;
  /** « pour le mot-clé « velo route » » ou une invite à choisir. */
  targetText: string;
}

/** Aperçu en direct de la règle en cours de saisie. */
export function previewRule(form: RuleForm, keywords: readonly KeywordChoice[]): RulePreview {
  const n = parseThreshold(form.threshold);
  const sentence = n !== null && n >= 1 && n <= 100 ? describeAlertRule({ condition: form.condition, threshold: n, device: deviceValue(form.device) }) : null;
  let targetText: string;
  if (form.target === "keyword") {
    const kw = keywords.find((k) => k.id === form.keywordId)?.keyword;
    targetText = kw ? `pour le mot-clé « ${kw} »` : "pour le mot-clé (à choisir)";
  } else {
    const tag = form.tag.trim().toLowerCase();
    targetText = tag ? `pour les mots-clés de l'étiquette « ${tag} »` : "pour une étiquette (à choisir)";
  }
  return { sentence, targetText };
}

export interface RuleLimit {
  count: number;
  max: number;
  canAdd: boolean;
  /** « 3 sur 10 règles » */
  label: string;
  /** Explication quand la limite est atteinte, sinon null. */
  reason: string | null;
}

export function ruleLimit(count: number): RuleLimit {
  const canAdd = canAddAlertRule(count);
  return {
    count,
    max: MAX_ALERT_RULES_PER_SITE,
    canAdd,
    label: `${count} sur ${MAX_ALERT_RULES_PER_SITE} règles`,
    reason: canAdd ? null : `${RULE_LIMIT_MESSAGE} ${RULE_LIMIT_HELP}`,
  };
}

/** Remplace (ou ajoute) une règle dans la liste, en gardant l'ordre. */
export function upsertRule(list: readonly SeoAlertRuleDto[], rule: SeoAlertRuleDto): SeoAlertRuleDto[] {
  return list.some((r) => r.id === rule.id) ? list.map((r) => (r.id === rule.id ? rule : r)) : [...list, rule];
}
