import { prisma } from "@/lib/db";
import { countApprovalsToday } from "@/lib/seo/autopilote/etat-reco";
import { evaluateClaimAuth, loadAuthContext, monthlyAiSpendUsd } from "@/lib/seo/autopilote/authentification";
import { listEffectivePolicies } from "@/lib/seo/autopilote/politique";
import { computeAttente, type AttenteDto, type AttenteInput, type AttenteSiteInput } from "@/lib/seo/superviseur/attente";
import { OCCUPYING_STATUSES } from "@/lib/seo/superviseur/executeurs/plafonds";

const DAY_MS = 24 * 3600 * 1000;

/** Une lecture secondaire qui échoue dégrade la donnée concernée (valeur de repli), jamais la réponse entière. */
async function soft<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read();
  } catch {
    return fallback;
  }
}

/** `detail` d'un événement : JSON `{ code }` ; lecture sûre. */
function codeOf(detail: string | null): string | null {
  if (!detail) return null;
  try {
    const parsed: unknown = JSON.parse(detail);
    if (parsed && typeof parsed === "object" && "code" in parsed && typeof parsed.code === "string") return parsed.code;
  } catch {
    // detail non JSON : pas de code
  }
  return null;
}

/**
 * Lit en base ce qu'il faut pour dire pourquoi les recommandations APPROUVÉES n'avancent pas, puis appelle `computeAttente`.
 * Exclut les tâches « à faire à la main » (EXTERNAL_MANUAL) et distingue approbation de l'autopilote (reprise automatique) et approbation à la main (jamais reprise).
 * Nombre de requêtes borné (aucune boucle par recommandation). Seule la liste des approuvées est indispensable.
 */
export async function chargerAttente(now: Date = new Date()): Promise<AttenteDto> {
  const approved = await prisma.seoRecommendation.findMany({
    where: { status: "APPROVED", kind: { not: "EXTERNAL_MANUAL" }, actionRuns: { none: { status: "RUNNING" } } },
    select: { id: true, siteId: true, kind: true, decidedAt: true, updatedAt: true, autopilotState: { select: { approvedBy: true } } },
    take: 1000,
  });
  const siteIds = [...new Set(approved.map((r) => r.siteId))];
  const since = new Date(now.getTime() - DAY_MS);

  const [policies, sitesDb, openPrGroups, auth, skipRows, mergeBlockedLast24h, queued, running, oldestQueued, prOpen, readyToMerge] = await Promise.all([
    soft(() => listEffectivePolicies(), null),
    soft(() => prisma.site.findMany({ select: { id: true, name: true } }), []),
    soft(
      () =>
        prisma.seoRecommendation.groupBy({ by: ["siteId"], where: { kind: "CODE", status: { in: OCCUPYING_STATUSES } }, _count: { _all: true } }),
      null,
    ),
    soft(async () => {
      const ctx = await loadAuthContext(now);
      const verdict = evaluateClaimAuth(ctx, { automatic: true });
      const mapped: NonNullable<AttenteInput["auth"]>["verdict"] = verdict.allowed
        ? { allowed: true }
        : { allowed: false, code: verdict.code, message: verdict.message };
      return { mode: ctx.decision.mode, subscriptionReady: ctx.subscriptionReady, verdict: mapped } satisfies NonNullable<AttenteInput["auth"]>;
    }, null),
    soft(
      () =>
        prisma.autopilotEvent.findMany({
          where: { type: "APPROVAL_SKIPPED", createdAt: { gte: since } },
          orderBy: { createdAt: "desc" },
          take: 1000,
          select: { recommendationId: true, siteId: true, rule: true, detail: true, createdAt: true },
        }),
      [],
    ),
    soft(() => prisma.autopilotEvent.count({ where: { type: "MERGE_BLOCKED", createdAt: { gte: since } } }), 0),
    soft(() => prisma.claudeRun.count({ where: { status: "QUEUED" } }), 0),
    soft(() => prisma.claudeRun.count({ where: { status: "RUNNING" } }), 0),
    soft(() => prisma.claudeRun.aggregate({ where: { status: "QUEUED" }, _min: { createdAt: true } }), null),
    soft(() => prisma.seoRecommendation.count({ where: { status: "PR_OPEN" } }), 0),
    soft(() => prisma.seoRecommendation.count({ where: { status: "READY_TO_MERGE" } }), 0),
  ]);

  const policyBySite = new Map((policies ?? []).map((p) => [p.siteId, p]));
  const openBySite = new Map((openPrGroups ?? []).map((g) => [g.siteId, g._count._all]));
  const nameBySite = new Map(sitesDb.map((s) => [s.id, s.name]));

  // Dépense et approbations du jour : seulement pour les sites qui ont des approuvées (deux requêtes par site, bornées par le nombre de sites).
  const perSite = await Promise.all(
    siteIds.map(async (siteId) => {
      const [spend, today] = await Promise.all([
        soft(() => monthlyAiSpendUsd(null, now, siteId), null as number | null),
        soft(() => countApprovalsToday(siteId, now), null as number | null),
      ]);
      return [siteId, spend, today] as const;
    }),
  );

  const sites: Record<string, AttenteSiteInput> = {};
  for (const [siteId, spend, today] of perSite) {
    const policy = policyBySite.get(siteId);
    sites[siteId] = {
      name: nameBySite.get(siteId) ?? siteId,
      openPrs: openPrGroups ? (openBySite.get(siteId) ?? 0) : null,
      maxOpenPrs: policy?.maxOpenPrs ?? null,
      inactiveReason: policy?.inactiveReason ?? null,
      siteSpendUsd: spend,
      siteBudgetUsd: policy?.siteMonthlyBudgetUsd ?? null,
      approvalsToday: today,
      maxApprovalsPerDay: policy?.maxApprovalsPerDay ?? null,
    };
  }

  return computeAttente({
    now,
    approved: approved.map(({ autopilotState, ...r }) => ({ ...r, approvedBy: autopilotState?.approvedBy ?? null })),
    sites,
    auth,
    skipEvents: skipRows.map((e) => ({ recommendationId: e.recommendationId, siteId: e.siteId, rule: e.rule, code: codeOf(e.detail), createdAt: e.createdAt })),
    queue: { queued, running, oldestQueuedAt: oldestQueued?._min.createdAt ?? null },
    mergeBlockedLast24h,
    prOpen,
    readyToMerge,
  });
}
