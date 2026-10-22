/**
 * États et essais d'un rapport produit (`SeoReportRun`), sans accès à la base.
 *
 * La table n'a pas de compteur d'essais : le numéro de l'essai est porté par le début du message d'erreur
 * (« Essai 2 sur 3 (22/10/2026 14:05 UTC) : … », la date sert à espacer les essais), ce qui survit à un redémarrage du worker. Après le troisième échec, le rapport passe en FAILED
 * (« Échec après 3 essais : … »).
 */
import { reportRunKey, type ReportPeriod } from "./types";

export const MAX_RUN_ATTEMPTS = 3;

/** Attente avant de réessayer, selon le nombre d'échecs déjà enregistrés : 5 minutes après le premier, 30 minutes après le suivant. */
export const RETRY_DELAYS_MS = [5 * 60_000, 30 * 60_000] as const;

/** Durée de validité de la réservation d'un envoi : passé ce délai, un envoi resté bloqué (plantage) est considéré comme abandonné. */
export const SEND_LOCK_TTL_MS = 10 * 60_000;

const RETRY_PREFIX = /^Essai (\d+) sur \d+(?: \((\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}) UTC\))? : /;
const FAILED_PREFIX = /^Échec après (\d+) essais? : /;
const MESSAGE_MAX_CHARS = 300;

/** Nombre d'essais déjà faits d'après le message d'erreur enregistré (0 sans erreur). */
export function attemptsOf(error: string | null | undefined): number {
  if (!error) return 0;
  const retry = RETRY_PREFIX.exec(error);
  if (retry) return Number(retry[1]);
  const failed = FAILED_PREFIX.exec(error);
  return failed ? Number(failed[1]) : 0;
}

/** Message nettoyé : une ligne, 300 caractères au plus. Aucun secret ne doit y être mis par l'appelant. */
function clean(message: string): string {
  const flat = message.replace(/\s+/g, " ").trim();
  return flat.length > MESSAGE_MAX_CHARS ? `${flat.slice(0, MESSAGE_MAX_CHARS - 1)}…` : flat;
}

const two = (n: number) => String(n).padStart(2, "0");

/** Instant du dernier échec d'après le message d'erreur (à la minute près), ou null s'il n'y en a pas. */
export function lastFailureAt(error: string | null | undefined): Date | null {
  const m = error ? RETRY_PREFIX.exec(error) : null;
  if (!m || m[2] === undefined) return null;
  return new Date(Date.UTC(Number(m[4]), Number(m[3]) - 1, Number(m[2]), Number(m[5]), Number(m[6])));
}

/**
 * Faut-il réessayer maintenant ? Oui sans échec enregistré (ou sans date, messages d'avant) ; sinon seulement une fois écoulé le délai
 * de `RETRY_DELAYS_MS` depuis le dernier échec, pour ne pas épuiser les essais en quelques minutes.
 */
export function isRetryDue(error: string | null | undefined, now: Date): boolean {
  const attempts = attemptsOf(error);
  const at = lastFailureAt(error);
  if (attempts === 0 || !at) return true;
  const delay = RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length) - 1];
  return now.getTime() >= at.getTime() + delay;
}

/** Suite à donner à un échec : nouvel essai au prochain passage (après le délai d'attente), ou échec définitif. */
export function nextFailure(
  previousError: string | null | undefined,
  message: string,
  now: Date = new Date(),
): { status: "retry" | "failed"; error: string; attempts: number } {
  const attempts = attemptsOf(previousError) + 1;
  const stamp = `${two(now.getUTCDate())}/${two(now.getUTCMonth() + 1)}/${now.getUTCFullYear()} ${two(now.getUTCHours())}:${two(now.getUTCMinutes())} UTC`;
  if (attempts >= MAX_RUN_ATTEMPTS) {
    return { status: "failed", error: `Échec après ${MAX_RUN_ATTEMPTS} essais : ${clean(message)}`, attempts };
  }
  return { status: "retry", error: `Essai ${attempts} sur ${MAX_RUN_ATTEMPTS} (${stamp}) : ${clean(message)}`, attempts };
}

const MANUAL_MARK = ":manual:";

/** Clé d'un rapport produit à la demande : elle ne bloque pas, et n'est pas bloquée par, la production planifiée de la même période. */
export function manualRunKey(reportId: string, period: ReportPeriod, nonce: string): string {
  return `${reportRunKey(reportId, period)}${MANUAL_MARK}${nonce}`;
}

/** Vrai pour un rapport produit à la demande (jamais repris ni envoyé automatiquement par le tick). */
export function isManualRunKey(dedupKey: string): boolean {
  return dedupKey.includes(MANUAL_MARK);
}

/**
 * Date à partir de laquelle une échéance compte pour un rapport. `dueRunFor` ne produit qu'une échéance POSTÉRIEURE à cette date :
 * on passe donc la plus récente de la création et de la dernière modification. Conséquence voulue : passer un rapport de « aucune
 * planification » à « mensuel » ne déclenche pas tout de suite la dernière échéance passée, la production commence à la prochaine.
 */
export function dueReference(report: { createdAt: Date; updatedAt: Date }): Date {
  return report.updatedAt.getTime() > report.createdAt.getTime() ? report.updatedAt : report.createdAt;
}
