/**
 * Règles PURES des alertes fondées sur les relevés de positions : aucune lecture de données, aucun accès à la base.
 * L'entrée est une liste de `RankPair` (un mot-clé suivi sur un appareil, semaine courante contre semaine précédente), construite
 * par `rank-data.ts`. La sortie est une liste de candidats (`AlertCandidate`) et, pour les alertes déjà ouvertes, le verdict
 * `holdOf` qui sert à remplir `keepKeys`.
 *
 * Conventions : une position `null` = non classé = `NOT_RANKED_POSITION` (100) dans les comparaisons de places ;
 * « dans le top N » = classé ET position <= N (un mot-clé non classé n'est jamais dans un top).
 *
 * Baisse confirmée : un relevé hebdomadaire seul est volatil (la page de résultats de Google change d'une session à l'autre).
 * Une chute de position, une sortie du top 10 ou un dépassement dû au recul du site ne donnent une alerte que si la baisse est
 * vue sur un second relevé : l'autre appareil la même semaine, ou le même appareil deux relevés de suite (`assessDecline`, calcul
 * dans `decline-runs.ts`).
 *
 * Mesure : une page de résultats lue en partie (`depthRead`) ne prouve qu'une borne basse. On compare cette borne, jamais « hors du
 * top 100 » ; un relevé faible (chute non confirmée par la collecte) ne déclenche rien à lui seul.
 */
import { measureCheck } from "@/lib/seo/rank-measure";
import type { RankCheckStatus, RankConfirmStatus } from "@/lib/seo/rank-types";
import {
  at100,
  declineRuns,
  HYSTERESIS_RECOVERY_READINGS,
  heldTwice,
  inTop,
  isRecovered,
  isSolidReading,
  isWeakReading,
  lossOf,
  MAX_WEEK_GAP_DAYS,
  provenPosition,
  unmeasuredBeyond,
  weekGapDays,
  type DeclineProof,
  type DeclineRun,
  type DeclineTest,
  type RankReading,
} from "./decline-runs";
import {
  competitorAheadKey,
  customAlertKey,
  describeAlertRule,
  digestKey,
  leaveTop10Key,
  positionDropBatchKey,
  positionDropKey,
  type AlertDetail,
  type AlertDetailValue,
  type AlertRuleDevice,
  type AlertSeverity,
  type ResolvedCause,
  type SeoAlertRuleDto,
} from "./types";
import type { AlertCandidate, OpenAlertRef } from "./eval-types";
import { weekLabel } from "./week-label";

export { at100, HYSTERESIS_RECOVERY_READINGS, inTop, MAX_WEEK_GAP_DAYS, type DeclineTest, type RankReading };

/** Positions des concurrents suivis sur un relevé : clé = domaine normalisé, valeur = rang (null = absent du top 100). */
export type CompetitorRanks = Record<string, number | null>;

/** Un mot-clé suivi sur un appareil : relevé de la semaine courante et relevé d'avant. */
export interface RankPair {
  keywordId: string;
  query: string;
  device: AlertRuleDevice;
  /** Étiquettes en minuscules. */
  tags: string[];
  /** Page cible prévue du mot-clé (null = page à créer). */
  page: string | null;
  /** Lundi de la semaine courante (celle du dernier relevé du site pour cet appareil). */
  weekStart: string;
  /** Lundi du relevé précédent ; null si le mot-clé est nouveau. */
  previousWeek: string | null;
  /** Faux = mot-clé nouveau : aucune alerte de comparaison. */
  hasPrevious: boolean;
  /** Position courante ; null = absent de ce qui a été lu (voir `depthRead` et `weak`). */
  position: number | null;
  /** Position du dernier relevé MESURÉ d'avant (14 jours au plus) : null = hors du top 100, jamais « non mesuré ». */
  previousPosition: number | null;
  /** Page classée (relevé courant). */
  url: string | null;
  /** Statut de collecte du relevé courant (« OK » | « SUSPECT »). Absent = « OK ». */
  status?: RankCheckStatus;
  /** État de confirmation automatique (`:cf`) du relevé courant. Absent = « NONE ». */
  confirmStatus?: RankConfirmStatus;
  /** Relevé courant faible (chute que la collecte n'a pas pu confirmer). Absent = déduit du statut. */
  weak?: boolean;
  /** Rang jusqu'auquel la page de résultats courante a été lue ; null ou absent = inconnu. */
  depthRead?: number | null;
  /**
   * Rangs des concurrents suivis. Absent = non chargés. `previous` null = relevé précédent sans données exploitables
   * (aucun résultat enregistré) : on ne peut alors pas affirmer que le concurrent n'était pas devant.
   */
  competitors?: { current: CompetitorRanks; previous: CompetitorRanks | null };
  /**
   * Relevés du même appareil (même mot-clé, même lieu), du plus récent au plus ancien, relevé courant compris. Absent = non
   * chargés : seuls le relevé courant et le précédent sont alors connus.
   */
  history?: RankReading[];
  /**
   * Relevés de l'AUTRE appareil (même mot-clé, même lieu), du plus récent au plus ancien, jusqu'à la semaine courante comprise.
   * Absent ou vide = aucun second relevé pour recouper une baisse.
   */
  otherDevice?: RankReading[];
}

export interface RankRuleContext {
  siteId: string;
  /** Étiquette des mots-clés prioritaires (minuscules). */
  priorityTag: string;
  /** Nombre de places perdues qui déclenche `position_drop`. */
  positionDropPlaces: number;
  /**
   * Vrai si au moins un mot-clé suivi du site porte l'étiquette prioritaire (même sans relevé). Absent : déduit des paires.
   */
  hasTaggedKeywords?: boolean;
}

// ─────────────────────────────────────────────────────────────
// Petits outils
// ─────────────────────────────────────────────────────────────

const deviceText = (d: AlertRuleDevice): string => (d === "mobile" ? "mobile" : "ordinateur");
const placeText = (p: number | null): string => (p === null ? "hors du top 100" : `position ${p}`);
/** Position d'un relevé, en clair : une page lue en partie ne dit jamais « hors du top 100 ». */
function readingText(r: Pick<RankReading, "position" | "depthRead">): string {
  const beyond = unmeasuredBeyond(r);
  return beyond === null ? placeText(r.position) : `non mesuré au-delà du rang ${beyond}`;
}
/** Place du site face à un concurrent, à la suite de la position de celui-ci. */
function siteSideText(r: Pick<RankReading, "position" | "depthRead">): string {
  const beyond = unmeasuredBeyond(r);
  if (beyond !== null) return `, votre site n'est pas dans les ${beyond} premiers`;
  return r.position === null ? ", votre site est hors du top 100" : ` contre ${placeText(r.position)}`;
}
/** Valeur « après » du détail : le rang, null (hors du top 100), ou le texte qui dit jusqu'où la page a été lue. */
function afterDetail(r: Pick<RankReading, "position" | "depthRead">): Pick<AlertDetail, "after" | "unit"> {
  return unmeasuredBeyond(r) === null ? { after: r.position, unit: "place" } : { after: readingText(r) };
}
/** Perte en clair : « 9 places », ou « au moins 14 places » quand seule une borne basse est prouvée. */
const lossText = (r: Pick<RankReading, "position" | "depthRead">, lost: number): string => `${unmeasuredBeyond(r) === null ? "" : "au moins "}${placesText(lost)}`;
const placesText = (n: number): string => `${n} place${n > 1 ? "s" : ""}`;

/** Domaine normalisé comme dans les clés : minuscules, sans protocole, sans « www. », sans chemin. */
export function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "")
    .replace(/\.$/, "");
}

/** Mots-clés prioritaires (A2) : ceux qui portent l'étiquette ; si personne ne la porte, ceux du top 10 précédent. */
export function priorityPairs(pairs: readonly RankPair[], ctx: Pick<RankRuleContext, "priorityTag" | "hasTaggedKeywords">): RankPair[] {
  const tag = ctx.priorityTag.trim().toLowerCase();
  const tagged = ctx.hasTaggedKeywords ?? pairs.some((p) => p.tags.includes(tag));
  if (tagged) return pairs.filter((p) => p.tags.includes(tag));
  return pairs.filter((p) => p.hasPrevious && inTop(p.previousPosition, 10));
}

const byQuery = (a: RankPair, b: RankPair): number => (a.query < b.query ? -1 : a.query > b.query ? 1 : a.device < b.device ? -1 : a.device > b.device ? 1 : 0);

// ─────────────────────────────────────────────────────────────
// Baisse confirmée par un second relevé
// ─────────────────────────────────────────────────────────────

/** Au moins `places` places perdues (non classé = 100). */
export const lostAtLeast =
  (places: number): DeclineTest =>
  (before, after) =>
    at100(after) - at100(before) >= places;
/** Était dans le top 10, n'y est plus. */
export const leftTop10: DeclineTest = (before, after) => inTop(before, 10) && !inTop(after, 10);

export type DeclineVerdict =
  | { status: "none" }
  /** Baisse vue sur un seul relevé : rien ne la recoupe encore. */
  | { status: "unconfirmed" }
  | {
      status: "confirmed";
      /** `both_devices` : l'autre appareil la montre aussi cette semaine ; `two_readings` : deux relevés de suite sur cet appareil. */
      proof: DeclineProof;
      /** Position de référence (avant la baisse) et semaine de son relevé. */
      before: number | null;
      beforeWeek: string;
      /** Semaine où la baisse a été confirmée pour la première fois depuis le dernier bon relevé. */
      confirmedWeek: string;
      run: DeclineRun;
    };

/** Relevé courant d'une paire, vu comme un relevé d'historique. */
const currentReading = (p: RankPair): RankReading => ({ weekStart: p.weekStart, position: p.position, status: p.status, weak: p.weak, depthRead: p.depthRead });

/** Relevés connus d'une paire, du plus récent au plus ancien. */
export function readingsOf(p: RankPair): RankReading[] {
  if (p.history && p.history.length > 0) return p.history;
  const out: RankReading[] = [currentReading(p)];
  if (p.hasPrevious && p.previousWeek) out.push({ weekStart: p.previousWeek, position: p.previousPosition });
  return out;
}

/** Suites de relevés bas d'une paire au sens de `declined`, de la plus ancienne à la plus récente. */
export const runsOf = (p: RankPair, declined: DeclineTest): DeclineRun[] => declineRuns(readingsOf(p), p.otherDevice ?? [], declined);

/**
 * Seuil de plausibilité sur un seul relevé : une chute de plus de 50 places, ou une disparition, vue une seule semaine est annoncée
 * comme « en attente de confirmation », même si l'autre appareil la montre aussi.
 */
export const IMPLAUSIBLE_DROP_PLACES = 50;

/** Seuils de déclenchement d'une alerte synthétique `position_drop_batch` (salve de chutes brutales simultanées). */
export const BATCH_DROP_MIN_KEYWORDS = 5;
export const BATCH_DROP_MIN_RATIO = 0.3;
export const BATCH_DROP_RATIO_FLOOR = 3;

/** Chute brutale vue une seule semaine : même phrase dans la carte et dans le message WhatsApp, jamais « confirmée ». */
export const SINGLE_READING_TEXT = "Baisse vue sur les deux appareils, mais sur un seul relevé : le prochain relevé dira si elle dure.";

/**
 * Une baisse depuis le top 10 est-elle établie au relevé courant ? Voir `decline-runs.ts` pour les deux preuves acceptées. Le verdict
 * reste « confirmed » tant que la baisse dure : `confirmedWeek` dit depuis quand.
 */
export function assessDecline(p: RankPair, declined: DeclineTest): DeclineVerdict {
  const run = runsOf(p, declined).at(-1);
  const low = run?.lows.at(-1);
  if (!run || run.ended || !low || low.weekStart !== readingsOf(p)[0]?.weekStart) return { status: "none" };
  if (!run.confirmation) return { status: run.lows.length === 1 ? "unconfirmed" : "none" };
  return {
    status: "confirmed",
    proof: run.proofs.at(-1) ?? (run.latest ?? run.confirmation).proof,
    before: run.base.position,
    beforeWeek: run.base.weekStart,
    confirmedWeek: (run.latest ?? run.confirmation).week,
    run,
  };
}

type ConfirmedDecline = Extract<DeclineVerdict, { status: "confirmed" }>;

const otherDeviceText = (d: AlertRuleDevice): string => deviceText(d === "mobile" ? "desktop" : "mobile");

/** Chute brutale (plus de 50 places, ou disparition) qui n'a été vue qu'une semaine. */
function isImplausibleSingleReading(v: ConfirmedDecline): boolean {
  const low = v.run.lows.at(-1)!;
  return (v.proof !== "two_readings" || v.run.latest === null) && (lossOf(v.run, low) > IMPLAUSIBLE_DROP_PLACES || low.position === null);
}

/** Phrase de preuve portée par le détail de l'alerte. Les semaines comparées sont dans le détail (`beforeWeek`, `weekStart`), pas ici. */
function proofNote(p: RankPair, v: ConfirmedDecline, implausible: boolean): string {
  const low = v.run.lows.at(-1)!;
  const earlier = v.run.lows.at(-2);
  const parts: string[] = [];
  if (v.run.latest === null) parts.push("Nouveau recul après un bon relevé : le prochain relevé dira s'il dure.");
  else if (implausible) parts.push(SINGLE_READING_TEXT);
  else if (v.proof === "both_devices") parts.push(`Baisse confirmée : le relevé ${otherDeviceText(p.device)} de la même semaine la montre aussi.`);
  else {
    parts.push(`Baisse confirmée par deux relevés de suite sur ${deviceText(p.device)}.`);
    if (earlier && weekGapDays(earlier.weekStart, low.weekStart) > 7) parts.push("Le relevé entre les deux n'a pas pu être mesuré : il n'est pas compté.");
  }
  if (isWeakReading(low)) parts.push("Le relevé de cette semaine n'a pas pu être contrôlé par un second passage.");
  const beyond = unmeasuredBeyond(low);
  if (beyond !== null) parts.push(`Google n'a rendu que ${beyond} résultats cette semaine : la position exacte est inconnue au-delà.`);
  return parts.join(" ");
}

/** Champs communs d'une alerte de baisse : identité de la suite, avant / après, preuve. */
function declineFields(p: RankPair, v: ConfirmedDecline): Pick<AlertCandidate, "detail" | "episode" | "unconfirmed"> & { low: RankReading; lost: number } {
  const low = v.run.lows.at(-1)!;
  const implausible = isImplausibleSingleReading(v);
  const waiting = implausible || isWeakReading(low);
  return {
    low,
    lost: lossOf(v.run, low),
    detail: baseDetail(p, {
      before: v.before,
      ...afterDetail(low),
      beforeWeek: v.beforeWeek,
      weekStart: p.weekStart,
      note: proofNote(p, v, implausible),
      ...(implausible ? { awaitingConfirmation: true } : {}),
    }),
    episode: { start: v.run.lows[0]!.weekStart, confirmedWeek: v.confirmedWeek },
    ...(waiting ? { unconfirmed: true } : {}),
  };
}

// ─────────────────────────────────────────────────────────────
// 1. Chute de position (individuelle ou groupée par salve)
// ─────────────────────────────────────────────────────────────

/**
 * Critique : le niveau de départ était tenu, le niveau bas est vu sur DEUX relevés sûrs de suite du même appareil, et la plus petite des
 * deux pertes atteint 3 fois le seuil. Une seule semaine, même recoupée par l'autre appareil, reste « à surveiller » : l'alerte
 * s'aggrave au relevé suivant.
 */
const isCriticalDrop = (run: DeclineRun, places: number): boolean => heldTwice(run, (a, b) => Math.min(lossOf(run, a), lossOf(run, b)) >= 3 * places);

export interface PositionDropContext extends RankRuleContext {
  /** Couples (`pendingKey`) qui ont déjà leur propre alerte pour cette baisse : ils n'entrent pas dans une alerte groupée. */
  alone?: ReadonlySet<string>;
  /** Faux : jamais d'alerte groupée (sert à retrouver l'alerte propre de chaque mot-clé). Défaut : vrai. */
  grouped?: boolean;
}

export function evaluatePositionDrop(pairs: readonly RankPair[], ctx: PositionDropContext): AlertCandidate[] {
  interface Drop {
    pair: RankPair;
    verdict: ConfirmedDecline;
    critical: boolean;
  }
  const drops: Drop[] = [];
  const top10 = new Map<AlertRuleDevice, Set<string>>();
  const inTop10 = (p: RankPair): void => void top10.set(p.device, (top10.get(p.device) ?? new Set<string>()).add(p.keywordId));
  for (const p of [...pairs].sort(byQuery)) {
    if (p.hasPrevious && inTop(p.previousPosition, 10)) inTop10(p);
    const verdict = assessDecline(p, lostAtLeast(ctx.positionDropPlaces));
    if (verdict.status !== "confirmed") continue;
    inTop10(p);
    drops.push({ pair: p, verdict, critical: isCriticalDrop(verdict.run, ctx.positionDropPlaces) });
  }

  // Salve : chutes brutales et CONFIRMÉES du même appareil, commencées la même semaine.
  const buckets = new Map<string, Drop[]>();
  for (const d of ctx.grouped === false ? [] : drops) {
    if (lossOf(d.verdict.run, d.verdict.run.lows.at(-1)!) <= IMPLAUSIBLE_DROP_PLACES || ctx.alone?.has(pendingKey(d.pair.keywordId, d.pair.device))) continue;
    const key = `${d.pair.device}|${d.verdict.run.lows[0]!.weekStart}`;
    buckets.set(key, [...(buckets.get(key) ?? []), d]);
  }
  const out: AlertCandidate[] = [];
  const batched = new Set<Drop>();
  for (const [, list] of [...buckets].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const n = list.length;
    const { device, weekStart } = list[0]!.pair;
    const known = top10.get(device)?.size ?? 0;
    if (n < BATCH_DROP_MIN_KEYWORDS && !(n >= BATCH_DROP_RATIO_FLOOR && n / known >= BATCH_DROP_MIN_RATIO)) continue;
    for (const d of list) batched.add(d);
    const critical = list.filter((d) => d.critical).length * 2 > n;
    const confirmedWeek = list.map((d) => d.verdict.confirmedWeek).sort()[0]!;
    const items = list.slice(0, 50).map(({ pair: p, verdict: v }) => ({
      label: p.query.slice(0, 300),
      keywordId: p.keywordId,
      query: p.query.slice(0, 300),
      before: v.before,
      after: afterDetail(v.run.lows.at(-1)!).after,
    }));
    const beforeWeeks = new Set(list.map((d) => d.verdict.beforeWeek));
    const baseNote = `Chute groupée de ${n} mots-clés sur le même relevé — anomalie probable de collecte, d'indexation ou de pénalité globale.`;
    out.push({
      dedupKey: positionDropBatchKey({ siteId: ctx.siteId, device, weekStart: confirmedWeek }),
      kind: "position_drop_batch",
      subject: `${n} mots-clés (${deviceText(device)})`,
      title: `Chute groupée de ${n} mots-clés sur ${deviceText(device)} (semaine du ${weekLabel(weekStart)})`,
      detail: {
        ...(beforeWeeks.size === 1 ? { beforeWeek: [...beforeWeeks][0] } : {}),
        weekStart,
        unit: "place",
        device,
        items,
        note: n > items.length ? `${baseNote} (${items.length} premiers affichés.)` : baseNote,
        ...(critical ? {} : { awaitingConfirmation: true }),
      },
      severity: critical ? "critical" : "warning",
      episode: { start: list[0]!.verdict.run.lows[0]!.weekStart, confirmedWeek },
      ...(critical ? {} : { unconfirmed: true }),
    });
  }

  for (const d of drops) {
    if (batched.has(d)) continue;
    const { pair: p, verdict } = d;
    const { low, lost, ...fields } = declineFields(p, verdict);
    out.push({
      dedupKey: positionDropKey({ siteId: ctx.siteId, keywordId: p.keywordId, device: p.device, weekStart: verdict.confirmedWeek }),
      kind: "position_drop",
      subject: p.query,
      title: `« ${p.query} » perd ${lossText(low, lost)} sur ${deviceText(p.device)} (${placeText(verdict.before)} vers ${readingText(low)})`,
      ...fields,
      severity: d.critical ? "critical" : "warning",
    });
  }
  return out;
}

function baseDetail(p: RankPair, over: AlertDetail): AlertDetail {
  const detail: AlertDetail = { ...over, device: p.device, keyword: p.query };
  const page = p.url ?? p.page;
  if (page) detail.page = page.slice(0, 2000);
  return detail;
}

// ─────────────────────────────────────────────────────────────
// 2. Sortie du top 10 (mot-clé prioritaire)
// ─────────────────────────────────────────────────────────────

/**
 * Mots-clés visés par « sortie du top 10 » : les prioritaires ; sans aucun mot-clé étiqueté, tous (`assessDecline` ne retient que
 * ceux qui partent du top 10).
 */
function leaveTop10Pairs(pairs: readonly RankPair[], ctx: RankRuleContext): RankPair[] {
  const tag = ctx.priorityTag.trim().toLowerCase();
  const tagged = ctx.hasTaggedKeywords ?? pairs.some((p) => p.tags.includes(tag));
  return tagged ? pairs.filter((p) => p.tags.includes(tag)) : [...pairs];
}

export function evaluateLeaveTop10(pairs: readonly RankPair[], ctx: RankRuleContext): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  for (const p of leaveTop10Pairs(pairs, ctx).sort(byQuery)) {
    const verdict = assessDecline(p, leftTop10);
    if (verdict.status !== "confirmed") continue;
    const { low, lost: _lost, ...fields } = declineFields(p, verdict);
    void _lost;
    out.push({
      dedupKey: leaveTop10Key({ siteId: ctx.siteId, keywordId: p.keywordId, device: p.device, weekStart: verdict.confirmedWeek }),
      kind: "leave_top10",
      subject: p.query,
      title: `« ${p.query} » sort du top 10 sur ${deviceText(p.device)} (${placeText(verdict.before)} vers ${readingText(low)})`,
      ...fields,
      // Critique : hors du top 100 sur deux relevés sûrs de suite.
      severity: heldTwice(verdict.run, (a, b) => provenPosition(a) === at100(null) && provenPosition(b) === at100(null)) ? "critical" : "warning",
    });
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// 3. Concurrent passé devant (mot-clé prioritaire)
// ─────────────────────────────────────────────────────────────

/** Vrai si le concurrent est classé devant le site (rang strictement inférieur ; site non classé = 100). */
export function isAhead(competitorRank: number | null | undefined, sitePosition: number | null): boolean {
  return typeof competitorRank === "number" && competitorRank < at100(sitePosition);
}

export function evaluateCompetitorAhead(pairs: readonly RankPair[], ctx: RankRuleContext): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  for (const p of priorityPairs(pairs, ctx).sort(byQuery)) {
    // Sans relevé précédent ou sans résultats précédents exploitables, on ne peut pas dire qu'il vient de passer devant.
    if (!p.hasPrevious || !p.competitors || !p.competitors.previous) continue;
    const site = currentReading(p);
    // Un relevé faible seul n'établit rien.
    if (isWeakReading(site)) continue;
    // Le site recule cette semaine sans second relevé pour le confirmer : le dépassement n'est pas établi.
    if (assessDecline(p, lostAtLeast(ctx.positionDropPlaces)).status === "unconfirmed" || assessDecline(p, leftTop10).status === "unconfirmed") continue;
    for (const domain of Object.keys(p.competitors.current).sort()) {
      const now = p.competitors.current[domain];
      if (!isAhead(now, provenPosition(site))) continue;
      if (isAhead(p.competitors.previous[domain], p.previousPosition)) continue;
      out.push({
        dedupKey: competitorAheadKey({ siteId: ctx.siteId, keywordId: p.keywordId, device: p.device, domain, weekStart: p.weekStart }),
        kind: "competitor_ahead",
        subject: p.query,
        title: `${domain} passe devant votre site sur « ${p.query} » (${deviceText(p.device)}) : position ${now}${siteSideText(site)}`,
        detail: baseDetail(p, {
          before: p.competitors.previous[domain] ?? null,
          after: now ?? null,
          ...(p.previousWeek ? { beforeWeek: p.previousWeek } : {}),
          weekStart: p.weekStart,
          unit: "place",
          note: `Votre site : ${readingText(site)}. Le concurrent ${domain} est classé ${now}.`,
        }),
        severity: "warning",
      });
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// 4. Règles personnalisées
// ─────────────────────────────────────────────────────────────

/** La règle s'applique-t-elle à cette paire ? (cible, appareil). */
export function ruleMatches(rule: Pick<SeoAlertRuleDto, "target" | "keywordId" | "tag" | "device">, p: RankPair): boolean {
  if (rule.device && rule.device !== p.device) return false;
  if (rule.target === "keyword") return !!rule.keywordId && rule.keywordId === p.keywordId;
  return !!rule.tag && p.tags.includes(rule.tag.trim().toLowerCase());
}

/** La condition est-elle vraie entre la position d'avant et la position actuelle ? */
export function conditionHolds(condition: SeoAlertRuleDto["condition"], threshold: number, before: number | null, after: number | null): boolean {
  switch (condition) {
    case "drop":
      return at100(after) - at100(before) >= threshold;
    case "gain":
      return at100(before) - at100(after) >= threshold;
    case "enter_top":
      return !inTop(before, threshold) && inTop(after, threshold);
    case "leave_top":
      return inTop(before, threshold) && !inTop(after, threshold);
  }
}

/**
 * Relevés à comparer pour une règle personnalisée. Le départ est toujours le dernier relevé SÛR d'avant (14 jours au plus) ; un relevé
 * faible ne déclenche la règle que si le relevé suivant, même faible, montre la même chose.
 */
function customComparison(p: RankPair, holds: (before: number | null, after: number) => boolean): { before: RankReading; after: RankReading } | null {
  const [current, ...older] = readingsOf(p);
  if (!current) return null;
  const before = older.find(isSolidReading);
  if (!before || weekGapDays(before.weekStart, current.weekStart) > MAX_WEEK_GAP_DAYS) return null;
  if (!holds(before.position, provenPosition(current))) return null;
  if (isWeakReading(current)) {
    const previous = older[0];
    if (!previous || previous === before || !holds(before.position, provenPosition(previous))) return null;
  }
  return { before, after: current };
}

export function evaluateCustomRules(pairs: readonly RankPair[], rules: readonly SeoAlertRuleDto[], ctx: Pick<RankRuleContext, "siteId">): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  for (const rule of rules) {
    if (!rule.enabled || rule.siteId !== ctx.siteId) continue;
    // Une règle sur un mot-clé inconnu du site ou plus suivi ne trouve aucune paire : elle est ignorée.
    for (const p of [...pairs].sort(byQuery)) {
      if (!p.hasPrevious || !ruleMatches(rule, p)) continue;
      const found = customComparison(p, (before, after) => conditionHolds(rule.condition, rule.threshold, before, after));
      if (!found) continue;
      const good = rule.condition === "gain" || rule.condition === "enter_top";
      out.push({
        dedupKey: customAlertKey({ siteId: ctx.siteId, ruleId: rule.id, keywordId: p.keywordId, device: p.device, weekStart: p.weekStart }),
        kind: "custom",
        subject: p.query,
        title: `${rule.name} : « ${p.query} » sur ${deviceText(p.device)} (${describeAlertRule(rule)}) : ${placeText(found.before.position)} vers ${readingText(found.after)}`,
        detail: baseDetail(p, {
          before: found.before.position,
          ...afterDetail(found.after),
          beforeWeek: found.before.weekStart,
          weekStart: p.weekStart,
          note: `Règle « ${rule.name} » : ${describeAlertRule(rule)}.`,
        }),
        severity: good ? "info" : "warning",
        ruleId: rule.id,
      });
    }
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// 5. Récapitulatif hebdomadaire
// ─────────────────────────────────────────────────────────────

export interface DigestStats {
  total: number;
  top3: number;
  /** Positions 4 à 10. */
  top10: number;
  /** Positions 11 à 100. */
  top100: number;
  notRanked: number;
  /** Site absent d'une page lue en partie, ou chute non confirmée : ni classé, ni absent. */
  unmeasured: number;
  gains: number;
  losses: number;
}

interface Mover {
  p: RankPair;
  delta: number;
}

const isMeasured = (p: RankPair): boolean => measureCheck(currentReading(p)) !== "unknown";

/** Gains et pertes entre deux positions mesurées seulement. */
function movers(pairs: readonly RankPair[]): Mover[] {
  return pairs.filter((p) => p.hasPrevious && isMeasured(p)).map((p) => ({ p, delta: at100(p.previousPosition) - at100(p.position) }));
}

export function digestStats(pairs: readonly RankPair[]): DigestStats {
  const s: DigestStats = { total: pairs.length, top3: 0, top10: 0, top100: 0, notRanked: 0, unmeasured: 0, gains: 0, losses: 0 };
  for (const p of pairs) {
    if (!isMeasured(p)) s.unmeasured++;
    else if (p.position === null) s.notRanked++;
    else if (p.position <= 3) s.top3++;
    else if (p.position <= 10) s.top10++;
    else s.top100++;
  }
  for (const m of movers(pairs)) {
    if (m.delta > 0) s.gains++;
    else if (m.delta < 0) s.losses++;
  }
  return s;
}

/**
 * Récapitulatif d'un site pour la semaine `weekStart` (lundi de la semaine de `now`). `pairs` = paires d'UN appareil dont
 * la semaine courante est `weekStart`. Renvoie null s'il n'y a rien à résumer.
 */
export function evaluateDigest(pairs: readonly RankPair[], ctx: { siteId: string; weekStart: string }): AlertCandidate | null {
  const rows = pairs.filter((p) => p.weekStart === ctx.weekStart);
  if (rows.length === 0) return null;
  const stats = digestStats(rows);
  const all = movers(rows);
  const rank = (a: Mover, b: Mover): number => (a.p.query < b.p.query ? -1 : a.p.query > b.p.query ? 1 : 0);
  const gains = all.filter((m) => m.delta > 0).sort((a, b) => b.delta - a.delta || rank(a, b)).slice(0, 5);
  const losses = all.filter((m) => m.delta < 0).sort((a, b) => a.delta - b.delta || rank(a, b)).slice(0, 5);
  const item = (prefix: string, m: Mover) => ({ label: `${prefix} : ${m.p.query}`.slice(0, 300), before: m.p.previousPosition, after: m.p.position });
  const device = rows[0].device;
  return {
    dedupKey: digestKey({ siteId: ctx.siteId, weekStart: ctx.weekStart }),
    kind: "digest",
    subject: `Semaine du ${weekLabel(ctx.weekStart)}`,
    title: `Récapitulatif de la semaine du ${weekLabel(ctx.weekStart)} : ${stats.top3 + stats.top10} mot${stats.top3 + stats.top10 > 1 ? "s-clés" : "-clé"} dans le top 10, ${stats.gains} gain${stats.gains > 1 ? "s" : ""}, ${stats.losses} perte${stats.losses > 1 ? "s" : ""}`,
    detail: {
      device,
      weekStart: ctx.weekStart,
      unit: "place",
      items: [...gains.map((m) => item("Gain", m)), ...losses.map((m) => item("Perte", m))],
      note: `Sur ${stats.total} mots-clés (${deviceText(device)}) : top 3 : ${stats.top3} ; 4 à 10 : ${stats.top10} ; 11 à 100 : ${stats.top100} ; non classés : ${stats.notRanked}${stats.unmeasured > 0 ? ` ; non mesurés : ${stats.unmeasured}` : ""}. Gains : ${stats.gains} ; pertes : ${stats.losses}.`,
    },
    severity: "info" satisfies AlertSeverity,
  };
}

// ─────────────────────────────────────────────────────────────
// Résolution automatique : l'alerte ouverte reste-t-elle vraie ?
// ─────────────────────────────────────────────────────────────

interface ParsedKey {
  keywordId: string;
  device: AlertRuleDevice;
  /** Concurrent (competitor_ahead) ou règle (custom). */
  extra: string | null;
}

/** Mot-clé d'une alerte `cannibalisation` : clé d'aujourd'hui (« tous » les appareils) ou d'avant (un appareil). */
export function cannibalisationKeywordOf(key: string): string | null {
  const parts = key.split(":");
  return parts[0] === "seo" && parts[1] === "cannibalisation" && parts.length === 6 && /^(tous|desktop|mobile)$/.test(parts[4]) ? parts[3] : null;
}

/** Lit la clé de dédoublonnage (aucun « : » dans les morceaux). Null si elle n'a pas la forme attendue. */
export function parseOpenKey(key: string, kind: OpenAlertRef["kind"]): ParsedKey | null {
  const parts = key.split(":");
  if (parts[0] !== "seo" || parts[1] !== kind) return null;
  const device = (d: string): AlertRuleDevice | null => (d === "desktop" || d === "mobile" ? d : null);
  if ((kind === "position_drop" || kind === "leave_top10") && parts.length === 6) {
    const d = device(parts[4]);
    return d ? { keywordId: parts[3], device: d, extra: null } : null;
  }
  if (kind === "competitor_ahead" && parts.length === 7) {
    const d = device(parts[4]);
    if (!d) return null;
    try {
      return { keywordId: parts[3], device: d, extra: normalizeDomain(decodeURIComponent(parts[5])) };
    } catch {
      return null;
    }
  }
  if (kind === "custom" && parts.length === 7) {
    const d = device(parts[5]);
    return d ? { keywordId: parts[4], device: d, extra: parts[3] } : null;
  }
  return null;
}

export interface StillHoldsContext {
  positionDropPlaces: number;
  /** Règles du site (pour les alertes personnalisées : la règle doit exister, être active et viser toujours ce mot-clé). */
  rules?: readonly SeoAlertRuleDto[];
  /**
   * Couples (mot-clé, appareil) suivis qui n'ont pas encore de relevé pour la semaine courante (collecte en cours, voir
   * `pendingKey`). Leurs alertes ouvertes sont gardées : on ne sait pas encore si la situation a changé.
   */
  pending?: ReadonlySet<string>;
  /** Étiquette prioritaire et présence d'au moins un mot-clé étiqueté (sert quand les résultats d'un relevé manquent). */
  priority?: Pick<RankRuleContext, "priorityTag" | "hasTaggedKeywords">;
}

/** Clé d'une alerte groupée `seo:position_drop_batch:<siteId>:<device>:<weekStart>`. */
function parseBatchOpenKey(key: string): { device: AlertRuleDevice; weekStart: string } | null {
  const parts = key.split(":");
  if (parts[0] !== "seo" || parts[1] !== "position_drop_batch" || parts.length !== 5) return null;
  const d = parts[3] === "desktop" || parts[3] === "mobile" ? parts[3] : null;
  const weekStart = /^\d{4}-\d{2}-\d{2}$/.test(parts[4] ?? "") ? parts[4]! : null;
  return d && weekStart ? { device: d, weekStart } : null;
}

/** Semaine d'ouverture de l'alerte (AAAA-MM-JJ) : fin de la clé, sinon `detail.weekStart` (qui suit les mises à jour). */
export function openAlertWeek(open: Pick<OpenAlertRef, "dedupKey" | "detail">): string | null {
  const last = open.dedupKey.split(":").at(-1);
  return last && /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : (open.detail.weekStart ?? null);
}

/** Une alerte ouverte tient-elle encore ? Sinon, `cause` dit pourquoi elle est close (affichée dans la carte). */
export type Hold = { holds: true } | { holds: false; cause?: ResolvedCause };
const HOLDS: Hold = { holds: true };

/**
 * Une alerte de baisse ouverte tient tant que la suite de relevés bas qui la justifie n'est pas terminée par deux relevés sûrs
 * rétablis. Si l'historique montre que la baisse n'a jamais été confirmée (règles d'avant), elle est close. Quand l'historique ne
 * remonte pas assez loin pour en juger, on s'en tient à la position d'avant enregistrée dans l'alerte.
 */
function declineHold(p: RankPair, o: { week: string | null; before: number | null | undefined; beforeWeek: string | undefined; declined: DeclineTest }): Hold {
  const history = readingsOf(p);
  const { week, declined } = o;
  const origin = o.beforeWeek ?? week;
  if (week && origin && history.some((r) => r.weekStart < origin)) {
    const run = runsOf(p, declined).findLast((r) => r.lows[0]!.weekStart <= week && (!r.ended || r.lows.at(-1)!.weekStart >= week));
    if (run?.confirmation) return isRecovered(history, week, (r) => declined(run.base.position, provenPosition(r))) ? { holds: false, cause: "recovered" } : HOLDS;
    // Jamais confirmée et toujours basse : close. Déjà revenue (relevé de la semaine refait) : elle suit le rétablissement normal.
    const latest = history[0];
    if (typeof o.before !== "number" || !latest || !isSolidReading(latest) || declined(o.before, provenPosition(latest))) return { holds: false, cause: "unconfirmed" };
  }
  const before = o.before;
  if (typeof before !== "number") return { holds: false, cause: "unconfirmed" };
  return isRecovered(history, week, (r) => declined(before, provenPosition(r))) ? { holds: false, cause: "recovered" } : HOLDS;
}

/** Clé d'un couple (mot-clé, appareil) dans `StillHoldsContext.pending`. */
export const pendingKey = (keywordId: string, device: AlertRuleDevice): string => `${keywordId}|${device}`;

/**
 * Dernière valeur observée (`detail.current`) d'une alerte gardée ouverte, ou `undefined` si la donnée courante manque
 * (mot-clé en attente ou type d'alerte sans position scalaire unique).
 */
export function currentObservationFor(open: OpenAlertRef, current: readonly RankPair[]): AlertDetailValue | undefined {
  if (open.kind !== "position_drop" && open.kind !== "leave_top10" && open.kind !== "competitor_ahead" && open.kind !== "custom") {
    return undefined;
  }
  const key = parseOpenKey(open.dedupKey, open.kind);
  if (!key) return undefined;
  const p = current.find((x) => x.keywordId === key.keywordId && x.device === key.device);
  if (!p) return undefined;
  if (open.kind === "competitor_ahead") {
    if (key.extra === null || !p.competitors) return undefined;
    return p.competitors.current[key.extra] ?? null;
  }
  // Relevé non mesuré ou faible : la dernière position connue reste affichée.
  return isSolidReading(currentReading(p)) ? p.position : undefined;
}

/**
 * Une alerte ouverte dont la clé n'est pas recréée ce passage reste-t-elle vraie, et sinon pourquoi est-elle close ? `current` = paires
 * actuelles. Close si le mot-clé a disparu (plus suivi ou plus de relevé). Les récapitulatifs ne sont jamais gardés.
 *
 * Contrat d'hystérésis (`position_drop`, `leave_top10`, `position_drop_batch`) : une alerte ne s'auto-résout pas après
 * 1 seul relevé rétabli ; elle exige 2 relevés sûrs rétablis depuis la semaine de l'alerte (voir `declineHold`).
 */
export function holdOf(open: OpenAlertRef, current: readonly RankPair[], ctx: StillHoldsContext): Hold {
  const only = (holds: boolean): Hold => (holds ? HOLDS : { holds: false });
  if (open.kind === "digest" || open.kind === "page_error" || open.kind === "new_keywords" || open.kind === "traffic_drop" || open.kind === "new_blocking_issue") return only(false);
  if (open.kind === "position_drop_batch") {
    // Ouverte tant qu'au moins un de ses mots-clés n'est pas rétabli : elle est la seule alerte de ces mots-clés.
    const batch = parseBatchOpenKey(open.dedupKey);
    let cause: ResolvedCause = "unconfirmed";
    for (const item of batch ? (open.detail.items ?? []) : []) {
      const p = current.find(
        (x) => x.device === batch!.device && (item.keywordId ? x.keywordId === item.keywordId : x.query === (item.query ?? item.label)),
      );
      if (!p) {
        if (item.keywordId && ctx.pending?.has(pendingKey(item.keywordId, batch!.device))) return HOLDS;
        continue;
      }
      const before = typeof item.before === "number" ? item.before : undefined;
      const hold = declineHold(p, { week: batch!.weekStart, before, beforeWeek: open.detail.beforeWeek, declined: lostAtLeast(ctx.positionDropPlaces) });
      if (hold.holds) return HOLDS;
      if (hold.cause === "recovered") cause = "recovered";
    }
    return { holds: false, cause };
  }

  const key = parseOpenKey(open.dedupKey, open.kind);
  if (!key) return only(false);
  const p = current.find((x) => x.keywordId === key.keywordId && x.device === key.device);
  if (!p) {
    // Pas de relevé cette semaine pour un mot-clé encore suivi : donnée manquante, l'alerte reste ouverte (une règle
    // personnalisée supprimée ou éteinte, elle, ne garde rien).
    if (!ctx.pending?.has(pendingKey(key.keywordId, key.device))) return { holds: false, cause: "untracked" };
    if (open.kind !== "custom") return HOLDS;
    const rule = (ctx.rules ?? []).find((r) => r.id === key.extra);
    return only(!!rule && rule.enabled);
  }
  const before = typeof open.detail.before === "number" ? open.detail.before : open.detail.before === null ? null : undefined;

  const reading = currentReading(p);
  const position = provenPosition(reading);
  switch (open.kind) {
    case "position_drop":
      return declineHold(p, { week: openAlertWeek(open), before, beforeWeek: open.detail.beforeWeek, declined: lostAtLeast(ctx.positionDropPlaces) });
    case "leave_top10":
      return declineHold(p, { week: openAlertWeek(open), before: before ?? 1, beforeWeek: open.detail.beforeWeek, declined: leftTop10 });
    case "competitor_ahead": {
      if (key.extra === null) return only(false);
      // Résultats du relevé courant absents : on ne peut pas conclure, l'alerte reste ouverte tant que le mot-clé est prioritaire.
      if (!p.competitors || !isSolidReading(reading)) return only(!!ctx.priority && priorityPairs([p], ctx.priority).length > 0);
      return only(isAhead(p.competitors.current[key.extra], position));
    }
    case "custom": {
      const rule = (ctx.rules ?? []).find((r) => r.id === key.extra);
      if (!rule || !rule.enabled || !ruleMatches(rule, p)) return only(false);
      // Relevé non mesuré ou faible : rien ne dit que la situation a changé.
      if (!isSolidReading(reading)) return HOLDS;
      switch (rule.condition) {
        case "drop":
        case "gain":
          // Comparaison avec la position d'avant enregistrée dans l'alerte (null = non classé).
          return only(before !== undefined && conditionHolds(rule.condition, rule.threshold, before, p.position));
        case "enter_top":
          return only(inTop(p.position, rule.threshold));
        case "leave_top":
          return only(!inTop(p.position, rule.threshold));
      }
    }
  }
  return only(false);
}
