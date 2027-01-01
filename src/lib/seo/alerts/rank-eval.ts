/**
 * Évaluateur des alertes fondées sur les relevés de positions : chute de position, sortie du top 10, concurrent passé devant,
 * cannibalisation possible,
 * alertes personnalisées et récapitulatif hebdomadaire. Lit les données (`rank-data.ts`), applique les règles pures
 * (`rank-rules.ts`) et respecte les interrupteurs du site. Ne fait aucune écriture en base.
 */
import { weekStartOf } from "@/lib/seo/rank-types";
import { cannibalisationStillHolds, evaluateCannibalisation, type SerieCannibalisation } from "./cannibalisation-rules";
import { loadCannibalisationSeries } from "./cannibalisation-data";
import { loadRankData } from "./rank-data";
import {
  currentObservationFor,
  evaluateCompetitorAhead,
  evaluateCustomRules,
  evaluateDigest,
  evaluateLeaveTop10,
  evaluatePositionDrop,
  stillHolds,
  type RankPair,
  type RankRuleContext,
} from "./rank-rules";
import { RANK_EVAL_KINDS, type AlertCandidate, type EvalInput, type EvaluationResult } from "./eval-types";
import type { AlertDetailValue, SeoAlertKind } from "./types";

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

  const data = await loadRankData(site.id, { priorityTag: settings.priorityTag, withCompetitors: active.has("competitor_ahead") });
  const ctx: RankRuleContext = {
    siteId: site.id,
    priorityTag: settings.priorityTag.trim().toLowerCase(),
    positionDropPlaces: settings.positionDropPlaces,
    hasTaggedKeywords: data.hasTaggedKeywords,
  };

  const candidates: AlertCandidate[] = [];
  let cannibalisationSeries: SerieCannibalisation[] = [];
  if (active.has("position_drop")) candidates.push(...evaluatePositionDrop(data.pairs, ctx));
  if (active.has("leave_top10")) candidates.push(...evaluateLeaveTop10(data.pairs, ctx));
  if (active.has("competitor_ahead")) candidates.push(...evaluateCompetitorAhead(data.pairs, ctx));
  if (active.has("cannibalisation")) {
    // Lecture à part, seulement quand l'interrupteur est actif : relevés et changements de page des mots-clés qui ont une page cible.
    cannibalisationSeries = await loadCannibalisationSeries(site.id);
    candidates.push(...evaluateCannibalisation(cannibalisationSeries, { siteId: site.id, places: settings.cannibalisationPlaces }));
  }
  if (active.has("custom")) candidates.push(...evaluateCustomRules(data.pairs, customRules, ctx));
  if (active.has("digest")) {
    const digest = evaluateDigest(digestPairs(data.pairs, weekStartOf(input.now)), { siteId: site.id, weekStart: weekStartOf(input.now) });
    if (digest) candidates.push(digest);
  }

  // Une clé ne figure qu'une fois parmi les candidats.
  const seen = new Set<string>();
  const unique = candidates.filter((c) => (seen.has(c.dedupKey) ? false : (seen.add(c.dedupKey), true)));

  const keep = new Set<string>();
  const keepCurrent: Record<string, AlertDetailValue> = {};
  for (const open of input.openAlerts) {
    if (!active.has(open.kind) || open.kind === "digest" || seen.has(open.dedupKey)) continue;
    if (open.kind === "cannibalisation") {
      if (cannibalisationStillHolds(open, cannibalisationSeries, data.pending)) keep.add(open.dedupKey);
      continue;
    }
    if (
      stillHolds(open, data.pairs, {
        positionDropPlaces: settings.positionDropPlaces,
        rules: customRules,
        pending: data.pending,
        priority: { priorityTag: ctx.priorityTag, hasTaggedKeywords: data.hasTaggedKeywords },
      })
    ) {
      keep.add(open.dedupKey);
      const obs = currentObservationFor(open, data.pairs);
      if (obs !== undefined) keepCurrent[open.dedupKey] = obs;
    }
  }
  return {
    candidates: unique,
    keepKeys: [...keep],
    ...(Object.keys(keepCurrent).length > 0 ? { keepCurrent } : {}),
  };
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
