/**
 * Planification des relevés de visibilité IA : partie pure (types, validation, calcul du prochain passage).
 * Aucun accès à la base ni au réseau : tout est testable sans serveur.
 */
import { z } from "zod";

export const SCHEDULE_FREQUENCIES = ["none", "weekly", "monthly"] as const;
export type ScheduleFrequency = (typeof SCHEDULE_FREQUENCIES)[number];

/** Heure fixe (UTC) des passages automatiques : 06:00 UTC. */
export const SCHEDULE_HOUR_UTC = 6;
/** Coût maximal d'un relevé : de 0,01 $ à 50 $. */
export const SCHEDULE_MIN_COST_USD = 0.01;
export const SCHEDULE_MAX_COST_USD = 50;
export const SCHEDULE_DEFAULT_DAY = 1;

export const FREQUENCY_LABELS: Record<ScheduleFrequency, string> = { none: "Aucune", weekly: "Chaque semaine", monthly: "Chaque mois" };
export const WEEKDAY_LABELS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;

/** Réglage tel que l'écran et l'API l'échangent. */
export interface ScheduleDto {
  /** `false` : aucune planification enregistrée (valeurs par défaut). */
  exists: boolean;
  frequency: ScheduleFrequency;
  day: number;
  maxCostUsd: number | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastRunId: string | null;
  lastError: string | null;
}

/** Réponse de `GET`/`PUT .../planification`. `remainingUsd` : reste du plafond mensuel d'IA, `null` si indisponible. */
export interface ScheduleResponse {
  schedule: ScheduleDto;
  remainingUsd: number | null;
}

export const DEFAULT_SCHEDULE: ScheduleDto = {
  exists: false,
  frequency: "none",
  day: SCHEDULE_DEFAULT_DAY,
  maxCostUsd: null,
  lastRunAt: null,
  nextRunAt: null,
  lastRunId: null,
  lastError: null,
};

export const isScheduleFrequency = (v: unknown): v is ScheduleFrequency => typeof v === "string" && (SCHEDULE_FREQUENCIES as readonly string[]).includes(v);

/** Valeurs maximales du jour selon la fréquence (hebdomadaire : 7 ; mensuelle et aucune : 28). */
export const maxDayFor = (frequency: ScheduleFrequency): number => (frequency === "weekly" ? 7 : 28);

const MSG_COST_REQUIRED = "Fixez un coût maximal par relevé avant d'activer les relevés automatiques : sans lui, aucun relevé n'est lancé.";

export const scheduleInputSchema = z
  .object({
    frequency: z.enum(SCHEDULE_FREQUENCIES, { message: "La fréquence doit être « aucune », « hebdomadaire » ou « mensuelle »." }),
    day: z.number({ message: "Le jour doit être un nombre entier." }).int("Le jour doit être un nombre entier.").default(SCHEDULE_DEFAULT_DAY),
    maxCostUsd: z
      .number({ message: "Le coût maximal doit être un nombre." })
      .finite("Le coût maximal doit être un nombre.")
      .min(SCHEDULE_MIN_COST_USD, "Le coût maximal doit être d'au moins 0,01 $.")
      .max(SCHEDULE_MAX_COST_USD, `Le coût maximal ne peut pas dépasser ${SCHEDULE_MAX_COST_USD} $ par relevé.`)
      .nullable()
      .default(null),
  })
  .strict()
  .superRefine((v, ctx) => {
    const max = maxDayFor(v.frequency);
    if (v.day < 1 || v.day > max) {
      ctx.addIssue({
        code: "custom",
        path: ["day"],
        message: v.frequency === "weekly" ? "Le jour de la semaine doit être compris entre 1 (lundi) et 7 (dimanche)." : "Le jour du mois doit être compris entre 1 et 28.",
      });
    }
    if (v.frequency !== "none" && v.maxCostUsd === null) ctx.addIssue({ code: "custom", path: ["maxCostUsd"], message: MSG_COST_REQUIRED });
  });

export type ScheduleInput = z.infer<typeof scheduleInputSchema>;

/** Valide un corps brut : renvoie l'entrée nettoyée (coût arrondi au cent) ou le premier message d'erreur en français. */
export function parseScheduleInput(raw: unknown): { ok: true; value: ScheduleInput } | { ok: false; message: string } {
  const r = scheduleInputSchema.safeParse(raw);
  if (!r.success) return { ok: false, message: r.error.issues[0]?.message ?? "Réglage invalide." };
  const v = r.data;
  return { ok: true, value: { ...v, maxCostUsd: v.maxCostUsd === null ? null : Math.round(v.maxCostUsd * 100) / 100 } };
}

/**
 * Prochain passage STRICTEMENT après `after`, en UTC à 06:00. `none` : null.
 * Hebdomadaire : `day` 1 = lundi … 7 = dimanche. Mensuelle : `day` 1 à 28 (jamais de fin de mois courte à gérer).
 * Un jour hors bornes est ramené dans les bornes (la validation en amont les refuse).
 */
export function computeNextRunAt(frequency: ScheduleFrequency, day: number, after: Date): Date | null {
  if (frequency === "none") return null;
  const d = Math.min(Math.max(Math.trunc(Number.isFinite(day) ? day : 1), 1), maxDayFor(frequency));
  const y = after.getUTCFullYear();
  const m = after.getUTCMonth();
  if (frequency === "weekly") {
    for (let i = 0; i <= 7; i++) {
      const c = new Date(Date.UTC(y, m, after.getUTCDate() + i, SCHEDULE_HOUR_UTC));
      const isoWeekday = c.getUTCDay() === 0 ? 7 : c.getUTCDay();
      if (isoWeekday === d && c.getTime() > after.getTime()) return c;
    }
  }
  for (let i = 0; i <= 1; i++) {
    const c = new Date(Date.UTC(y, m + i, d, SCHEDULE_HOUR_UTC));
    if (c.getTime() > after.getTime()) return c;
  }
  return new Date(Date.UTC(y, m + 2, d, SCHEDULE_HOUR_UTC));
}

/** Un coût maximal exploitable pour un relevé automatique : fini et strictement positif. */
export const hasUsableMaxCost = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

export const messageQuoteAboveMax = (quoteUsd: number, maxUsd: number): string =>
  `Le devis de ce relevé (${fmtUsd(quoteUsd)}) dépasse le coût maximal fixé (${fmtUsd(maxUsd)}) : relevé non lancé.`;

export const MESSAGE_GENERIC_FAILURE = "Le relevé automatique n'a pas pu être lancé (erreur inattendue). Le prochain passage reste prévu.";

function fmtUsd(n: number): string {
  return `${(Number.isFinite(n) ? n : 0).toFixed(2).replace(".", ",")} $`;
}
