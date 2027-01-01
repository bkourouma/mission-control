/**
 * Règles PURES des alertes fondées sur les relevés de positions : aucune lecture de données, aucun accès à la base.
 * L'entrée est une liste de `RankPair` (un mot-clé suivi sur un appareil, semaine courante contre semaine précédente), construite
 * par `rank-data.ts`. La sortie est une liste de candidats (`AlertCandidate`) et, pour les alertes déjà ouvertes, le verdict
 * `stillHolds` qui sert à remplir `keepKeys`.
 *
 * Conventions : une position `null` = non classé = `NOT_RANKED_POSITION` (100) dans les comparaisons de places ;
 * « dans le top N » = classé ET position <= N (un mot-clé non classé n'est jamais dans un top).
 *
 * Baisse confirmée : un relevé hebdomadaire seul est volatil (la page de résultats de Google change d'une session à l'autre).
 * Une chute de position, une sortie du top 10 ou un dépassement dû au recul du site ne donnent une alerte que si la baisse est
 * vue sur un second relevé : l'autre appareil la même semaine, ou le même appareil deux relevés de suite (`assessDecline`).
 */
import { NOT_RANKED_POSITION, type RankCheckStatus, type RankConfirmStatus } from "@/lib/seo/rank-types";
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
  type SeoAlertRuleDto,
} from "./types";
import type { AlertCandidate, OpenAlertRef } from "./eval-types";

/** Positions des concurrents suivis sur un relevé : clé = domaine normalisé, valeur = rang (null = absent du top 100). */
export type CompetitorRanks = Record<string, number | null>;

/** Un relevé réduit à ce qui sert au recoupement d'une baisse et à l'hystérésis d'auto-résolution. */
export interface RankReading {
  /** Lundi de la semaine du relevé. */
  weekStart: string;
  /** null = non classé. */
  position: number | null;
  /** Statut de collecte du relevé (« OK » | « SUSPECT »). Absent = « OK ». */
  status?: RankCheckStatus;
}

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
  /** Position courante ; null = non classé. */
  position: number | null;
  previousPosition: number | null;
  /** Page classée (relevé courant). */
  url: string | null;
  /** Statut de collecte du relevé courant (« OK » | « SUSPECT »). Absent = « OK ». */
  status?: RankCheckStatus;
  /** État de confirmation automatique (`:cf`) du relevé courant. Absent = « NONE ». */
  confirmStatus?: RankConfirmStatus;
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

export const at100 = (position: number | null): number => (position === null ? NOT_RANKED_POSITION : position);
export const inTop = (position: number | null, n: number): boolean => position !== null && position <= n;

const deviceText = (d: AlertRuleDevice): string => (d === "mobile" ? "mobile" : "ordinateur");
const placeText = (p: number | null): string => (p === null ? "hors du top 100" : `position ${p}`);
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

/** Le passage de `before` à `after` est-il une baisse, au sens de la règle évaluée ? */
export type DeclineTest = (before: number | null, after: number | null) => boolean;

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
      proof: "both_devices" | "two_readings";
      /** Position de référence (avant la baisse) et semaine de son relevé. */
      before: number | null;
      beforeWeek: string;
    };

function readingsOf(p: RankPair): RankReading[] {
  if (p.history && p.history.length > 0) return p.history;
  const out: RankReading[] = [{ weekStart: p.weekStart, position: p.position, status: p.status }];
  if (p.hasPrevious && p.previousWeek) out.push({ weekStart: p.previousWeek, position: p.previousPosition });
  return out;
}

/**
 * Seuil de plausibilité sur un seul relevé : une chute de plus de 50 places ou une disparition complète (`null`)
 * confirmée uniquement par `both_devices` (et non par `two_readings` sur le même appareil) ne passe jamais `critical`.
 */
export const IMPLAUSIBLE_DROP_PLACES = 50;

/** Seuils de déclenchement d'une alerte synthétique `position_drop_batch` (salve de chutes brutales simultanées). */
export const BATCH_DROP_MIN_KEYWORDS = 5;
export const BATCH_DROP_MIN_RATIO = 0.3;
export const BATCH_DROP_RATIO_FLOOR = 3;

/** Nombre de relevés `OK` consécutifs rétablis exigés avant l'auto-résolution (`position_drop`, `leave_top10`, `position_drop_batch`). */
export const HYSTERESIS_RECOVERY_READINGS = 2;

/** Écart maximal (jours) entre deux semaines comparées dans `assessDecline` (aligné sur `rank-data.ts`). */
export const MAX_WEEK_GAP_DAYS = 14;

const IMPLAUSIBLE_SINGLE_READING_NOTE = "Chute brutale sur un seul relevé — en attente de confirmation au prochain relevé.";

const weekGapDays = (a: string, b: string): number => Math.abs(Date.parse(`${a}T00:00:00.000Z`) - Date.parse(`${b}T00:00:00.000Z`)) / 86_400_000;
const isOkReading = (r: RankReading | undefined): r is RankReading => r !== undefined && (r.status ?? "OK") === "OK";

/**
 * Une baisse depuis le top 10 est-elle établie ? Deux preuves sont acceptées, et dans les deux cas le niveau d'avant doit
 * lui-même être corroboré par le relevé précédent du même appareil (`older` / `oldest`) : un pic isolé d'une semaine
 * (même présent simultanément sur les deux appareils) ne valide jamais une position de départ.
 *  1. `both_devices` : l'autre appareil a lui-même baissé par rapport à sa propre position précédente sur une base comparable ;
 *  2. `two_readings` : la baisse date du relevé précédent, n'avait pas été recoupée par l'autre appareil, et tient toujours.
 */
export function assessDecline(p: RankPair, declined: DeclineTest): DeclineVerdict {
  const [current, previous, older, oldest] = readingsOf(p);
  if (!p.hasPrevious || !current || !previous) return { status: "none" };
  if (weekGapDays(previous.weekStart, current.weekStart) > MAX_WEEK_GAP_DAYS) return { status: "none" };
  const other = (week: string): RankReading | undefined => p.otherDevice?.find((r) => r.weekStart === week);
  // Corroboration temporelle sur le même appareil : interdit de valider un pic isolé d'1 semaine via le seul twin de la même semaine.
  const seenTwice = (base: RankReading, earlier: RankReading | undefined, target: RankReading): boolean =>
    earlier !== undefined && (!declined(base.position, earlier.position) || (inTop(earlier.position, 10) && declined(earlier.position, target.position)));
  // L'autre appareil doit lui-même avoir baissé entre les deux mêmes semaines, depuis une base comparable.
  const otherDeclined = (base: RankReading, target: RankReading): boolean => {
    const twin = other(target.weekStart);
    const twinPrev = other(base.weekStart);
    if (!twin || !twinPrev || twinPrev.position === null) return false;
    const comparableBase = inTop(twinPrev.position, 10) || !declined(base.position, twinPrev.position);
    return comparableBase && declined(twinPrev.position, twin.position);
  };

  const fresh = inTop(previous.position, 10) && declined(previous.position, current.position);
  if (fresh) {
    if (otherDeclined(previous, current) && seenTwice(previous, older, current)) {
      return { status: "confirmed", proof: "both_devices", before: previous.position, beforeWeek: previous.weekStart };
    }
  }
  if (
    older &&
    weekGapDays(older.weekStart, previous.weekStart) <= MAX_WEEK_GAP_DAYS &&
    inTop(older.position, 10) &&
    declined(older.position, previous.position) &&
    declined(older.position, current.position) &&
    seenTwice(older, oldest, current)
  ) {
    // Si l'autre appareil recoupait déjà la baisse au relevé précédent, l'alerte est partie ce jour-là : pas de doublon.
    if (!otherDeclined(older, previous)) {
      return { status: "confirmed", proof: "two_readings", before: older.position, beforeWeek: older.weekStart };
    }
  }
  return fresh ? { status: "unconfirmed" } : { status: "none" };
}

const otherDeviceText = (d: AlertRuleDevice): string => deviceText(d === "mobile" ? "desktop" : "mobile");

function isImplausibleSingleReading(lost: number, position: number | null, proof: "both_devices" | "two_readings"): boolean {
  return proof !== "two_readings" && (lost > IMPLAUSIBLE_DROP_PLACES || position === null);
}

/** Vrai si les deux derniers relevés de la série sont tous deux valides (`status === "OK"`). */
function isTwoConsecutiveOk(p: RankPair): boolean {
  if ((p.status ?? "OK") !== "OK") return false;
  const [r0, r1] = readingsOf(p);
  return isOkReading(r0) && isOkReading(r1);
}

/** Phrase de preuve portée par le détail de l'alerte. */
function proofNote(p: RankPair, v: Extract<DeclineVerdict, { status: "confirmed" }>, implausible = false): string {
  const base =
    v.proof === "both_devices"
      ? `Baisse confirmée : le relevé ${otherDeviceText(p.device)} de la même semaine la montre aussi.`
      : `Baisse confirmée par deux relevés de suite sur ${deviceText(p.device)} (position de départ relevée la semaine du ${v.beforeWeek}).`;
  return implausible ? `${base} ${IMPLAUSIBLE_SINGLE_READING_NOTE}` : base;
}

// ─────────────────────────────────────────────────────────────
// 1. Chute de position (individuelle ou groupée par salve)
// ─────────────────────────────────────────────────────────────

interface ConfirmedDrop {
  pair: RankPair;
  verdict: Extract<DeclineVerdict, { status: "confirmed" }>;
  lost: number;
  brutal: boolean;
}

export function evaluatePositionDrop(pairs: readonly RankPair[], ctx: RankRuleContext): AlertCandidate[] {
  const sorted = [...pairs].sort(byQuery);
  const confirmed: ConfirmedDrop[] = [];
  const top10ByBucket = new Map<string, Set<string>>();
  const bucketKeyOf = (p: Pick<RankPair, "device" | "weekStart">): string => `${p.device}|${p.weekStart}`;

  for (const p of sorted) {
    const bk = bucketKeyOf(p);
    if (p.hasPrevious && inTop(p.previousPosition, 10)) {
      const set = top10ByBucket.get(bk) ?? new Set<string>();
      set.add(p.keywordId);
      top10ByBucket.set(bk, set);
    }
    const verdict = assessDecline(p, lostAtLeast(ctx.positionDropPlaces));
    if (verdict.status !== "confirmed") continue;
    const lost = at100(p.position) - at100(verdict.before);
    const brutal = lost > IMPLAUSIBLE_DROP_PLACES || p.position === null;
    confirmed.push({ pair: p, verdict, lost, brutal });
    // Un candidat confirmé par `two_readings` était dans le top 10 à S-2 : il compte dans la base top 10 du lot.
    const set = top10ByBucket.get(bk) ?? new Set<string>();
    set.add(p.keywordId);
    top10ByBucket.set(bk, set);
  }

  // Regroupement par (device, weekStart) des chutes brutales (> 50 places ou null).
  const brutalByBucket = new Map<string, ConfirmedDrop[]>();
  for (const d of confirmed) {
    if (!d.brutal) continue;
    const bk = bucketKeyOf(d.pair);
    const list = brutalByBucket.get(bk) ?? [];
    list.push(d);
    brutalByBucket.set(bk, list);
  }

  const out: AlertCandidate[] = [];
  const batchedPairs = new Set<RankPair>();

  for (const [bk, brutalList] of [...brutalByBucket.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const n = brutalList.length;
    const top10Count = top10ByBucket.get(bk)?.size ?? 0;
    const isBatch =
      n >= BATCH_DROP_MIN_KEYWORDS || (n >= BATCH_DROP_RATIO_FLOOR && top10Count > 0 && n / top10Count >= BATCH_DROP_MIN_RATIO);
    if (!isBatch) continue;

    for (const d of brutalList) batchedPairs.add(d.pair);
    const { device, weekStart } = brutalList[0]!.pair;
    // Critique uniquement si la majorité du lot est confirmée sur 2 relevés OK consécutifs (`two_readings`).
    const confirmedTwoOk = brutalList.filter((d) => d.verdict.proof === "two_readings" && isTwoConsecutiveOk(d.pair)).length;
    const critical = confirmedTwoOk * 2 > n;
    const items = brutalList.slice(0, 50).map(({ pair: p, verdict: v }) => ({
      label: p.query.slice(0, 300),
      keywordId: p.keywordId,
      query: p.query.slice(0, 300),
      before: v.before,
      after: p.position,
    }));
    const beforeWeeks = new Set(brutalList.map((d) => d.verdict.beforeWeek));
    const commonBeforeWeek = beforeWeeks.size === 1 ? [...beforeWeeks][0] : undefined;
    const baseNote = `Chute groupée de ${n} mots-clés sur le même relevé — anomalie probable de collecte, d'indexation ou de pénalité globale.`;
    const note = n > items.length ? `${baseNote} (${items.length} premiers affichés.)` : baseNote;

    out.push({
      dedupKey: positionDropBatchKey({ siteId: ctx.siteId, device, weekStart }),
      kind: "position_drop_batch",
      subject: `${n} mots-clés (${deviceText(device)})`,
      title: `Chute groupée de ${n} mots-clés sur ${deviceText(device)} (semaine du ${weekStart})`,
      detail: {
        ...(commonBeforeWeek ? { beforeWeek: commonBeforeWeek } : {}),
        weekStart,
        unit: "place",
        device,
        items,
        note,
      },
      severity: critical ? "critical" : "warning",
      ...(!critical ? { unconfirmed: true } : {}),
    });
  }

  for (const { pair: p, verdict, lost } of confirmed) {
    if (batchedPairs.has(p)) continue;
    const implausible = isImplausibleSingleReading(lost, p.position, verdict.proof);
    const suspect = (p.status ?? "OK") === "SUSPECT";
    const critical = !implausible && !suspect && (p.position === null || lost >= 3 * ctx.positionDropPlaces);
    const unconfirmed = implausible || suspect;
    out.push({
      dedupKey: positionDropKey({ siteId: ctx.siteId, keywordId: p.keywordId, device: p.device, weekStart: p.weekStart }),
      kind: "position_drop",
      subject: p.query,
      title: `« ${p.query} » perd ${placesText(lost)} sur ${deviceText(p.device)} (${placeText(verdict.before)} vers ${placeText(p.position)})`,
      detail: baseDetail(p, {
        before: verdict.before,
        after: p.position,
        beforeWeek: verdict.beforeWeek,
        weekStart: p.weekStart,
        unit: "place",
        note: proofNote(p, verdict, implausible),
      }),
      severity: critical ? "critical" : "warning",
      ...(unconfirmed ? { unconfirmed: true } : {}),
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
 * Mots-clés visés par « sortie du top 10 » : les prioritaires ; sans aucun mot-clé étiqueté, ceux qui étaient dans le top 10 à l'un
 * des deux relevés précédents (une sortie confirmée au second relevé part d'une position vieille de deux relevés).
 */
function leaveTop10Pairs(pairs: readonly RankPair[], ctx: RankRuleContext): RankPair[] {
  const tag = ctx.priorityTag.trim().toLowerCase();
  const tagged = ctx.hasTaggedKeywords ?? pairs.some((p) => p.tags.includes(tag));
  if (tagged) return pairs.filter((p) => p.tags.includes(tag));
  return pairs.filter((p) => p.hasPrevious && (inTop(p.previousPosition, 10) || inTop(p.history?.[2]?.position ?? null, 10)));
}

export function evaluateLeaveTop10(pairs: readonly RankPair[], ctx: RankRuleContext): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  for (const p of leaveTop10Pairs(pairs, ctx).sort(byQuery)) {
    const verdict = assessDecline(p, leftTop10);
    if (verdict.status !== "confirmed") continue;
    const lost = at100(p.position) - at100(verdict.before);
    const implausible = isImplausibleSingleReading(lost, p.position, verdict.proof);
    const suspect = (p.status ?? "OK") === "SUSPECT";
    const unconfirmed = implausible || suspect;
    out.push({
      dedupKey: leaveTop10Key({ siteId: ctx.siteId, keywordId: p.keywordId, device: p.device, weekStart: p.weekStart }),
      kind: "leave_top10",
      subject: p.query,
      title: `« ${p.query} » sort du top 10 sur ${deviceText(p.device)} (${placeText(verdict.before)} vers ${placeText(p.position)})`,
      detail: baseDetail(p, {
        before: verdict.before,
        after: p.position,
        beforeWeek: verdict.beforeWeek,
        weekStart: p.weekStart,
        unit: "place",
        note: proofNote(p, verdict, implausible),
      }),
      severity: p.position === null && !implausible && !suspect ? "critical" : "warning",
      ...(unconfirmed ? { unconfirmed: true } : {}),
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
    // Le site recule cette semaine sans second relevé pour le confirmer : le dépassement n'est pas établi.
    if (assessDecline(p, lostAtLeast(ctx.positionDropPlaces)).status === "unconfirmed" || assessDecline(p, leftTop10).status === "unconfirmed") continue;
    for (const domain of Object.keys(p.competitors.current).sort()) {
      const now = p.competitors.current[domain];
      if (!isAhead(now, p.position)) continue;
      if (isAhead(p.competitors.previous[domain], p.previousPosition)) continue;
      out.push({
        dedupKey: competitorAheadKey({ siteId: ctx.siteId, keywordId: p.keywordId, device: p.device, domain, weekStart: p.weekStart }),
        kind: "competitor_ahead",
        subject: p.query,
        title: `${domain} passe devant votre site sur « ${p.query} » (${deviceText(p.device)}) : position ${now} contre ${placeText(p.position)}`,
        detail: baseDetail(p, {
          before: p.competitors.previous[domain] ?? null,
          after: now ?? null,
          ...(p.previousWeek ? { beforeWeek: p.previousWeek } : {}),
          weekStart: p.weekStart,
          unit: "place",
          note: `Votre site : ${placeText(p.position)}. Le concurrent ${domain} est classé ${now}.`,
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

export function evaluateCustomRules(pairs: readonly RankPair[], rules: readonly SeoAlertRuleDto[], ctx: Pick<RankRuleContext, "siteId">): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  for (const rule of rules) {
    if (!rule.enabled || rule.siteId !== ctx.siteId) continue;
    // Une règle sur un mot-clé inconnu du site ou plus suivi ne trouve aucune paire : elle est ignorée.
    for (const p of [...pairs].sort(byQuery)) {
      if (!p.hasPrevious || !ruleMatches(rule, p)) continue;
      if (!conditionHolds(rule.condition, rule.threshold, p.previousPosition, p.position)) continue;
      const good = rule.condition === "gain" || rule.condition === "enter_top";
      out.push({
        dedupKey: customAlertKey({ siteId: ctx.siteId, ruleId: rule.id, keywordId: p.keywordId, device: p.device, weekStart: p.weekStart }),
        kind: "custom",
        subject: p.query,
        title: `${rule.name} : « ${p.query} » sur ${deviceText(p.device)} (${describeAlertRule(rule)}) : ${placeText(p.previousPosition)} vers ${placeText(p.position)}`,
        detail: baseDetail(p, {
          before: p.previousPosition,
          after: p.position,
          ...(p.previousWeek ? { beforeWeek: p.previousWeek } : {}),
          weekStart: p.weekStart,
          unit: "place",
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
  gains: number;
  losses: number;
}

interface Mover {
  p: RankPair;
  delta: number;
}

function movers(pairs: readonly RankPair[]): Mover[] {
  return pairs.filter((p) => p.hasPrevious).map((p) => ({ p, delta: at100(p.previousPosition) - at100(p.position) }));
}

export function digestStats(pairs: readonly RankPair[]): DigestStats {
  const s: DigestStats = { total: pairs.length, top3: 0, top10: 0, top100: 0, notRanked: 0, gains: 0, losses: 0 };
  for (const p of pairs) {
    if (p.position === null) s.notRanked++;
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
    subject: `Semaine du ${ctx.weekStart}`,
    title: `Récapitulatif de la semaine du ${ctx.weekStart} : ${stats.top3 + stats.top10} mot${stats.top3 + stats.top10 > 1 ? "s-clés" : "-clé"} dans le top 10, ${stats.gains} gain${stats.gains > 1 ? "s" : ""}, ${stats.losses} perte${stats.losses > 1 ? "s" : ""}`,
    detail: {
      device,
      weekStart: ctx.weekStart,
      unit: "place",
      items: [...gains.map((m) => item("Gain", m)), ...losses.map((m) => item("Perte", m))],
      note: `Sur ${stats.total} mots-clés (${deviceText(device)}) : top 3 : ${stats.top3} ; 4 à 10 : ${stats.top10} ; 11 à 100 : ${stats.top100} ; non classés : ${stats.notRanked}. Gains : ${stats.gains} ; pertes : ${stats.losses}.`,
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

/** Lit la clé de dédoublonnage (aucun « : » dans les morceaux). Null si elle n'a pas la forme attendue. */
export function parseOpenKey(key: string, kind: OpenAlertRef["kind"]): ParsedKey | null {
  const parts = key.split(":");
  if (parts[0] !== "seo" || parts[1] !== kind) return null;
  const device = (d: string): AlertRuleDevice | null => (d === "desktop" || d === "mobile" ? d : null);
  if ((kind === "position_drop" || kind === "leave_top10" || kind === "cannibalisation") && parts.length === 6) {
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

/** Semaine d'ouverture de l'alerte (AAAA-MM-JJ), lue dans `detail.weekStart` ou en fin de `dedupKey`. */
function openAlertWeek(open: Pick<OpenAlertRef, "dedupKey" | "detail">): string | null {
  if (open.detail.weekStart) return open.detail.weekStart;
  const last = open.dedupKey.split(":").at(-1);
  return last && /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : null;
}

/**
 * Hystérésis d'auto-résolution : vrai uniquement si les `HYSTERESIS_RECOVERY_READINGS` (2) derniers relevés de la série
 * depuis `alertWeek` (incluse) sont tous valides (`status === "OK"`) et rétablis (`!isBroken`). Empêche une résolution
 * prématurée sur un seul relevé volatil ou sur un relevé antérieur à l'alerte (ex. semaine d'origine réécrite en place).
 */
function recoveredWithHysteresis(p: RankPair, alertWeek: string | null, isBroken: (pos: number | null) => boolean): boolean {
  const readings = readingsOf(p);
  const sinceAlert = alertWeek ? readings.filter((r) => r.weekStart >= alertWeek) : readings;
  if (sinceAlert.length < HYSTERESIS_RECOVERY_READINGS) return false;
  for (let i = 0; i < HYSTERESIS_RECOVERY_READINGS; i++) {
    const r = sinceAlert[i];
    if (!isOkReading(r) || isBroken(r.position)) return false;
  }
  return true;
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
  return p.position;
}

/**
 * Une alerte ouverte dont la clé n'est pas recréée ce passage reste-t-elle vraie ? `current` = paires actuelles.
 * Faux si le mot-clé a disparu (plus suivi ou plus de relevé). Les récapitulatifs ne sont jamais gardés.
 *
 * Contrat d'hystérésis (`position_drop`, `leave_top10`, `position_drop_batch`) : une alerte ne s'auto-résout pas après
 * 1 seul relevé rétabli ; elle exige 2 relevés valides (`status === "OK"`) consécutifs rétablis depuis la semaine de l'alerte.
 */
export function stillHolds(open: OpenAlertRef, current: readonly RankPair[], ctx: StillHoldsContext): boolean {
  if (open.kind === "digest" || open.kind === "page_error" || open.kind === "new_keywords" || open.kind === "traffic_drop" || open.kind === "new_blocking_issue") return false;
  if (open.kind === "position_drop_batch") {
    const batch = parseBatchOpenKey(open.dedupKey);
    const items = open.detail.items ?? [];
    if (!batch || items.length === 0) return false;
    let stillAffected = 0;
    for (const item of items) {
      const p = current.find(
        (x) => x.device === batch.device && (item.keywordId ? x.keywordId === item.keywordId : x.query === (item.query ?? item.label)),
      );
      if (!p) {
        if (item.keywordId && ctx.pending?.has(pendingKey(item.keywordId, batch.device))) stillAffected++;
        continue;
      }
      const before = typeof item.before === "number" ? item.before : null;
      if (before === null) continue;
      if (!recoveredWithHysteresis(p, batch.weekStart, (pos) => at100(pos) - before >= ctx.positionDropPlaces)) {
        stillAffected++;
      }
    }
    return stillAffected >= BATCH_DROP_RATIO_FLOOR;
  }

  const key = parseOpenKey(open.dedupKey, open.kind);
  if (!key) return false;
  const p = current.find((x) => x.keywordId === key.keywordId && x.device === key.device);
  if (!p) {
    // Pas de relevé cette semaine pour un mot-clé encore suivi : donnée manquante, l'alerte reste ouverte (une règle
    // personnalisée supprimée ou éteinte, elle, ne garde rien).
    if (!ctx.pending?.has(pendingKey(key.keywordId, key.device))) return false;
    if (open.kind !== "custom") return true;
    const rule = (ctx.rules ?? []).find((r) => r.id === key.extra);
    return !!rule && rule.enabled;
  }
  const before = typeof open.detail.before === "number" ? open.detail.before : open.detail.before === null ? null : undefined;

  switch (open.kind) {
    case "position_drop":
      if (typeof before !== "number") return false;
      return !recoveredWithHysteresis(p, openAlertWeek(open), (pos) => at100(pos) - before >= ctx.positionDropPlaces);
    case "leave_top10":
      return !recoveredWithHysteresis(p, openAlertWeek(open), (pos) => !inTop(pos, 10));
    case "competitor_ahead": {
      if (key.extra === null) return false;
      // Résultats du relevé courant absents : on ne peut pas conclure, l'alerte reste ouverte tant que le mot-clé est prioritaire.
      if (!p.competitors) return !!ctx.priority && priorityPairs([p], ctx.priority).length > 0;
      return isAhead(p.competitors.current[key.extra], p.position);
    }
    case "custom": {
      const rule = (ctx.rules ?? []).find((r) => r.id === key.extra);
      if (!rule || !rule.enabled || !ruleMatches(rule, p)) return false;
      switch (rule.condition) {
        case "drop":
        case "gain":
          // Comparaison avec la position d'avant enregistrée dans l'alerte (null = non classé).
          return before !== undefined && conditionHolds(rule.condition, rule.threshold, before, p.position);
        case "enter_top":
          return inTop(p.position, rule.threshold);
        case "leave_top":
          return !inTop(p.position, rule.threshold);
      }
    }
  }
  return false;
}
