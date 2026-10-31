import { prisma } from "@/lib/db";
import { monthlyAiSpendUsd } from "@/lib/seo/autopilote/authentification";
import { listEffectivePolicies, loadEffectivePolicy, loadGlobalPolicy, loadSiteOverride } from "@/lib/seo/autopilote/politique";
import type { GlobalPolicyResponse, SitePolicyResponse, SiteSummaryDto } from "@/components/seo/autopilote/reglages/types";
import { computeGeneralState, computeMergeState, readEnvFlags } from "./etat";
import { toGlobalDto, toOverrideDto } from "./serialisation";

/** Construction des réponses des routes de réglage. */

/** Dépense du mois ; null si elle n'est pas mesurable (calcul indisponible ou résultat non numérique). */
async function spentThisMonth(): Promise<number | null> {
  try {
    const v = await monthlyAiSpendUsd(null, new Date());
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export async function buildGlobalResponse(): Promise<GlobalPolicyResponse> {
  const [policy, effective, sites, spentThisMonthUsd] = await Promise.all([
    loadGlobalPolicy(),
    listEffectivePolicies(),
    prisma.site.findMany({ where: { archivedAt: null }, select: { id: true, name: true, domain: true } }),
    spentThisMonth(),
  ]);
  const byId = new Map(sites.map((s) => [s.id, s]));
  const env = readEnvFlags();
  const summaries: SiteSummaryDto[] = [];
  for (const e of effective) {
    const s = byId.get(e.siteId);
    if (!s) continue;
    summaries.push({
      siteId: e.siteId,
      name: s.name,
      domain: s.domain,
      repoLinked: e.repoLinked,
      active: e.active,
      inactiveReason: e.inactiveReason,
      mergeActive: e.mergeActive,
      mergeInactiveReason: e.mergeInactiveReason,
      paused: e.paused,
    });
  }
  return {
    policy: toGlobalDto(policy),
    env,
    state: computeGeneralState(policy, env),
    mergeState: computeMergeState(policy, env),
    spentThisMonthUsd,
    sites: summaries,
  };
}

/** Réponse du site ; lève PolitiqueInvalide (« Site introuvable. ») si le site n'existe pas. */
export async function buildSiteResponse(siteId: string): Promise<SitePolicyResponse> {
  const effective = await loadEffectivePolicy(siteId);
  const [override, global] = await Promise.all([loadSiteOverride(siteId), loadGlobalPolicy()]);
  const env = readEnvFlags();
  return {
    siteId,
    override: override ? toOverrideDto(override) : null,
    effective,
    global: toGlobalDto(global),
    env,
    state: computeGeneralState(global, env),
    mergeState: computeMergeState(global, env),
  };
}
