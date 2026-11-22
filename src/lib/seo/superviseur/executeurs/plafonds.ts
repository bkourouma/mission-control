import { prisma } from "@/lib/db";
import { getAutopilot } from "@/lib/seo-autopilot";
import { checkAiBudget } from "@/lib/seo/autopilote/authentification";
import { isAutopilotCycleEnabled } from "@/lib/seo/autopilote/config";
import { loadEffectivePolicy } from "@/lib/seo/autopilote/politique";
import { keywordSiteKey } from "@/lib/seo/site-keywords";
import { SUPERVISOR_DEFAULT_MAX_OPEN_PRS, SUPERVISOR_DEFAULT_MONTHLY_BUDGET_USD } from "../types";
import type { ExecSite } from "./types";

/** Plafonds d'une exécution de type CODE : pull requests ouvertes et budget du mois. */
export interface CodeLimits {
  openPrs: number;
  maxOpenPrs: number;
  spentUsd: number;
  budgetUsd: number;
  /** Message du contrôle du budget IA global du mois quand il refuse ; null ou absent sinon. */
  aiBudgetBlock?: string | null;
}

/** Au-delà de cet âge, le nombre de PR ouvertes relevé par le relais n'est plus fiable : on ne s'en sert plus. */
export const REPO_OPEN_PRS_MAX_AGE_MS = 60 * 60 * 1000;

/** Nombre de PR ouvertes relevé sur le dépôt, ou 0 s'il est périmé ou jamais relevé (`syncedAt` absent = non précisé, relevé jugé frais). Pure. */
export function freshRepoOpenPrs(repo: { openPrs: number | null; syncedAt?: Date | null }, now: Date): number {
  if (repo.syncedAt === undefined) return repo.openPrs ?? 0;
  if (repo.syncedAt === null || now.getTime() - repo.syncedAt.getTime() > REPO_OPEN_PRS_MAX_AGE_MS) return 0;
  return repo.openPrs ?? 0;
}

const usd = (n: number) => `${(Math.round(n * 100) / 100).toFixed(2).replace(".", ",")} $`;

/** Message français si un plafond est atteint, sinon null. Pure. */
export function evaluateCodeLimits(l: CodeLimits): string | null {
  if (l.aiBudgetBlock) return l.aiBudgetBlock;
  if (l.openPrs >= l.maxOpenPrs) {
    return `Le plafond de propositions de modification (PR) ouvertes est atteint pour ce site (${l.openPrs} ouvertes sur ${l.maxOpenPrs} autorisées).`;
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
 * identifiant), sinon les constantes du superviseur. Filet de sécurité à l'exécution : quand l'autopilote est activé par l'environnement et
 * que la politique le dit actif pour ce site, les plafonds viennent aussi de la politique (le plus bas des deux l'emporte si une ligne
 * SeoAutopilot existe) et le budget IA global du mois est contrôlé (`aiBudgetBlock`). Autopilote en service mais politique ou budget illisible : échec fermé (`aiBudgetBlock` renseigné, aucun nouveau run).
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
  repo: { openPrs: number | null; syncedAt?: Date | null },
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
  let maxOpenPrs = settings?.maxOpenPrs ?? SUPERVISOR_DEFAULT_MAX_OPEN_PRS;
  let budgetUsd = settings?.monthlyBudgetUsd ?? SUPERVISOR_DEFAULT_MONTHLY_BUDGET_USD;
  let aiBudgetBlock: string | null = null;
  if (isAutopilotCycleEnabled()) {
    try {
      const policy = await loadEffectivePolicy(site.id);
      if (policy.inactiveReason === null) {
        maxOpenPrs = settings ? Math.min(settings.maxOpenPrs, policy.maxOpenPrs) : policy.maxOpenPrs;
        budgetUsd = settings ? Math.min(settings.monthlyBudgetUsd, policy.siteMonthlyBudgetUsd) : policy.siteMonthlyBudgetUsd;
        const check = await checkAiBudget(site.id, now);
        aiBudgetBlock = check.ok ? null : check.message;
      }
    } catch (e) {
      // Autopilote en service mais politique ou budget illisible : échec fermé. Aucun nouveau run n'est lancé tant qu'on ne sait pas
      // si les plafonds sont respectés.
      console.error(`Plafonds de l'autopilote illisibles pour le site ${site.id} : ${e instanceof Error ? e.name : "erreur"}.`);
      aiBudgetBlock = "Les plafonds de l'autopilote n'ont pas pu être lus : aucun nouveau run n'est lancé tant que la politique et le budget ne sont pas lisibles. Réessayez dans quelques minutes.";
    }
  }
  return {
    openPrs: Math.max(freshRepoOpenPrs(repo, now), inFlight),
    maxOpenPrs,
    spentUsd: supervisorSpend + autoSpend,
    budgetUsd,
    aiBudgetBlock,
  };
}
