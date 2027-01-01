/**
 * Évaluateur des alertes fondées sur les relevés de positions : chute de position, sortie du top 10, concurrent passé devant,
 * cannibalisation possible,
 * alertes personnalisées et récapitulatif hebdomadaire. Lit les données (`rank-data.ts`), applique les règles pures
 * (`rank-rules.ts`), les rapproche des alertes déjà enregistrées (`alert-episodes.ts`) et respecte les interrupteurs du site. Ne fait
 * aucune écriture en base.
 */
import { weekStartOf } from "@/lib/seo/rank-types";
import { aloneDrops, isDeclineKind, planCannibalisation, planDeclines, type EpisodePlan } from "./alert-episodes";
import { cannibalisationHoldOf, evaluateCannibalisation } from "./cannibalisation-rules";
import { loadCannibalisationSeries } from "./cannibalisation-data";
import { loadRankData } from "./rank-data";
import {
  currentObservationFor,
  evaluateCompetitorAhead,
  evaluateCustomRules,
  evaluateDigest,
  evaluateLeaveTop10,
  evaluatePositionDrop,
  holdOf,
  type RankPair,
  type RankRuleContext,
} from "./rank-rules";
import { RANK_EVAL_KINDS, type AlertCandidate, type EvalInput, type EvaluationResult, type RecentAlertRef } from "./eval-types";
import { loadRecentAlerts } from "./store";
import type { AlertDetailValue, ResolvedCause, SeoAlertKind } from "./types";

export { RANK_EVAL_KINDS };

/**
 * Évalue les alertes de positions d'un site. Réglage général éteint, ou interrupteur éteint : aucun candidat et aucune clé
 * gardée pour ce type, donc l'enregistrement résout les alertes ouvertes correspondantes.
 */
export async function evaluateRankAlerts(input: EvalInput): Promise<EvaluationResult> {
  const { settings, site } = input;
  if (!settings.enabled) return { candidates: [], keepKeys: [] };

  const customRules = input.rules.filter((r) => r.enabled);
  const active = new Set<SeoAlertKind>();
  if (settings.positionDrop) {
    active.add("position_drop");
    active.add("position_drop_batch");
  }
  if (settings.leaveTop10) active.add("leave_top10");
  if (settings.competitorAhead) active.add("competitor_ahead");
  if (settings.cannibalisation) active.add("cannibalisation");
  if (settings.weeklyDigest) active.add("digest");
  if (customRules.length > 0) active.add("custom");
  if (active.size === 0) return { candidates: [], keepKeys: [] };

  const data = await loadRankData(site.id, { priorityTag: settings.priorityTag, withCompetitors: active.has("competitor_ahead"), now: input.now });
  const ctx: RankRuleContext = {
    siteId: site.id,
    priorityTag: settings.priorityTag.trim().toLowerCase(),
    positionDropPlaces: settings.positionDropPlaces,
    hasTaggedKeywords: data.hasTaggedKeywords,
  };

  const holdContext = {
    positionDropPlaces: settings.positionDropPlaces,
    rules: customRules,
    pending: data.pending,
    priority: { priorityTag: ctx.priorityTag, hasTaggedKeywords: data.hasTaggedKeywords },
  };
  const recent = await recentAlerts(input);
  const ofActive = (wanted: (kind: SeoAlertKind) => boolean): RecentAlertRef[] => recent.filter((a) => active.has(a.kind) && wanted(a.kind));

  // Baisses : une suite de relevés bas = une alerte, créée, aggravée, gardée ou close par rapport à celles qui existent.
  const declines: AlertCandidate[] = [];
  if (active.has("position_drop")) {
    const found = evaluatePositionDrop(data.pairs, ctx);
    const alone = found.some((c) => c.kind === "position_drop_batch") ? aloneDrops(evaluatePositionDrop(data.pairs, { ...ctx, grouped: false }), recent) : null;
    declines.push(...(alone?.size ? evaluatePositionDrop(data.pairs, { ...ctx, alone }) : found));
  }
  if (active.has("leave_top10")) declines.push(...evaluateLeaveTop10(data.pairs, ctx));
  const plans: EpisodePlan[] = [planDeclines(declines, ofActive(isDeclineKind), (open) => holdOf(open, data.pairs, holdContext), settings.positionDropPlaces)];

  if (active.has("cannibalisation")) {
    // Lecture à part, seulement quand l'interrupteur est actif : relevés et changements de page des mots-clés qui ont une page cible.
    const series = await loadCannibalisationSeries(site.id, input.now);
    const found = evaluateCannibalisation(series, { siteId: site.id, places: settings.cannibalisationPlaces });
    plans.push(planCannibalisation(found, ofActive((k) => k === "cannibalisation"), series, (open) => cannibalisationHoldOf(open, series, data.pending)));
  }

  const candidates: AlertCandidate[] = plans.flatMap((p) => p.candidates);
  if (active.has("competitor_ahead")) candidates.push(...evaluateCompetitorAhead(data.pairs, ctx));
  if (active.has("custom")) candidates.push(...evaluateCustomRules(data.pairs, customRules, ctx));
  if (active.has("digest")) {
    const digest = evaluateDigest(digestPairs(data.pairs, weekStartOf(input.now)), { siteId: site.id, weekStart: weekStartOf(input.now) });
    if (digest) candidates.push(digest);
  }

  // Une clé ne figure qu'une fois parmi les candidats.
  const seen = new Set<string>();
  const unique = candidates.filter((c) => (seen.has(c.dedupKey) ? false : (seen.add(c.dedupKey), true)));

  const keep = new Set<string>(plans.flatMap((p) => [...p.keep]).filter((k) => !seen.has(k)));
  const resolveCauses: Record<string, ResolvedCause> = Object.assign({}, ...plans.map((p) => p.close));
  const keepCurrent: Record<string, AlertDetailValue> = {};
  for (const open of input.openAlerts) {
    if (!active.has(open.kind) || open.kind === "digest" || seen.has(open.dedupKey)) continue;
    if (!isDeclineKind(open.kind) && open.kind !== "cannibalisation") {
      const verdict = holdOf(open, data.pairs, holdContext);
      if (verdict.holds) keep.add(open.dedupKey);
      else if (verdict.cause) resolveCauses[open.dedupKey] = verdict.cause;
    }
    if (!keep.has(open.dedupKey)) continue;
    const obs = currentObservationFor(open, data.pairs);
    if (obs !== undefined) keepCurrent[open.dedupKey] = obs;
  }
  return {
    candidates: unique,
    keepKeys: [...keep],
    ...(Object.keys(keepCurrent).length > 0 ? { keepCurrent } : {}),
    ...(Object.keys(resolveCauses).length > 0 ? { resolveCauses } : {}),
  };
}

/** Alertes récentes de la base, plus les alertes ouvertes reçues en entrée si elles n'y figurent pas. */
async function recentAlerts(input: EvalInput): Promise<RecentAlertRef[]> {
  const recent = await loadRecentAlerts(input.site.id, RANK_EVAL_KINDS, input.now);
  const known = new Set(recent.map((a) => a.dedupKey));
  for (const a of input.openAlerts) {
    if (!known.has(a.dedupKey)) recent.push({ ...a, severity: a.severity ?? "warning", status: "OPEN", autoResolved: false });
  }
  return recent;
}

/**
 * Paires du récapitulatif : celles d'UN appareil dont le relevé courant est de la semaine `weekStart`. Le mobile est préféré
 * (usage dominant) ; sinon l'ordinateur.
 */
export function digestPairs(pairs: readonly RankPair[], weekStart: string): RankPair[] {
  const week = pairs.filter((p) => p.weekStart === weekStart);
  const mobile = week.filter((p) => p.device === "mobile");
  return mobile.length > 0 ? mobile : week.filter((p) => p.device === "desktop");
}
