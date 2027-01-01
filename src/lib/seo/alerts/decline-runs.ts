/**
 * Suites de relevés bas d'un mot-clé sur un appareil : cœur PUR des alertes de baisse (chute de position, sortie du top 10).
 *
 * Une suite part d'un niveau du top 10 (`base`) et rassemble tous les relevés qui prouvent une perte par rapport à ce niveau, jusqu'à
 * deux relevés sûrs de suite revenus au niveau de départ (un seul bon relevé ne clôt pas une baisse confirmée). Une même baisse donne
 * donc UNE suite, quel que soit le nombre de semaines qu'elle dure : c'est ce qui évite deux alertes pour la même chute et permet
 * d'aggraver l'alerte existante.
 *
 * Une baisse par étapes (8, 12, puis 40) se juge contre le niveau tenu à son début (8), pas contre le relevé précédent.
 *
 * Un relevé a trois lectures possibles par rapport à la base (`stateOf`) :
 *  - « low » : perte prouvée, y compris par la borne basse d'une page de résultats lue en partie (5e, puis absent des 18 premiers
 *    résultats = au moins 14 places perdues) ;
 *  - « normal » : mesuré et pas en baisse ;
 *  - « unmeasured » : ni chute, ni confirmation, ni rétablissement ; le relevé est sauté.
 *
 * Relevé sûr (`isSolidReading`) : rang lu sur un relevé OK, ou absence d'une page lue en entier. La borne basse d'une page lue en
 * partie sert au texte et au calcul de la perte, jamais de preuve seule : une confirmation repose sur UN relevé sûr au moins, une
 * alerte critique sur DEUX.
 *
 * Baisse confirmée, si le niveau de départ est lui-même recoupé (`corroborationOf`) :
 *  - `two_readings` : deux relevés bas de suite, à 14 jours d'écart au plus (donc un seul relevé non mesuré entre les deux) ;
 *  - `both_devices` : l'autre appareil a baissé lui aussi la même semaine.
 * Disparition : deux absences sûres de suite suffisent, comparées au meilleur niveau tenu sur la période lue (`heldLevel`).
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
/** Disparition durable : au-delà de la 20e place, un mot-clé qui sort des résultats ne change presque rien au trafic. */
const HELD_MAX_POSITION = 20;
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
  /** Niveau de départ tenu : le relevé sûr juste avant lui était comparable. Sans cela, jamais critique. */
  baseHeld: boolean;
  /** Première confirmation de la suite. */
  confirmation: DeclineConfirmation | null;
  /** Première confirmation depuis le dernier bon relevé ; null si la baisse n'est pas encore reconfirmée. */
  latest: DeclineConfirmation | null;
  /** Deux relevés sûrs de suite sont revenus au niveau de départ (un seul si rien n'était confirmé) : la suite est terminée. */
  ended: boolean;
}

/**
 * Le niveau de départ est-il recoupé ? Il faut qu'un relevé sûr antérieur soit d'un niveau comparable, ou qu'il ait lui-même été dans
 * le top 10 et perdu au relevé évalué. Un pic d'une semaine ne compte que si toute la suite reste plus bas qu'avant ce pic.
 */
function corroborationOf(base: RankReading, before: readonly RankReading[], lows: readonly RankReading[], declined: DeclineTest): DeclineRun["baseSeen"] {
  const low = lows.at(-1)!;
  const earlier = before.slice(-CORROBORATION_READINGS).filter((r) => weekGapDays(r.weekStart, base.weekStart) <= CORROBORATION_DAYS);
  if (earlier.length === 0) return "unknown";
  const seen = earlier.some((r) => !declined(base.position, provenPosition(r)) || (inTop(r.position, 10) && declined(r.position, provenPosition(low))));
  if (!seen) {
    // Pic d'une semaine : revenir au niveau d'avant le pic, même une seule fois, n'est pas une baisse.
    const below = (r: RankReading): boolean => lows.every((l) => (l !== low && !isSolidReading(l)) || declined(r.position, provenPosition(l)));
    return earlier.some((r) => inTop(r.position, LEVEL_MAX_POSITION) && below(r)) ? "unknown" : "no";
  }
  return weekGapDays(base.weekStart, lows[0]!.weekStart) <= MAX_WEEK_GAP_DAYS ? "yes" : "unknown";
}

/** Le relevé sûr juste avant le départ était-il d'un niveau comparable (ou du top 10, et perdu lui aussi) ? */
function isHeld(base: RankReading, before: readonly RankReading[], low: RankReading, declined: DeclineTest): boolean {
  const previous = before.at(-1);
  if (!previous || weekGapDays(previous.weekStart, base.weekStart) > MAX_WEEK_GAP_DAYS) return false;
  return !declined(base.position, previous.position) || (inTop(previous.position, 10) && declined(previous.position, provenPosition(low)));
}

/**
 * Meilleur niveau tenu : la meilleure position (20 ou mieux) que deux relevés sûrs de suite ont atteinte ; on rend le plus récent des
 * deux. Sert à juger une disparition (deux absences sûres de suite) même quand le dernier relevé classé n'était pas dans le top 10.
 */
function heldLevel(solid: readonly RankReading[]): RankReading | null {
  let best: { reading: RankReading; level: number } | null = null;
  for (let i = 1; i < solid.length; i++) {
    const [a, b] = [solid[i - 1]!, solid[i]!];
    if (weekGapDays(a.weekStart, b.weekStart) > MAX_WEEK_GAP_DAYS) continue;
    const level = Math.max(at100(a.position), at100(b.position));
    if (level <= HELD_MAX_POSITION && (!best || level <= best.level)) best = { reading: b, level };
  }
  return best?.reading ?? null;
}

/**
 * Niveau tenu au début d'une baisse par étapes (8, 8, 12, 40) : le meilleur niveau du top 10 que deux relevés sûrs de suite ont tenu dans
 * les 28 jours d'avant `low`. On rend le moins bon des deux relevés : un pic d'une semaine ne fait pas un niveau.
 */
function slideStart(solid: readonly RankReading[], low: RankReading): RankReading | null {
  let best: RankReading | null = null;
  for (let i = 1; i < solid.length; i++) {
    const [a, b] = [solid[i - 1]!, solid[i]!];
    if (!inTop(a.position, 10) || !inTop(b.position, 10)) continue;
    if (weekGapDays(a.weekStart, b.weekStart) > MAX_WEEK_GAP_DAYS || weekGapDays(b.weekStart, low.weekStart) > MAX_BASE_GAP_DAYS) continue;
    const level = a.position! > b.position! ? a : b;
    if (!best || level.position! <= best.position!) best = level;
  }
  return best;
}

const isSolidAbsence = (r: RankReading): boolean => r.position === null && isSolidReading(r);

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
  /**
   * `before` : relevés sûrs d'avant le départ (null : la suite n'est suivie que pour une disparition). `level` : meilleur niveau tenu.
   * `slide` : pour une baisse par étapes, dernier relevé sûr d'avant le premier relevé bas (null sinon). `normals` : relevés sûrs revenus au niveau de
   * départ depuis le dernier relevé bas.
   */
  let open: { run: DeclineRun; before: RankReading[] | null; level: RankReading | null; slide: RankReading | null; normals: number } | null = null;
  /** Niveau retrouvé à la fin d'une baisse confirmée : une nouvelle baisse doit partir de là aussi. */
  let settled: RankReading | null = null;

  const add = (o: NonNullable<typeof open>, low: RankReading): void => {
    const { run } = o;
    // Un bon relevé entre les deux coupe la preuve : il faut reconfirmer.
    const previous = o.normals === 0 ? run.lows.at(-1) : undefined;
    if (o.normals > 0) run.latest = null;
    o.normals = 0;
    run.lows.push(low);
    const consecutive = previous !== undefined && weekGapDays(previous.weekStart, low.weekStart) <= MAX_WEEK_GAP_DAYS;
    // Disparition : deux absences sûres de suite suffisent, comparées au meilleur niveau tenu.
    const vanished = consecutive && isSolidAbsence(previous) && isSolidAbsence(low);
    let seen: DeclineRun["baseSeen"] = o.slide ? (weekGapDays(o.slide.weekStart, run.lows[0]!.weekStart) <= MAX_WEEK_GAP_DAYS ? "yes" : "unknown") : o.before ? corroborationOf(run.base, o.before, run.lows, declined) : "no";
    if (vanished && seen !== "yes" && run.baseSeen !== "yes" && o.level && declined(o.level.position, null)) {
      run.base = o.level;
      seen = inTop(o.level.position, 10) ? "yes" : "unknown";
      run.baseHeld = true;
    }
    const twin = twinDecline(run.base, low, other, declined);
    let proof: DeclineProof | null = null;
    // Il faut toujours un relevé sûr au moins : une page lue en partie ou une chute non contrôlée ne prouvent rien à elles seules.
    // Niveau de départ vu une seule fois, ou trop ancien : aucun des deux relevés de la baisse ne doit alors être faible.
    if (consecutive && (isSolidReading(previous) || isSolidReading(low)) && (seen === "yes" || (seen === "unknown" && !isWeakReading(previous) && !isWeakReading(low)))) proof = "two_readings";
    else if (seen === "yes" && twin && (isSolidReading(low) || isSolidReading(twin.reading))) proof = "both_devices";
    run.twins.push(twin);
    run.proofs.push(proof);
    if (run.baseSeen !== "yes") run.baseSeen = seen;
    if (o.before) run.baseHeld ||= isHeld(run.base, o.before, low, declined);
    if (proof) {
      const confirmation = { week: low.weekStart, proof };
      run.confirmation ??= confirmation;
      run.latest ??= confirmation;
    }
  };

  for (const r of chrono) {
    if (open) {
      const state = stateOf(open.run.base.position, r, declined);
      if (state === "low") add(open, r);
      if (state === "normal" && (++open.normals >= HYSTERESIS_RECOVERY_READINGS || !open.run.confirmation)) {
        open.run.ended = true;
        if (open.run.confirmation) settled = r;
        open = null;
      }
    } else {
      const last = solid.at(-1);
      const level = heldLevel(solid);
      // Départ : le dernier relevé sûr, ou le niveau tenu avant lui s'il était meilleur (baisse par étapes).
      const recent = last && weekGapDays(last.weekStart, r.weekStart) <= MAX_BASE_GAP_DAYS ? last : null;
      const isLow = (base: RankReading): boolean => stateOf(base.position, r, declined) === "low";
      const held = recent && slideStart(solid, r);
      const reached = !held || !settled || held.weekStart >= settled.weekStart || isLow(settled);
      const slide = held && reached && held.position! < at100(recent.position) && isLow(held) ? held : null;
      const fromTop10 = recent && inTop(recent.position, 10) && isLow(recent) ? recent : null;
      const vanishing = last && last.position !== null && level && isSolidAbsence(r) && declined(level.position, null) ? level : null;
      const base = slide ?? fromTop10 ?? vanishing;
      if (base) {
        const run: DeclineRun = { base, lows: [], twins: [], proofs: [], baseSeen: "no", baseHeld: slide !== null, confirmation: null, latest: null, ended: false };
        open = { run, before: !slide && fromTop10 ? solid.slice(0, -1) : null, level, slide: slide && recent, normals: 0 };
        add(open, r);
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
 * Niveau bas vu deux fois : pour chaque couple de relevés bas de suite, sûrs tous les deux, `test` reçoit les deux. Vrai dès qu'un
 * couple le satisfait depuis la confirmation : la gravité d'une suite ne redescend donc pas. Le niveau de départ doit avoir été tenu.
 */
export function heldTwice(run: DeclineRun, test: (a: RankReading, b: RankReading) => boolean): boolean {
  if (run.baseSeen !== "yes" || !run.baseHeld) return false;
  return run.lows.some((low, i) => {
    const previous = run.lows[i - 1];
    if (!previous || run.proofs[i] !== "two_readings") return false;
    return isSolidReading(previous) && isSolidReading(low) && test(previous, low);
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
