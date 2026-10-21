/**
 * Planification des audits : à quel moment un audit est dû. Logique PURE (ni base, ni horloge cachée) : l'instant courant et
 * les audits récents sont fournis par l'appelant. Les heures de lancement sont exprimées dans un fuseau (par défaut
 * `AUDIT_TIMEZONE`) ; le calcul est général et ne suppose ni décalage fixe ni absence d'heure d'été.
 */
import { AUDIT_TIMEZONE, auditStartOffsetMinutes, type AuditFrequencyValue } from "./types-settings";
import type { AuditStatusValue, AuditTriggerValue } from "./types";

/** Début du message d'erreur d'un audit arrêté en route (serveur coupé) : permet UNE reprise automatique le même jour. */
export const AUDIT_INTERRUPTED_PREFIX = "Audit interrompu";

/** Nombre d'échecs « interrompu » d'un même jour après lesquels on ne relance plus automatiquement. */
export const MAX_INTERRUPTED_RETRIES_PER_DAY = 2;

/** Un audit hebdomadaire manqué est rattrapé jusqu'à ce délai après l'instant prévu. */
export const WEEKLY_CATCHUP_MS = 2 * 24 * 3_600_000;

const MINUTE_MS = 60_000;

export type LocalParts = {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23
  minute: number;
  weekday: number; // 1 = lundi … 7 = dimanche
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      weekday: "short",
    });
    formatters.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function partsWithSeconds(date: Date, tz: string): LocalParts & { second: number } {
  const get: Record<string, string> = {};
  for (const p of formatterFor(tz).formatToParts(date)) get[p.type] = p.value;
  return {
    year: Number(get.year),
    month: Number(get.month),
    day: Number(get.day),
    hour: Number(get.hour) % 24,
    minute: Number(get.minute),
    second: Number(get.second),
    weekday: WEEKDAYS[get.weekday] ?? 1,
  };
}

/** Année, mois, jour, heure, minute et jour de semaine (1 = lundi … 7 = dimanche) d'un instant dans un fuseau. */
export function localParts(date: Date, tz: string = AUDIT_TIMEZONE): LocalParts {
  const { year, month, day, hour, minute, weekday } = partsWithSeconds(date, tz);
  return { year, month, day, hour, minute, weekday };
}

/** Instant correspondant à une heure locale (jour civil + heure + minute) dans le fuseau. */
function zonedInstant(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = wanted;
  // Quelques passes suffisent, y compris autour d'un changement d'heure.
  for (let i = 0; i < 3; i++) {
    const p = partsWithSeconds(new Date(guess), tz);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = wanted - shown;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
}

/** Minuit local (début du jour) de l'instant donné, dans le fuseau. */
export function startOfLocalDay(date: Date, tz: string = AUDIT_TIMEZONE): Date {
  const p = localParts(date, tz);
  return zonedInstant(p.year, p.month, p.day, 0, 0, tz);
}

export type ScheduleInput = {
  frequency: AuditFrequencyValue;
  hour: number;
  minute: number;
  weekday: number;
  siteId: string;
};

/**
 * Dernier instant planifié ≤ now. Quotidien : chaque jour à hour:minute + décalage du site (en minutes, calculé en instant, il
 * peut donc passer minuit) ; hebdomadaire : idem, le jour de semaine choisi seulement ; manuel : null.
 */
export function mostRecentTarget(input: ScheduleInput, now: Date, tz: string = AUDIT_TIMEZONE): Date | null {
  if (input.frequency === "MANUAL") return null;
  const offsetMs = auditStartOffsetMinutes(input.siteId) * MINUTE_MS;
  const today = localParts(now, tz);
  // Jusqu'à 8 jours en arrière : couvre le décalage (moins d'une heure) et la semaine entière.
  for (let back = 0; back <= 8; back++) {
    const civil = new Date(Date.UTC(today.year, today.month - 1, today.day - back));
    const weekday = civil.getUTCDay() === 0 ? 7 : civil.getUTCDay();
    if (input.frequency === "WEEKLY" && weekday !== input.weekday) continue;
    const base = zonedInstant(civil.getUTCFullYear(), civil.getUTCMonth() + 1, civil.getUTCDate(), input.hour, input.minute, tz);
    const target = new Date(base.getTime() + offsetMs);
    if (target.getTime() <= now.getTime()) return target;
  }
  return null;
}

export type RecentAudit = { trigger: AuditTriggerValue; status: AuditStatusValue; queuedAt: Date; error?: string | null };

export type DueInput = {
  settings: { frequency: AuditFrequencyValue; hour: number; minute: number; weekday: number };
  siteId: string;
  now: Date;
  recentAudits: RecentAudit[];
};

export type DueResult = { due: boolean; target: Date | null; reason: string };

const isInterrupted = (a: RecentAudit) => a.trigger === "SCHEDULED" && a.status === "FAILED" && (a.error ?? "").startsWith(AUDIT_INTERRUPTED_PREFIX);

/**
 * Un audit programmé est-il dû ? Règles :
 * - manuel : jamais ; quotidien : dû tant que l'instant prévu le plus récent n'a pas été honoré (rattrapage après un arrêt) ;
 *   hebdomadaire : rattrapage jusqu'à 2 jours après l'instant prévu seulement ;
 * - pas de second audit le même jour local : un audit mis en file ce jour-là bloque s'il est en file, en cours ou réussi (quel
 *   que soit le déclencheur), ou s'il est programmé et échoué / annulé. Un échec manuel ne bloque pas. Un échec programmé
 *   « interrompu » ne bloque pas tant qu'il y en a moins de 2 ce jour-là (une reprise automatique, pas plus).
 */
export function isAuditDue(input: DueInput, tz: string = AUDIT_TIMEZONE): DueResult {
  const { settings, siteId, now, recentAudits } = input;
  if (settings.frequency === "MANUAL") return { due: false, target: null, reason: "Fréquence manuelle : aucun audit programmé." };
  const target = mostRecentTarget({ ...settings, siteId }, now, tz);
  if (!target) return { due: false, target: null, reason: "Aucun instant prévu à ce jour." };

  if (settings.frequency === "WEEKLY" && now.getTime() - target.getTime() > WEEKLY_CATCHUP_MS) {
    return { due: false, target, reason: "Audit hebdomadaire manqué depuis plus de 2 jours : attente de la prochaine semaine." };
  }

  const dayStart = startOfLocalDay(target, tz).getTime();
  const sameDay = recentAudits.filter((a) => a.queuedAt.getTime() >= dayStart);
  const interruptedCount = sameDay.filter(isInterrupted).length;
  const blocking = sameDay.find((a) => {
    if (a.status === "QUEUED" || a.status === "RUNNING" || a.status === "SUCCESS") return true;
    if (a.trigger !== "SCHEDULED") return false; // un échec ou une annulation manuels ne bloquent pas
    if (isInterrupted(a)) return interruptedCount >= MAX_INTERRUPTED_RETRIES_PER_DAY;
    return true; // programmé en FAILED ou CANCELED
  });
  if (blocking) return { due: false, target, reason: "Un audit a déjà été mis en file ce jour-là." };

  return { due: true, target, reason: interruptedCount > 0 ? "Reprise après un audit interrompu." : "Instant prévu atteint et aucun audit ce jour-là." };
}
