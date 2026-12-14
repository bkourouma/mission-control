/**
 * Logique pure des réglages d'alertes d'un site : état du formulaire, validation par le schéma du contrat et
 * calcul des seuls champs modifiés à enregistrer.
 */
import {
  ALERT_SWITCH_KEYS,
  siteAlertSettingsUpdateSchema,
  type AlertSwitchKey,
  type SiteAlertSettings,
  type SiteAlertSettingsUpdate,
} from "@/lib/seo/alerts/types";

/** Seuils numériques des réglages, avec l'unité affichée et les bornes du contrat. */
export const SETTINGS_NUMBER_FIELDS = ["positionDropPlaces", "cannibalisationPlaces", "trafficDropPct", "trafficMinClicks", "newKeywordMinImpressions"] as const;
export type SettingsNumberField = (typeof SETTINGS_NUMBER_FIELDS)[number];

export const SETTINGS_NUMBER_META: Record<SettingsNumberField, { label: string; unit: string; min: number; max: number; hint: string }> = {
  positionDropPlaces: { label: "Places perdues", unit: "places", min: 1, max: 100, hint: "Une alerte est créée à partir de cette perte de places." },
  cannibalisationPlaces: {
    label: "Places perdues",
    unit: "places",
    min: 1,
    max: 100,
    hint: "Une alerte est créée quand la perte dépasse ce nombre de places (strictement), sur deux relevés de suite après le changement de page.",
  },
  trafficDropPct: { label: "Baisse minimale", unit: "%", min: 1, max: 100, hint: "Baisse des clics, en pourcentage, à partir de laquelle une alerte est créée." },
  trafficMinClicks: { label: "Clics minimum", unit: "clics", min: 0, max: 1_000_000, hint: "En dessous de ce nombre de clics par semaine, la baisse est ignorée." },
  newKeywordMinImpressions: { label: "Impressions minimum", unit: "impressions", min: 0, max: 1_000_000, hint: "Les requêtes moins vues que cela ne sont pas annoncées." },
};

/** Seuil rangé sous l'interrupteur concerné. */
export const SETTINGS_THRESHOLDS_BY_SWITCH: Partial<Record<AlertSwitchKey, SettingsNumberField[]>> = {
  positionDrop: ["positionDropPlaces"],
  cannibalisation: ["cannibalisationPlaces"],
  trafficDrop: ["trafficDropPct", "trafficMinClicks"],
  newKeywords: ["newKeywordMinImpressions"],
};

/** Interrupteurs présentés dans la liste des règles (le rappel des tâches a son propre groupe). */
export const RULE_SWITCH_KEYS: AlertSwitchKey[] = ALERT_SWITCH_KEYS.filter((k) => k !== "taskReminders");

/** Valeurs du formulaire : les nombres sont des textes (saisie en cours), les interrupteurs des booléens. */
export type SettingsForm = { enabled: boolean; priorityTag: string } & Record<AlertSwitchKey, boolean> & Record<SettingsNumberField, string>;

export function settingsToForm(s: SiteAlertSettings): SettingsForm {
  return {
    enabled: s.enabled,
    pageError: s.pageError,
    positionDrop: s.positionDrop,
    leaveTop10: s.leaveTop10,
    newKeywords: s.newKeywords,
    trafficDrop: s.trafficDrop,
    newBlockingIssue: s.newBlockingIssue,
    competitorAhead: s.competitorAhead,
    cannibalisation: s.cannibalisation,
    weeklyDigest: s.weeklyDigest,
    taskReminders: s.taskReminders,
    positionDropPlaces: String(s.positionDropPlaces),
    cannibalisationPlaces: String(s.cannibalisationPlaces),
    trafficDropPct: String(s.trafficDropPct),
    trafficMinClicks: String(s.trafficMinClicks),
    newKeywordMinImpressions: String(s.newKeywordMinImpressions),
    priorityTag: s.priorityTag,
  };
}

export type SettingsErrors = Partial<Record<SettingsNumberField | "priorityTag", string>>;

export interface SettingsDiff {
  /** Seuls les champs modifiés et valides ; vide s'il n'y a rien à enregistrer. */
  update: SiteAlertSettingsUpdate;
  errors: SettingsErrors;
  /** Au moins un champ diffère de l'état enregistré (même invalide). */
  changed: boolean;
  /** Enregistrement possible : quelque chose a changé et rien n'est invalide. */
  canSave: boolean;
}

/** Texte saisi → entier, ou un message d'erreur français. */
export function parseWholeNumber(text: string): { value: number } | { error: string } {
  const t = text.trim();
  if (t === "") return { error: "Saisissez un nombre entier." };
  if (!/^-?\d+$/.test(t)) return { error: "Entier attendu." };
  return { value: Number(t) };
}

/** Premier message d'erreur du schéma pour un seul champ. */
function schemaError<K extends keyof SiteAlertSettings>(key: K, value: SiteAlertSettings[K]): string | null {
  const r = siteAlertSettingsUpdateSchema.safeParse({ [key]: value });
  return r.success ? null : (r.error.issues[0]?.message ?? "Valeur invalide.");
}

/** Compare le formulaire aux réglages enregistrés : champs modifiés (convertis), erreurs par champ, état du bouton. */
export function diffSettings(saved: SiteAlertSettings, form: SettingsForm): SettingsDiff {
  const update: Record<string, boolean | number | string> = {};
  const errors: SettingsErrors = {};
  let changed = false;

  for (const key of ["enabled", ...ALERT_SWITCH_KEYS] as const) {
    if (form[key] !== saved[key]) {
      update[key] = form[key];
      changed = true;
    }
  }

  for (const key of SETTINGS_NUMBER_FIELDS) {
    const parsed = parseWholeNumber(form[key]);
    if ("error" in parsed) {
      errors[key] = parsed.error;
      changed = true;
      continue;
    }
    // « 05 » vaut 5 : seule une valeur différente compte comme une modification.
    if (parsed.value === saved[key]) continue;
    changed = true;
    const message = schemaError(key, parsed.value);
    if (message) errors[key] = message;
    else update[key] = parsed.value;
  }

  // L'étiquette est enregistrée en minuscules, sans espaces aux bords.
  const tag = form.priorityTag.trim().toLowerCase();
  if (tag !== saved.priorityTag) {
    changed = true;
    const message = schemaError("priorityTag", form.priorityTag);
    if (message) errors.priorityTag = message;
    else update.priorityTag = tag;
  }

  const hasErrors = Object.keys(errors).length > 0;
  return {
    update: hasErrors ? {} : (update as SiteAlertSettingsUpdate),
    errors,
    changed,
    canSave: changed && !hasErrors,
  };
}
