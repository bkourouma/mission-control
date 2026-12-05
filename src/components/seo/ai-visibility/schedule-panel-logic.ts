/** Partie pure du panneau de planification : formulaire, saisie du coût, dates en français. Testée sans navigateur. */
import {
  maxDayFor,
  parseScheduleInput,
  SCHEDULE_DEFAULT_DAY,
  WEEKDAY_LABELS,
  type ScheduleDto,
  type ScheduleFrequency,
} from "@/lib/seo/ai-visibility/schedule-logic";

export interface ScheduleForm {
  frequency: ScheduleFrequency;
  day: number;
  /** Saisie brute du coût (virgule ou point acceptés) ; vide = aucun coût fixé. */
  cost: string;
}

export const formFromSchedule = (s: ScheduleDto): ScheduleForm => ({
  frequency: s.frequency,
  day: s.day,
  cost: s.maxCostUsd === null ? "" : String(s.maxCostUsd).replace(".", ","),
});

/** Saisie du coût : vide -> null ; sinon nombre (virgule acceptée) ; illisible -> NaN. */
export function parseCostInput(text: string): number | null {
  const t = text.replace(/\s/g, "").replace(",", ".").replace(/\$$/, "");
  if (t === "") return null;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : Number.NaN;
}

/** Changement de fréquence : ramène le jour dans les bornes de la nouvelle fréquence. */
export function withFrequency(form: ScheduleForm, frequency: ScheduleFrequency): ScheduleForm {
  const day = form.day >= 1 && form.day <= maxDayFor(frequency) ? form.day : SCHEDULE_DEFAULT_DAY;
  return { ...form, frequency, day };
}

/** Valide le formulaire : corps à envoyer, ou premier message d'erreur en français. */
export function validateForm(form: ScheduleForm): { ok: true; body: { frequency: ScheduleFrequency; day: number; maxCostUsd: number | null } } | { ok: false; message: string } {
  const cost = parseCostInput(form.cost);
  const r = parseScheduleInput({ frequency: form.frequency, day: form.day, maxCostUsd: cost });
  if (!r.ok) return { ok: false, message: r.message };
  return { ok: true, body: { frequency: r.value.frequency, day: r.value.day, maxCostUsd: r.value.maxCostUsd } };
}

export const isDirty = (form: ScheduleForm, saved: ScheduleDto): boolean => {
  const base = formFromSchedule(saved);
  return base.frequency !== form.frequency || base.day !== form.day || parseCostInput(base.cost) !== parseCostInput(form.cost);
};

export const dayLabel = (frequency: ScheduleFrequency, day: number): string =>
  frequency === "weekly" ? (WEEKDAY_LABELS[day - 1] ?? String(day)) : day === 1 ? "1er" : String(day);

/** Date et heure en français, dans le fuseau du navigateur (ou `timeZone` en test). `null` : « Aucun ». */
export function formatDateTimeFr(iso: string | null, timeZone?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "full", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(d);
}

/** Phrase de synthèse du réglage enregistré. */
export function describeSchedule(s: ScheduleDto): string {
  if (s.frequency === "none") return "Aucune planification : les relevés se lancent uniquement à votre demande.";
  const cost = s.maxCostUsd === null ? "" : ` (coût maximal ${s.maxCostUsd.toFixed(2).replace(".", ",")} $)`;
  return s.frequency === "weekly"
    ? `Un relevé automatique chaque ${dayLabel("weekly", s.day)}${cost}.`
    : `Un relevé automatique le ${dayLabel("monthly", s.day)} de chaque mois${cost}.`;
}
