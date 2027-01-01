/**
 * Rapprochement PUR entre les situations constatées à ce passage et les alertes déjà enregistrées (ouvertes ou résolues) : une même
 * baisse, ou une même cannibalisation, ne donne jamais deux alertes.
 *
 * Baisses : chute de position, chute groupée et sortie du top 10 forment UNE famille. Pour un mot-clé et un appareil, la chute (seule ou
 * groupée) l'emporte ; la sortie du top 10 ne part que si aucune chute ne la couvre, et se clôt sans message dès qu'une chute est
 * ouverte. Une alerte « couvre » une suite de relevés bas si elle a été ouverte pendant cette suite. Alors :
 *  - résolue à la main : l'utilisateur l'a traitée, plus rien ne part pour cette baisse, et un doublon encore ouvert est clos ;
 *  - ouverte : elle est gardée, aggravée en place (`escalate`, un seul nouveau message) ou ramenée à « à surveiller » sans message ;
 *  - résolue automatiquement : rouverte sous la même clé, avec un nouveau message seulement si elle avait été close faute de preuve.
 * Sans alerte qui la couvre, une baisse n'en crée une que si elle vient d'être confirmée, ou reconfirmée après un bon relevé
 * (`CREATE_WITHIN_DAYS`) : une baisse ancienne découverte après une mise en ligne ne réveille personne.
 */
import type { AlertCandidate, RecentAlertRef } from "./eval-types";
import { cannibalisationKeywordOf, openAlertWeek, parseOpenKey, pendingKey, type Hold } from "./rank-rules";
import { weekGapDays } from "./decline-runs";
import { NOT_RANKED_POSITION } from "@/lib/seo/rank-types";
import { revenuSurLaCibleDepuis, type SerieCannibalisation } from "./cannibalisation-rules";
import type { AlertRuleDevice, ResolvedCause, SeoAlertKind } from "./types";

/** Une baisse sans alerte n'en crée une que si elle a été confirmée cette semaine ou au relevé précédent. */
const CREATE_WITHIN_DAYS = 7;
const DECLINE_KINDS: ReadonlySet<SeoAlertKind> = new Set<SeoAlertKind>(["position_drop", "position_drop_batch", "leave_top10"]);
export const isDeclineKind = (kind: SeoAlertKind): boolean => DECLINE_KINDS.has(kind);

const ESCALATED_NOTE = "D'abord signalée « à surveiller », elle passe en critique : la baisse tient sur un second relevé.";
const NOTE_MAX = 500;

export interface EpisodePlan {
  candidates: AlertCandidate[];
  /** Alertes ouvertes gardées telles quelles. */
  keep: Set<string>;
  /** Alertes ouvertes à clore, avec leur motif. */
  close: Record<string, ResolvedCause>;
}

const isOpen = (a: RecentAlertRef): boolean => a.status !== "RESOLVED";
const isManual = (a: RecentAlertRef): boolean => a.status === "RESOLVED" && !a.autoResolved;
const byWeek = (a: RecentAlertRef, b: RecentAlertRef): number => ((openAlertWeek(a) ?? "") < (openAlertWeek(b) ?? "") ? -1 : 1);

interface Scope {
  device: AlertRuleDevice | null;
  /** Mots-clés couverts. */
  keywords: string[];
}

/** Appareil et mots-clés d'une alerte de baisse ou d'un candidat, lus dans la clé et le détail. */
function scopeOf(a: Pick<AlertCandidate, "dedupKey" | "kind" | "detail">): Scope {
  if (a.kind === "position_drop_batch") {
    const device = a.dedupKey.split(":")[3];
    return { device: device === "desktop" || device === "mobile" ? device : null, keywords: (a.detail.items ?? []).flatMap((i) => (i.keywordId ? [i.keywordId] : [])) };
  }
  const key = parseOpenKey(a.dedupKey, a.kind);
  return key ? { device: key.device, keywords: [key.keywordId] } : { device: null, keywords: [] };
}

/** Couples (mot-clé, appareil) d'une alerte. */
const couplesOf = (s: Scope): string[] => (s.device ? s.keywords.map((k) => pendingKey(k, s.device!)) : []);

/** L'alerte a-t-elle été ouverte pendant la suite commencée la semaine `start`, pour l'un de ces mots-clés ? */
function covers(a: RecentAlertRef, scope: Scope, start: string): boolean {
  const week = openAlertWeek(a);
  const mine = scopeOf(a);
  return !!week && week >= start && mine.device === scope.device && mine.keywords.some((k) => scope.keywords.includes(k));
}

/** Couples (mot-clé, appareil) qui ont déjà leur propre alerte de chute : ils n'entrent pas dans une alerte groupée. */
export function aloneDrops(singles: readonly AlertCandidate[], recent: readonly RecentAlertRef[]): Set<string> {
  const out = new Set<string>();
  const alerts = recent.filter((a) => a.kind === "position_drop");
  for (const c of singles) {
    const scope = scopeOf(c);
    if (c.kind === "position_drop" && c.episode && scope.device && alerts.some((a) => covers(a, scope, c.episode!.start))) out.add(pendingKey(scope.keywords[0]!, scope.device));
  }
  return out;
}

/** Candidat repris sous la clé d'une alerte existante. */
function onto(c: AlertCandidate, a: RecentAlertRef, over: Partial<AlertCandidate> = {}): AlertCandidate {
  return { ...c, ...over, dedupKey: a.dedupKey };
}

/** Détail du candidat, avec la phrase qui dit que l'alerte a changé de gravité. */
function escalatedDetail(c: AlertCandidate): AlertCandidate["detail"] {
  const note = [c.detail.note, ESCALATED_NOTE].filter(Boolean).join(" ");
  return note.length <= NOTE_MAX ? { ...c.detail, note } : c.detail;
}

/** Une sortie du top 10 ne vaut une chute que si elle a perdu au moins `places` places : résolue à la main, elle compte alors pour la chute. */
function isDropSized(a: RecentAlertRef, places: number): boolean {
  const rank = (v: unknown): number => (typeof v === "number" ? v : NOT_RANKED_POSITION);
  return a.kind !== "leave_top10" || (a.detail.before !== undefined && rank(a.detail.after) - rank(a.detail.before) >= places);
}

/**
 * `found` : baisses confirmées au relevé courant (une par suite et par type). `recent` : alertes de baisse récentes du site, tous
 * statuts. `hold` : verdict d'une alerte ouverte que rien ne recrée (`holdOf`). `places` : seuil de la chute de position.
 */
export function planDeclines(found: readonly AlertCandidate[], recent: readonly RecentAlertRef[], hold: (open: RecentAlertRef) => Hold, places: number): EpisodePlan {
  const plan: EpisodePlan = { candidates: [], keep: new Set(), close: {} };
  const handled = new Set<string>();
  const settle = (a: RecentAlertRef, cause: ResolvedCause): void => {
    if (!isOpen(a) || handled.has(a.dedupKey)) return;
    handled.add(a.dedupKey);
    plan.close[a.dedupKey] = cause;
  };

  const planOne = (c: AlertCandidate, episode: NonNullable<AlertCandidate["episode"]>): void => {
    const { start, confirmedWeek } = episode;
    const scope = scopeOf(c);
    const covering = recent.filter((a) => covers(a, scope, start)).sort(byWeek);
    const same = covering.filter((a) => a.kind === c.kind);
    const isExit = c.kind === "leave_top10";
    // Une alerte groupée n'est faite que de mots-clés sans alerte propre (`aloneDrops`) : seule une autre alerte groupée la couvre.
    const family = c.kind === "position_drop_batch" ? same : covering.filter((a) => isExit || isDropSized(a, places));
    if (family.some(isManual)) {
      for (const a of same) settle(a, "handled");
      return;
    }
    const open = same.filter(isOpen);
    const primary = open[0];
    for (const a of open.slice(1)) settle(a, "duplicate");
    if (!primary) {
      // Le mot-clé est déjà dans une alerte groupée encore ouverte : c'est elle qui suit la baisse.
      if (c.kind === "position_drop" && covering.some((a) => a.kind === "position_drop_batch" && isOpen(a))) return;
      // Une chute a déjà signalé cette baisse, puis s'est refermée : la sortie du top 10 n'apprend rien de plus.
      if (isExit && covering.some((a) => a.kind !== "leave_top10" && (plan.close[a.dedupKey] ?? a.detail.resolvedCause) !== "unconfirmed")) return;
      const closed = same.at(-1);
      if (closed) plan.candidates.push(onto(c, closed, closed.detail.resolvedCause === "unconfirmed" ? { rearm: true } : {}));
      else if (weekGapDays(confirmedWeek, c.detail.weekStart ?? confirmedWeek) <= CREATE_WITHIN_DAYS) {
        plan.candidates.push(c);
        // Rechute après un retour au niveau de départ : l'alerte de la baisse d'avant laisse la place à celle-ci.
        for (const a of recent) if (a.kind === c.kind && covers(a, scope, "")) settle(a, "relapse");
      }
      return;
    }
    handled.add(primary.dedupKey);
    if (c.severity === "critical" && primary.severity !== "critical") plan.candidates.push(onto(c, primary, { escalate: true, detail: escalatedDetail(c) }));
    // Alerte pas encore envoyée, ancienne critique que les règles ne justifient plus, même relevé relu, ou chute enfin revue : contenu
    // rafraîchi, sans nouveau message.
    else if (primary.notified === false || primary.severity !== c.severity || primary.detail.weekStart === c.detail.weekStart || (primary.detail.awaitingConfirmation && !c.detail.awaitingConfirmation)) {
      plan.candidates.push(onto(c, primary, primary.detail.note?.includes(ESCALATED_NOTE) ? { detail: escalatedDetail(c) } : {}));
    } else plan.keep.add(primary.dedupKey);
  };
  const planRest = (kinds: (kind: SeoAlertKind) => boolean): void => {
    for (const a of recent) {
      if (!kinds(a.kind) || !isOpen(a) || handled.has(a.dedupKey)) continue;
      const verdict = hold(a);
      if (verdict.holds) plan.keep.add(a.dedupKey);
      else if (verdict.cause) plan.close[a.dedupKey] = verdict.cause;
    }
  };
  const isExitKind = (kind: SeoAlertKind): boolean => kind === "leave_top10";

  // 1. Les chutes, seules ou groupées.
  for (const c of found) if (c.episode && !isExitKind(c.kind)) planOne(c, c.episode);
  planRest((kind) => !isExitKind(kind));

  // 2. Les sorties du top 10 : jamais à côté d'une chute ouverte du même mot-clé sur le même appareil.
  const stillOpen = recent.filter((a) => !isExitKind(a.kind) && plan.keep.has(a.dedupKey));
  const dropped = new Set([...plan.candidates, ...stillOpen].flatMap((a) => couplesOf(scopeOf(a))));
  const isDropped = (a: Pick<AlertCandidate, "dedupKey" | "kind" | "detail">): boolean => couplesOf(scopeOf(a)).some((k) => dropped.has(k));
  for (const a of recent) if (isExitKind(a.kind) && isDropped(a)) settle(a, "duplicate");
  for (const c of found) if (c.episode && isExitKind(c.kind) && !isDropped(c)) planOne(c, c.episode);
  planRest(isExitKind);
  return plan;
}

/**
 * Cannibalisation : une seule alerte ouverte par mot-clé, mise à jour en place (les anciennes alertes par appareil comprises). Résolue à
 * la main, elle ne revient que si le mot-clé est d'abord revenu proprement sur sa page cible.
 */
export function planCannibalisation(
  found: readonly AlertCandidate[],
  recent: readonly RecentAlertRef[],
  series: readonly SerieCannibalisation[],
  hold: (open: RecentAlertRef) => Hold,
): EpisodePlan {
  const plan: EpisodePlan = { candidates: [], keep: new Set(), close: {} };
  const byKeyword = new Map<string, RecentAlertRef[]>();
  for (const a of [...recent].sort(byWeek)) {
    const keywordId = cannibalisationKeywordOf(a.dedupKey);
    if (keywordId) byKeyword.set(keywordId, [...(byKeyword.get(keywordId) ?? []), a]);
  }
  const back = (keywordId: string, a: RecentAlertRef): boolean => revenuSurLaCibleDepuis(keywordId, series, openAlertWeek(a) ?? "");
  const seen = new Set<string>();

  for (const c of found) {
    const keywordId = cannibalisationKeywordOf(c.dedupKey);
    if (!keywordId) continue;
    seen.add(keywordId);
    const mine = byKeyword.get(keywordId) ?? [];
    const [primary, ...others] = mine.filter(isOpen);
    if (primary) {
      plan.candidates.push(onto(c, primary));
      for (const a of others) plan.close[a.dedupKey] = "duplicate";
      continue;
    }
    const last = mine.at(-1);
    if (!last || back(keywordId, last)) plan.candidates.push(c);
    else if (last.autoResolved) plan.candidates.push(onto(c, last));
  }

  for (const [keywordId, list] of byKeyword) {
    if (seen.has(keywordId)) continue;
    const [primary, ...others] = list.filter(isOpen);
    if (!primary) continue;
    const verdict = hold(primary);
    if (verdict.holds || others.some((a) => hold(a).holds)) plan.keep.add(primary.dedupKey);
    else plan.close[primary.dedupKey] = verdict.cause ?? "recovered";
    for (const a of others) plan.close[a.dedupKey] = "duplicate";
  }
  return plan;
}
