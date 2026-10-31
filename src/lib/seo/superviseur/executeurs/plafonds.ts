import { prisma } from "@/lib/db";
import { getAutopilot } from "@/lib/seo-autopilot";
import { keywordSiteKey } from "@/lib/seo/site-keywords";
import { SUPERVISOR_DEFAULT_MAX_OPEN_PRS, SUPERVISOR_DEFAULT_MONTHLY_BUDGET_USD } from "../types";
import type { ExecSite } from "./types";

/** Plafonds d'une exécution de type CODE : pull requests ouvertes et budget du mois. */
export interface CodeLimits {
  openPrs: number;
  maxOpenPrs: number;
  spentUsd: number;
  budgetUsd: number;
}

const usd = (n: number) => `${(Math.round(n * 100) / 100).toFixed(2).replace(".", ",")} $`;

/** Message français si un plafond est atteint, sinon null. Pure. */
export function evaluateCodeLimits(l: CodeLimits): string | null {
  if (l.openPrs >= l.maxOpenPrs) {
    return `Le plafond de pull requests ouvertes est atteint pour ce site (${l.openPrs} ouvertes sur ${l.maxOpenPrs} autorisées).`;
  }
  if (l.spentUsd >= l.budgetUsd) {
    return `Le budget du mois est atteint pour ce site (${usd(l.spentUsd)} dépensés sur ${usd(l.budgetUsd)}).`;
  }
  return null;
}

/** Statuts où une recommandation CODE occupe une place (exécution ou pull request en cours). */
export const OCCUPYING_STATUSES = ["IN_PROGRESS", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE", "VERIFYING"];

function monthStartUtc(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * Lit en base les plafonds du site. Réglages : SeoAutopilot (clé = `keywordSiteKey` : identifiant Umami du site, à défaut son
 * identifiant), sinon les constantes du superviseur.
 *
 * Dépense du mois, sans double compte et sans pouvoir être contournée par un réessai (`linkClaudeRun` remplace `claudeRunId`) :
 *  - les exécutions CODE TERMINÉES ce mois pour les recommandations du site : leur `SeoActionRun.costUsd` (le coût de leur run Claude,
 *    écrit à la clôture par `retour-run.ts`) ;
 *  - plus le coût déjà connu des runs Claude des exécutions CODE ENCORE EN COURS (`ClaudeRun.costUsd`, un run compté une seule fois) ;
 *  - plus la dépense automatique du pilote (analyses et issues automatiques, ensemble disjoint).
 * `excludeRecommendationId` : la recommandation en cours d'application, qui ne doit pas occuper une place contre elle-même.
 */
export async function loadCodeLimits(
  site: Pick<ExecSite, "id" | "umamiWebsiteId">,
  repo: { openPrs: number | null },
  excludeRecommendationId?: string,
  now: Date = new Date(),
): Promise<CodeLimits> {
  const key = keywordSiteKey(site);
  const settings = await prisma.seoAutopilot.findUnique({ where: { siteId: key } });
  const inFlight = await prisma.seoRecommendation.count({
    where: { siteId: site.id, kind: "CODE", status: { in: OCCUPYING_STATUSES }, ...(excludeRecommendationId ? { id: { not: excludeRecommendationId } } : {}) },
  });
  const finished = await prisma.seoActionRun.findMany({
    where: { kind: "CODE", status: { not: "RUNNING" }, finishedAt: { gte: monthStartUtc(now) }, recommendation: { siteId: site.id } },
    select: { costUsd: true },
  });
  const running = await prisma.seoActionRun.findMany({
    where: { kind: "CODE", status: "RUNNING", recommendation: { siteId: site.id, claudeRunId: { not: null } } },
    select: { recommendation: { select: { claudeRunId: true } } },
  });
  const runIds = [...new Set(running.map((r) => r.recommendation.claudeRunId).filter((x): x is string => !!x))];
  const liveRuns = runIds.length ? await prisma.claudeRun.findMany({ where: { id: { in: runIds } }, select: { costUsd: true } }) : [];
  const supervisorSpend = [...finished, ...liveRuns].reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
  const autoSpend = (await getAutopilot(key, now.getTime())).spentThisMonthUsd;
  return {
    openPrs: Math.max(repo.openPrs ?? 0, inFlight),
    maxOpenPrs: settings?.maxOpenPrs ?? SUPERVISOR_DEFAULT_MAX_OPEN_PRS,
    spentUsd: supervisorSpend + autoSpend,
    budgetUsd: settings?.monthlyBudgetUsd ?? SUPERVISOR_DEFAULT_MONTHLY_BUDGET_USD,
  };
}
