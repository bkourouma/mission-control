import { prisma } from "@/lib/db";
import { buildKeywordBlogTopic, planNextBlogTopic, type BlogPlannerDeps, type PlannedBlogTopic } from "../blog/planner";
import { resolveBlogProfile } from "../blog/site-profiles";
import { applyRecommendation } from "../executeurs/appliquer";
import type { ApplyResult } from "../executeurs/types";
import { upsertRecommendation } from "../store";
import type { Recommendation, RecommendationCandidate } from "../types";
import type { CollectContext, CollectResult, Collector } from "./types";
import { prepareEditorialTopic } from "../../operations/editorial-plan";
import { GithubIndisponible } from "../github";

export type CollecteBlogDeps = BlogPlannerDeps;

/**
 * Formate le détail complet d'une recommandation de blog (structure, FAQ, consignes techniques).
 */
export function formatBlogDetail(topic: PlannedBlogTopic, siteName?: string): string {
  const header = topic.editorialAction && topic.editorialAction !== "CREATE"
    ? `Appliquer le plan éditorial ${topic.editorialAction} sur les pages existantes${siteName ? ` de ${siteName}` : ""} :`
    : siteName
    ? `Rédiger et intégrer un nouvel article de blog pour ${siteName} :`
    : `Rédiger et intégrer un nouvel article de blog :`;
  const detailParts: string[] = [
    header,
    `- Titre de l'article : ${topic.title}`,
    ...(topic.editorialAction && topic.editorialAction !== "CREATE" ? [`- URL existante conservée : ${topic.targetUrl}`] : [`- Slug : ${topic.slug}`]),
    `- Mot-clé cible : ${topic.targetKeyword}`,
    `- Méta-description : ${topic.metaDescription}`,
    `- Fichier cible : ${topic.targetFilePath}`,
    ``,
    `### Structure et plan du contenu :`,
    topic.bodyOutline,
    ``,
    `### FAQ suggérée (Rich Snippets SEO) :`,
    ...topic.suggestedFaq.map((f, i) => `${i + 1}. **${f.question}**\n   ${f.answer}`),
    ``,
    `### Consignes d'intégration technique :`,
    topic.codeInstruction,
  ];
  return detailParts.join("\n");
}

/** Refus attendu (site, profil ou plan éditorial inutilisable) : l'API le traduit en 422 avec ce message, jamais en erreur 500. */
export class BlogCreationRefusee extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BlogCreationRefusee";
  }
}

export interface CreateKeywordBlogRecommendationParams {
  siteId: string;
  keyword: string;
  autoApply?: boolean;
}

export interface CreateKeywordBlogRecommendationResult {
  recommendation: Recommendation;
  topic: PlannedBlogTopic;
  created: boolean;
  reopened: boolean;
  appliedResult: ApplyResult | null;
}

/**
 * Crée à la demande une recommandation Superviseur de blog à partir d'un mot-clé pour un site donné,
 * s'assure que le mot-clé est suivi dans `SeoKeyword`, et lance optionnellement l'exécution immédiate (`autoApply`).
 */
export async function createKeywordBlogRecommendation(
  params: CreateKeywordBlogRecommendationParams,
  deps: Pick<BlogPlannerDeps, "prepareTopic"> = {},
): Promise<CreateKeywordBlogRecommendationResult> {
  const cleanKeyword = params.keyword.trim();
  if (!cleanKeyword) {
    throw new BlogCreationRefusee("Le mot-clé est obligatoire.");
  }

  const site = await prisma.site.findUnique({
    where: { id: params.siteId },
    select: { id: true, name: true, domain: true, umamiWebsiteId: true, archivedAt: true },
  });
  if (!site) {
    throw new BlogCreationRefusee(`Site introuvable (${params.siteId}).`);
  }
  if (site.archivedAt) {
    throw new BlogCreationRefusee(`Le site « ${site.name} » est archivé.`);
  }

  const profile = resolveBlogProfile(site.domain, site.name);
  if (!profile || profile.isGeneric || !profile.repoFullName) {
    throw new BlogCreationRefusee(`Aucun profil de blog valide configuré pour le site « ${site.name} » (${site.domain}).`);
  }

  const normalizedQuery = cleanKeyword.toLowerCase().replace(/\s+/g, " ").trim();
  const existingKeyword = await prisma.seoKeyword?.findFirst?.({
    where: {
      OR: [
        { siteId: site.id },
        { seoSiteId: site.id },
        ...(site.umamiWebsiteId ? [{ siteId: site.umamiWebsiteId }] : []),
      ],
      query: normalizedQuery,
    },
  });
  if (!existingKeyword && prisma.seoKeyword?.create) {
    await prisma.seoKeyword
      .create({
        data: {
          siteId: site.umamiWebsiteId ?? site.id,
          seoSiteId: site.id,
          siteDomain: site.domain,
          query: normalizedQuery,
          status: "TRACKED",
          source: "manual",
        },
      })
      .catch(() => {});
  }

  const now = new Date();
  const topic = await (deps.prepareTopic ?? prepareEditorialTopic)(site, buildKeywordBlogTopic(profile, cleanKeyword), profile, now).catch((err: unknown) => {
    // Dépôt GitHub inaccessible ou jeton absent : refus attendu (422 côté API), pas une erreur serveur.
    if (err instanceof GithubIndisponible) {
      throw new BlogCreationRefusee(`Le dépôt GitHub du site « ${site.name} » n'est pas accessible (${err.message}) : l'article n'a pas été créé. Vérifiez le jeton GitHub et le dépôt relié au site, puis réessayez.`);
    }
    throw err;
  });
  if (!topic?.editorialPlanId || !topic.targetUrl) throw new BlogCreationRefusee(
      "Aucune action éditoriale sûre : preuves, cible existante ou lacune de couverture insuffisantes. L'article n'a pas été créé : vérifiez que le dépôt GitHub du site est accessible (jeton GitHub configuré) puis réessayez.",
    );
  const detail = formatBlogDetail(topic, site.name);
  const candidate: RecommendationCandidate = {
    siteId: site.id,
    source: "SUPERVISOR",
    key: `blog:plan:${topic.editorialPlanId}`,
    sourceRef: `blog-plan-${topic.editorialPlanId}`,
    title: `Blog : ${topic.title}`,
    detail,
    rationale: topic.rationale,
    pageUrl: topic.targetUrl,
    priority: "MEDIUM",
    effort: "MEDIUM",
    kind: "CODE",
  };

  const upserted = await upsertRecommendation(candidate, now);
  let recommendation = upserted.recommendation;
  let appliedResult: ApplyResult | null = null;

  if (params.autoApply === true) {
    appliedResult = await applyRecommendation(recommendation.id);
    recommendation = appliedResult.recommendation;
  }

  return {
    recommendation,
    topic,
    created: upserted.created,
    reopened: upserted.reopened,
    appliedResult,
  };
}

/**
 * Collecteur « Blog Automatique » :
 * Vérifie toutes les 48h si un nouveau billet de blog doit être planifié pour le site.
 * Alterne intelligemment entre opportunités de mots-clés et veille sur l'actualité sectorielle.
 * Émet une recommandation de type CODE prête pour exécution par Pull Request GitHub.
 */
export function createCollecteBlog(deps: CollecteBlogDeps = {}): Collector {
  return async (ctx: CollectContext): Promise<CollectResult> => {
    // Si le passage est incrémental (since non nul) et qu'on a déjà tourné récemment,
    // on laisse le planificateur vérifier la cadence précise de 48h.
    try {
      const topic = await planNextBlogTopic(
        { id: ctx.site.id, name: ctx.site.name, domain: ctx.site.domain },
        { ...deps, getNow: () => ctx.now }
      );

      if (!topic?.editorialPlanId || !topic.targetUrl) {
        return { source: "SUPERVISOR", unchanged: true, candidates: [] };
      }

      const candidateKey = `blog:plan:${topic.editorialPlanId}`;

      const candidate: RecommendationCandidate = {
        siteId: ctx.site.id,
        source: "SUPERVISOR",
        key: candidateKey,
        sourceRef: `blog-plan-${topic.editorialPlanId}`,
        title: `Blog : ${topic.title}`,
        detail: formatBlogDetail(topic, ctx.site.name),
        rationale: topic.rationale,
        pageUrl: topic.targetUrl,
        priority: "MEDIUM",
        effort: "MEDIUM",
        kind: "CODE",
      };

      return {
        source: "SUPERVISOR",
        unchanged: false,
        candidates: [candidate],
      };
    } catch {
      // En cas d'erreur de lecture, ne pas bloquer les autres collecteurs du superviseur
      return { source: "SUPERVISOR", unchanged: true, candidates: [] };
    }
  };
}

export const collecteBlog: Collector = createCollecteBlog();
