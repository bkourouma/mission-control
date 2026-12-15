import { prisma } from "@/lib/db";
import { BLOG_ANGLES, blogRecommendationWhere, buildKeywordBlogTopic, planNextBlogTopic, type BlogPlannerDeps, type PlannedBlogTopic } from "../blog/planner";
import { resolveBlogProfile } from "../blog/site-profiles";
import { applyRecommendation } from "../executeurs/appliquer";
import type { ApplyResult } from "../executeurs/types";
import { upsertRecommendation } from "../store";
import type { Recommendation, RecommendationCandidate } from "../types";
import type { CollectContext, CollectResult, Collector } from "./types";
import { prepareEditorialTopic } from "../../operations/editorial-plan";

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
    throw new Error("Le mot-clé est obligatoire.");
  }

  const site = await prisma.site.findUnique({
    where: { id: params.siteId },
    select: { id: true, name: true, domain: true, umamiWebsiteId: true, archivedAt: true },
  });
  if (!site) {
    throw new Error(`Site introuvable (${params.siteId}).`);
  }
  if (site.archivedAt) {
    throw new Error(`Le site « ${site.name} » est archivé.`);
  }

  const profile = resolveBlogProfile(site.domain, site.name);
  if (!profile || profile.isGeneric || !profile.repoFullName) {
    throw new Error(`Aucun profil de blog valide configuré pour le site « ${site.name} » (${site.domain}).`);
  }

  if (profile.publishMode === "ADMIN_DB") {
    throw new Error(
      `Les articles de « ${site.name} » vivent dans sa base et se publient depuis son back-office : aucun fichier de dépôt à écrire, le circuit par pull request ne s'applique pas à ce site.`,
    );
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
  // Premier angle encore inédit pour ce mot-clé : redemander le même mot-clé donne un nouvel article, jamais un doublon.
  const previousTitles = (
    (await prisma.seoRecommendation.findMany({ where: blogRecommendationWhere(site.id), select: { title: true } }).catch(() => [])) ?? []
  ).map((r) => (r.title ?? "").toLowerCase());
  const angleIndex = Math.max(
    0,
    BLOG_ANGLES.findIndex((_, i) => {
      const title = buildKeywordBlogTopic(profile, cleanKeyword, i).title.toLowerCase();
      return !previousTitles.some((t) => t.includes(title));
    }),
  );
  const topic = await (deps.prepareTopic ?? prepareEditorialTopic)(site, buildKeywordBlogTopic(profile, cleanKeyword, angleIndex), profile, now, { guaranteed: true });
  if (!topic?.editorialPlanId || !topic.targetUrl) throw new Error("Aucune action éditoriale sûre : preuves, cible existante ou lacune de couverture insuffisantes.");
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
