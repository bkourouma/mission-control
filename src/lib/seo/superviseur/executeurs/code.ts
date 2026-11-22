import { prisma } from "@/lib/db";
import { createRun } from "@/lib/claude-runs";
import { keywordSiteKey } from "@/lib/seo/site-keywords";
import type { GuidelineOptions } from "../../autopilote/consignes";
import { loadEffectivePolicy } from "../../autopilote/politique";
import { linkClaudeRun } from "../store";
import type { Recommendation } from "../types";
import { buildIssue } from "./issue";
import { evaluateCodeLimits, loadCodeLimits, type CodeLimits } from "./plafonds";
import { DejaEnCours, PlafondAtteint, PrerequisManquant, type ExecContext, type ExecOutcome, type ExecSite, type Executor } from "./types";

export interface CodeRepo {
  id: string;
  projectId: string;
  fullName: string;
  openPrs: number | null;
  syncedAt?: Date | null;
}

export interface CodeDeps {
  /** Dépôt dont le code est celui du site (ProjectRepo.siteId = `keywordSiteKey` du site). */
  findRepo: (siteKey: string) => Promise<CodeRepo | null>;
  loadLimits: (site: ExecSite, repo: CodeRepo, excludeRecommendationId?: string) => Promise<CodeLimits>;
  /** Statut du run Claude déjà rattaché à la recommandation (null s'il n'existe plus). */
  runStatus: (claudeRunId: string) => Promise<string | null>;
  createRun: (projectId: string, input: { repo: string; title: string; body: string }) => Promise<{ id: string }>;
  linkClaudeRun: (recommendationId: string, claudeRunId: string) => Promise<unknown>;
  /** Fichiers de règles et chemins protégés du site (politique effective de l'autopilote). Peut échouer : l'exécuteur se replie alors sur les défauts. */
  loadGuidelines: (siteId: string) => Promise<GuidelineOptions>;
  tryMetadataCorrection?: (ctx: ExecContext, repo: string) => Promise<boolean>;
}

const defaultDeps: CodeDeps = {
  findRepo: (siteKey) =>
    prisma.projectRepo.findFirst({ where: { siteId: siteKey }, select: { id: true, projectId: true, fullName: true, openPrs: true, syncedAt: true } }),
  loadLimits: (site, repo, excludeId) => loadCodeLimits(site, repo, excludeId),
  runStatus: async (id) => (await prisma.claudeRun.findUnique({ where: { id }, select: { status: true } }))?.status ?? null,
  createRun: (projectId, input) => createRun(projectId, input),
  linkClaudeRun: (id, runId) => linkClaudeRun(id, runId),
  loadGuidelines: async (siteId) => {
    const policy = await loadEffectivePolicy(siteId);
    return { rulesPaths: policy.editorialRulesPaths, protectedPaths: policy.protectedPaths };
  },
  tryMetadataCorrection: async (ctx, repo) => (await import("../../operations/metadata")).tryStaticMetadataCorrection(ctx, repo),
};

const REPO_MISSING =
  "Reliez d'abord le dépôt GitHub du site dans sa page (onglet Agent SEO, « Dépôt du code du site »).";

/**
 * Exécuteur CODE : dépose une demande (issue) pour Claude. Le relais fait ensuite issue → branche claude/issue-N → pull request ;
 * ici, jamais de poussée ni de fusion. La suite est assurée par `retour-run.ts`.
 */
export function createCodeExecutor(deps: Partial<CodeDeps> = {}): Executor {
  const d: CodeDeps = { ...defaultDeps, ...deps };

  async function repoOf(site: ExecSite): Promise<CodeRepo | null> {
    // Même clé que les mots-clés : l'UUID Umami du site s'il en a un, sinon l'identifiant du Site.
    return d.findRepo(keywordSiteKey(site));
  }

  return {
    kind: "CODE",

    async check(rec: Recommendation, site: ExecSite): Promise<void> {
      // Un réessai ne doit pas lancer un second run pendant que le précédent est encore en file ou en cours.
      if (rec.claudeRunId) {
        const status = await d.runStatus(rec.claudeRunId);
        if (status === "QUEUED" || status === "RUNNING") {
          throw new DejaEnCours("Le run Claude précédent de cette recommandation est encore en file ou en cours : attendez sa fin avant de relancer.");
        }
      }
      const repo = await repoOf(site);
      if (!repo) throw new PrerequisManquant(REPO_MISSING);
      const message = evaluateCodeLimits(await d.loadLimits(site, repo, rec.id));
      if (message) throw new PlafondAtteint(`${message} La recommandation reste approuvée : elle sera lançable dès que de la place se libère.`);
      if (rec.sourceRef?.startsWith("blog-plan-")) {
        const problem = await (await import("../../operations/editorial-plan")).editorialPlanStateProblem(rec);
        if (problem) throw new PrerequisManquant(problem);
      }
    },

    async run(ctx: ExecContext): Promise<ExecOutcome> {
      const repo = await repoOf(ctx.site);
      if (!repo) throw new PrerequisManquant(REPO_MISSING);
      await ctx.log(`Dépôt : ${repo.fullName}`);
      if (await d.tryMetadataCorrection?.(ctx, repo.fullName)) {
        return { type: "waiting", summary: "Correction déterministe proposée ; CI et vérification indépendante en attente." };
      }
      // Les consignes propres au site (règles éditoriales, chemins protégés) valent pour toute origine : elles ne font qu'ajouter des
      // protections. Leur lecture ne doit jamais bloquer l'exécution : en cas d'échec, repli sur les défauts, avec une trace.
      let guidelines: GuidelineOptions = {};
      try {
        guidelines = await d.loadGuidelines(ctx.site.id);
      } catch {
        await ctx.log("Consignes propres au site illisibles : les consignes par défaut sont utilisées.");
      }
      const { title, body } = buildIssue(ctx.rec, ctx.site, guidelines);
      await ctx.log(`Issue : ${title}`);
      const run = await d.createRun(repo.projectId, { repo: repo.fullName, title, body });
      await d.linkClaudeRun(ctx.rec.id, run.id);
      await ctx.log(`Run Claude créé : ${run.id}`);
      await ctx.log(`Suivez-le dans Claude › runs/${run.id}`);
      return {
        type: "waiting",
        keepActionRunOpen: true,
        summary: `Demande confiée à Claude sur ${repo.fullName} : la proposition de modification (PR) s'ouvrira à la fin du run (suivi dans Claude › runs/${run.id}).`,
      };
    },
  };
}
