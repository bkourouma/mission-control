import { planNextBlogTopic, type BlogPlannerDeps } from "../blog/planner";
import type { RecommendationCandidate } from "../types";
import { unchangedResult, type CollectContext, type CollectResult, type Collector } from "./types";

export interface CollecteBlogDeps extends BlogPlannerDeps {}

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

      if (!topic) {
        return { source: "SUPERVISOR", unchanged: true, candidates: [] };
      }

      const candidateKey = `blog:${topic.type.toLowerCase()}:${topic.slug}`;

      const detailParts: string[] = [
        `Rédiger et intégrer un nouvel article de blog pour ${ctx.site.name} :`,
        `- Titre de l'article : ${topic.title}`,
        `- Slug : ${topic.slug}`,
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

      const candidate: RecommendationCandidate = {
        siteId: ctx.site.id,
        source: "SUPERVISOR",
        key: candidateKey,
        sourceRef: `blog-${topic.type.toLowerCase()}-${ctx.now.toISOString().slice(0, 10)}`,
        title: `Blog : ${topic.title}`,
        detail: detailParts.join("\n"),
        rationale: topic.rationale,
        pageUrl: `/blog/${topic.slug}`,
        priority: "MEDIUM",
        effort: "MEDIUM",
        kind: "CODE",
      };

      return {
        source: "SUPERVISOR",
        unchanged: false,
        candidates: [candidate],
      };
    } catch (err) {
      // En cas d'erreur de lecture, ne pas bloquer les autres collecteurs du superviseur
      return { source: "SUPERVISOR", unchanged: false, candidates: [] };
    }
  };
}

export const collecteBlog: Collector = createCollecteBlog();
