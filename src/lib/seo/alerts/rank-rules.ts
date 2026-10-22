/**
 * Règles PURES des alertes fondées sur les relevés de positions : aucune lecture de données, aucun accès à la base.
 * L'entrée est une liste de `RankPair` (un mot-clé suivi sur un appareil, semaine courante contre semaine précédente), construite
 * par `rank-data.ts`. La sortie est une liste de candidats (`AlertCandidate`) et, pour les alertes déjà ouvertes, le verdict
 * `stillHolds` qui sert à remplir `keepKeys`.
 *
 * Conventions : une position `null` = non classé = `NOT_RANKED_POSITION` (100) dans les comparaisons de places ;
 * « dans le top N » = classé ET position <= N (un mot-clé non classé n'est jamais dans un top).
 */
import { NOT_RANKED_POSITION } from "@/lib/seo/rank-types";
import {
  competitorAheadKey,
  customAlertKey,
  describeAlertRule,
  digestKey,
  leaveTop10Key,
  positionDropKey,
  type AlertDetail,
  type AlertRuleDevice,
  type AlertSeverity,
  type SeoAlertRuleDto,
} from "./types";
import type { AlertCandidate, OpenAlertRef } from "./eval-types";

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
  /** Position courante ; null = non classé. */
  position: number | null;
  previousPosition: number | null;
  /** Page classée (relevé courant). */
  url: string | null;
  /**
   * Rangs des concurrents suivis. Absent = non chargés. `previous` null = relevé précédent sans données exploitables
   * (aucun résultat enregistré) : on ne peut alors pas affirmer que le concurrent n'était pas devant.
   */
  competitors?: { current: CompetitorRanks; previous: CompetitorRanks | null };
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
// 1. Chute de position
// ─────────────────────────────────────────────────────────────

export function evaluatePositionDrop(pairs: readonly RankPair[], ctx: RankRuleContext): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  for (const p of [...pairs].sort(byQuery)) {
    if (!p.hasPrevious || !inTop(p.previousPosition, 10)) continue;
    const lost = at100(p.position) - at100(p.previousPosition);
    if (lost < ctx.positionDropPlaces) continue;
    const critical = p.position === null || lost >= 3 * ctx.positionDropPlaces;
    out.push({
      dedupKey: positionDropKey({ siteId: ctx.siteId, keywordId: p.keywordId, device: p.device, weekStart: p.weekStart }),
      kind: "position_drop",
      subject: p.query,
      title: `« ${p.query} » perd ${placesText(lost)} sur ${deviceText(p.device)} (${placeText(p.previousPosition)} vers ${placeText(p.position)})`,
      detail: baseDetail(p, { before: p.previousPosition, after: p.position, unit: "place" }),
      severity: critical ? "critical" : "warning",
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

export function evaluateLeaveTop10(pairs: readonly RankPair[], ctx: RankRuleContext): AlertCandidate[] {
  const out: AlertCandidate[] = [];
  for (const p of priorityPairs(pairs, ctx).sort(byQuery)) {
    if (!p.hasPrevious || !inTop(p.previousPosition, 10) || inTop(p.position, 10)) continue;
    out.push({
      dedupKey: leaveTop10Key({ siteId: ctx.siteId, keywordId: p.keywordId, device: p.device, weekStart: p.weekStart }),
      kind: "leave_top10",
      subject: p.query,
      title: `« ${p.query} » sort du top 10 sur ${deviceText(p.device)} (${placeText(p.previousPosition)} vers ${placeText(p.position)})`,
      detail: baseDetail(p, { before: p.previousPosition, after: p.position, unit: "place" }),
      severity: p.position === null ? "critical" : "warning",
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
        detail: baseDetail(p, { before: p.previousPosition, after: p.position, unit: "place", note: `Règle « ${rule.name} » : ${describeAlertRule(rule)}.` }),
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

/** Clé d'un couple (mot-clé, appareil) dans `StillHoldsContext.pending`. */
export const pendingKey = (keywordId: string, device: AlertRuleDevice): string => `${keywordId}|${device}`;

/**
 * Une alerte ouverte dont la clé n'est pas recréée ce passage reste-t-elle vraie ? `current` = paires actuelles.
 * Faux si le mot-clé a disparu (plus suivi ou plus de relevé). Les récapitulatifs ne sont jamais gardés.
 */
export function stillHolds(open: OpenAlertRef, current: readonly RankPair[], ctx: StillHoldsContext): boolean {
  if (open.kind === "digest" || open.kind === "page_error" || open.kind === "new_keywords" || open.kind === "traffic_drop" || open.kind === "new_blocking_issue") return false;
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
      return typeof before === "number" && at100(p.position) - before >= ctx.positionDropPlaces;
    case "leave_top10":
      return !inTop(p.position, 10);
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
