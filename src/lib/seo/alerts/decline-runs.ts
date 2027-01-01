/**
 * Suites de relevés bas d'un mot-clé sur un appareil : cœur PUR des alertes de baisse (chute de position, sortie du top 10).
 *
 * Une suite part d'un niveau du top 10 (`base`) et rassemble tous les relevés qui prouvent une perte par rapport à ce niveau, jusqu'au
 * premier relevé revenu au niveau de départ. Une même baisse donne donc UNE suite, quel que soit le nombre de semaines qu'elle dure :
 * c'est ce qui évite deux alertes pour la même chute et permet d'aggraver l'alerte existante.
 *
 * Un relevé a trois lectures possibles par rapport à la base (`stateOf`) :
 *  - « low » : perte prouvée, y compris par la borne basse d'une page de résultats lue en partie (5e, puis absent des 18 premiers
 *    résultats = au moins 14 places perdues) ;
 *  - « normal » : mesuré et pas en baisse ;
 *  - « unmeasured » : ni chute, ni confirmation, ni rétablissement ; le relevé est sauté.
 *
 * Baisse confirmée, si le niveau de départ est lui-même recoupé (`corroborationOf`) :
 *  - `two_readings` : deux relevés bas de suite, à 14 jours d'écart au plus (donc un seul relevé non mesuré entre les deux) ;
 *  - `both_devices` : l'autre appareil a baissé lui aussi la même semaine, et l'un des deux relevés au moins est sûr.
 */
import { effectivePosition, measureCheck } from "@/lib/seo/rank-measure";
import { NOT_RANKED_POSITION, type RankCheckStatus } from "@/lib/seo/rank-types";

/** Un relevé réduit à ce qui sert au recoupement d'une baisse et à l'auto-résolution. */
export interface RankReading {
  /** Lundi de la semaine du relevé. */
  weekStart: string;
  /** null = site absent de ce qui a été lu (voir `depthRead`). */
  position: number | null;
  /** Statut de collecte du relevé (« OK » | « SUSPECT »). Absent = « OK ». */
  status?: RankCheckStatus;
  /** Relevé faible : chute que la collecte n'a pas pu confirmer. Absent = déduit du statut. */
  weak?: boolean;
  /** Rang jusqu'auquel la page de résultats a été lue ; null ou absent = inconnu. */
  depthRead?: number | null;
}

/** Le passage de `before` à `after` est-il une baisse, au sens de la règle évaluée ? */
export type DeclineTest = (before: number | null, after: number | null) => boolean;

/** Écart maximal (jours) entre deux relevés comparés. */
export const MAX_WEEK_GAP_DAYS = 14;
/**
 * Écart maximal (jours) entre le niveau de départ et le premier relevé bas. Au-delà de 14 jours, la collecte a échoué plusieurs
 * semaines de suite : la baisse n'est pas perdue, mais il faut deux relevés sûrs pour la confirmer et elle reste « à surveiller ».
 */
const MAX_BASE_GAP_DAYS = 28;
/** Le niveau de départ est recoupé par l'un des relevés sûrs qui le précèdent : 3 au plus, sur 28 jours au plus. */
const CORROBORATION_READINGS = 3;
const CORROBORATION_DAYS = 28;
/** Plus loin, les positions bougent trop d'une semaine à l'autre pour décrire le niveau d'un mot-clé avant un pic. */
const LEVEL_MAX_POSITION = 50;
/** Nombre de relevés sûrs rétablis de suite exigés avant l'auto-résolution d'une alerte de baisse. */
export const HYSTERESIS_RECOVERY_READINGS = 2;

export const at100 = (position: number | null): number => (position === null ? NOT_RANKED_POSITION : position);
export const inTop = (position: number | null, n: number): boolean => position !== null && position <= n;
export const weekGapDays = (a: string, b: string): number => Math.abs(Date.parse(`${a}T00:00:00.000Z`) - Date.parse(`${b}T00:00:00.000Z`)) / 86_400_000;

/** Position prouvée au mieux : rang lu, ou borne basse de ce qui a été lu. */
export const provenPosition = (r: Pick<RankReading, "position" | "depthRead">): number => effectivePosition({ position: r.position, depthRead: r.depthRead ?? null });
export const isWeakReading = (r: RankReading): boolean => r.weak ?? (r.status ?? "OK") === "SUSPECT";
/** Relevé sûr : ni faible, ni non mesuré. Seul un relevé sûr sert de niveau de départ, de recoupement ou de rétablissement. */
export const isSolidReading = (r: RankReading): boolean => !isWeakReading(r) && measureCheck(r) !== "unknown";
/** Page de résultats lue en partie, sans y trouver le site : rang jusqu'auquel on sait qu'il n'y est pas ; sinon null. */
export function unmeasuredBeyond(r: Pick<RankReading, "position" | "depthRead">): number | null {
  return r.position === null && r.depthRead != null && provenPosition(r) < NOT_RANKED_POSITION ? r.depthRead : null;
}

export type ReadingState = "low" | "normal" | "unmeasured";

export function stateOf(base: number | null, r: RankReading, declined: DeclineTest): ReadingState {
  if (declined(base, provenPosition(r))) return "low";
  return isSolidReading(r) ? "normal" : "unmeasured";
}

export type DeclineProof = "both_devices" | "two_readings";

export interface DeclineConfirmation {
  /** Semaine où la baisse a été confirmée pour la première fois. */
  week: string;
  proof: DeclineProof;
}

export interface DeclineRun {
  base: RankReading;
  /** Relevés bas, du plus ancien au plus récent (les relevés non mesurés n'y figurent pas). */
  lows: RankReading[];
  /** Relevés bas de l'autre appareil la même semaine, avec sa perte propre ; même ordre que `lows` (null = rien ne recoupe). */
  twins: Array<{ reading: RankReading; before: number } | null>;
  /** Preuve portée par chaque relevé bas ; même ordre que `lows`. */
  proofs: Array<DeclineProof | null>;
  /** Le niveau de départ a-t-il été vu avant ? « unknown » : pas assez pour l'affirmer ; jamais critique alors. */
  baseSeen: "yes" | "unknown" | "no";
  confirmation: DeclineConfirmation | null;
  /** Un relevé sûr est revenu au niveau de départ : la suite est terminée. */
  ended: boolean;
}

/**
 * Le niveau de départ est-il recoupé ? Il faut qu'un relevé sûr antérieur soit d'un niveau comparable, ou qu'il ait lui-même été dans
 * le top 10 et perdu au relevé évalué. Un pic d'une semaine ne compte que si la position tombe plus bas qu'avant ce pic.
 */
function corroborationOf(base: RankReading, before: readonly RankReading[], firstLow: RankReading, low: RankReading, declined: DeclineTest): DeclineRun["baseSeen"] {
  const earlier = before.slice(-CORROBORATION_READINGS).filter((r) => weekGapDays(r.weekStart, base.weekStart) <= CORROBORATION_DAYS);
  if (earlier.length === 0) return "unknown";
  const seen = earlier.some((r) => !declined(base.position, provenPosition(r)) || (inTop(r.position, 10) && declined(r.position, provenPosition(low))));
  // Pic d'une semaine : revenir au niveau d'avant le pic n'est pas une baisse ; tomber plus bas que ce niveau en est une.
  if (!seen) return earlier.some((r) => inTop(r.position, LEVEL_MAX_POSITION) && declined(r.position, provenPosition(low))) ? "unknown" : "no";
  return weekGapDays(base.weekStart, firstLow.weekStart) <= MAX_WEEK_GAP_DAYS ? "yes" : "unknown";
}

/** Relevé de l'autre appareil la semaine de `low`, s'il a lui-même baissé depuis une base comparable. */
function twinDecline(base: RankReading, low: RankReading, other: readonly RankReading[], declined: DeclineTest): { reading: RankReading; before: number } | null {
  const twin = other.find((r) => r.weekStart === low.weekStart);
  if (!twin) return null;
  const solid = other.filter((r) => r.weekStart < low.weekStart && weekGapDays(r.weekStart, low.weekStart) <= MAX_WEEK_GAP_DAYS && isSolidReading(r));
  const twinBase = solid.find((r) => r.weekStart === base.weekStart) ?? solid.sort((a, b) => (a.weekStart < b.weekStart ? 1 : -1))[0];
  if (!twinBase || twinBase.position === null) return null;
  const comparable = inTop(twinBase.position, 10) || !declined(base.position, twinBase.position);
  return comparable && declined(twinBase.position, provenPosition(twin)) ? { reading: twin, before: twinBase.position } : null;
}

/** Suites de relevés bas d'une série, de la plus ancienne à la plus récente. `history` et `other` : ordre quelconque. */
export function declineRuns(history: readonly RankReading[], other: readonly RankReading[], declined: DeclineTest): DeclineRun[] {
  const chrono = [...history].sort((a, b) => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : 0));
  const runs: DeclineRun[] = [];
  const solid: RankReading[] = [];
  let open: { run: DeclineRun; before: RankReading[] } | null = null;

  const add = (run: DeclineRun, before: readonly RankReading[], low: RankReading): void => {
    const previous = run.lows.at(-1);
    const twin = twinDecline(run.base, low, other, declined);
    const seen = corroborationOf(run.base, before, run.lows[0] ?? low, low, declined);
    const consecutive = previous !== undefined && weekGapDays(previous.weekStart, low.weekStart) <= MAX_WEEK_GAP_DAYS;
    let proof: DeclineProof | null = null;
    // Niveau de départ vu une seule fois, ou trop ancien : il faut deux relevés sûrs de la baisse.
    if (consecutive && (seen === "yes" || (seen === "unknown" && !isWeakReading(previous) && !isWeakReading(low)))) proof = "two_readings";
    // Deux relevés faibles du même passage ne se recoupent pas.
    else if (seen === "yes" && twin && !(isWeakReading(low) && isWeakReading(twin.reading))) proof = "both_devices";
    run.lows.push(low);
    run.twins.push(twin);
    run.proofs.push(proof);
    if (run.baseSeen !== "yes") run.baseSeen = seen;
    if (proof && !run.confirmation) run.confirmation = { week: low.weekStart, proof };
  };

  for (const r of chrono) {
    if (open) {
      const state = stateOf(open.run.base.position, r, declined);
      if (state === "low") add(open.run, open.before, r);
      if (state === "normal") {
        open.run.ended = true;
        open = null;
      }
    } else {
      const base = solid.at(-1);
      if (base && inTop(base.position, 10) && weekGapDays(base.weekStart, r.weekStart) <= MAX_BASE_GAP_DAYS && stateOf(base.position, r, declined) === "low") {
        const run: DeclineRun = { base, lows: [], twins: [], proofs: [], baseSeen: "no", confirmation: null, ended: false };
        open = { run, before: solid.slice(0, -1) };
        add(run, open.before, r);
        runs.push(run);
      }
    }
    if (isSolidReading(r)) solid.push(r);
  }
  return runs;
}

/** Perte prouvée par un relevé de la suite (non classé = 100). */
export const lossOf = (run: DeclineRun, low: RankReading): number => provenPosition(low) - at100(run.base.position);

/**
 * Niveau bas vu deux fois : pour chaque couple de relevés bas de suite dont l'un au moins est sûr, `test` reçoit les deux. Vrai dès
 * qu'un couple le satisfait depuis la confirmation : la gravité d'une suite ne redescend donc pas.
 */
export function heldTwice(run: DeclineRun, test: (a: RankReading, b: RankReading) => boolean): boolean {
  if (run.baseSeen !== "yes") return false;
  return run.lows.some((low, i) => {
    const previous = run.lows[i - 1];
    if (!previous || run.proofs[i] !== "two_readings") return false;
    return !(isWeakReading(previous) && isWeakReading(low)) && test(previous, low);
  });
}

/** La série est-elle rétablie depuis `since` ? Il faut que les derniers relevés sûrs, deux au moins, soient tous revenus. */
export function isRecovered(history: readonly RankReading[], since: string | null, isLow: (r: RankReading) => boolean): boolean {
  const recent = history.filter((r) => since === null || r.weekStart >= since).sort((a, b) => (a.weekStart < b.weekStart ? 1 : -1));
  let normal = 0;
  for (const r of recent) {
    if (isLow(r)) return false;
    if (!isSolidReading(r)) continue;
    if (++normal >= HYSTERESIS_RECOVERY_READINGS) return true;
  }
  return false;
}
