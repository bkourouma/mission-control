import { prisma } from "@/lib/db";
import { findBlogProfile } from "./site-profiles";
import type { BlogSiteProfile, NewsItem, PreparedBlogTopic } from "./types";

export const DEFAULT_BLOG_CADENCE_MS = 48 * 60 * 60 * 1000; // 48 heures (2 jours)

export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export interface BlogPlannerDeps {
  getNow?: () => Date;
  cadenceMs?: number;
  fetchNews?: (queries: string[]) => Promise<NewsItem | null>;
}

/**
 * Vérifie si le site a besoin d'un nouvel article de blog (cadence 48h respectée).
 */
export async function isBlogDueForSite(
  siteId: string,
  now: Date = new Date(),
  cadenceMs: number = DEFAULT_BLOG_CADENCE_MS
): Promise<boolean> {
  const latestBlogRec = await prisma.seoRecommendation.findFirst({
    where: {
      siteId,
      fingerprint: { contains: "blog:" },
    },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });

  if (!latestBlogRec) return true;

  const elapsed = now.getTime() - latestBlogRec.createdAt.getTime();
  return elapsed >= cadenceMs;
}

/**
 * Détermine le type de sujet suivant (alternance Mots-clés / Actualités).
 */
export async function getNextTopicType(siteId: string): Promise<"NEWS" | "KEYWORD"> {
  const latestBlogRec = await prisma.seoRecommendation.findFirst({
    where: {
      siteId,
      fingerprint: { contains: "blog:" },
    },
    orderBy: { createdAt: "desc" },
    select: { fingerprint: true, rationale: true },
  });

  if (!latestBlogRec) {
    return "NEWS";
  }

  const wasNews =
    latestBlogRec.fingerprint.includes(":news:") ||
    latestBlogRec.rationale.toLowerCase().includes("actualité");

  return wasNews ? "KEYWORD" : "NEWS";
}

/**
 * Lit une actualité récente stockée en base (table SeoIdea issue de la veille).
 */
async function getStoredNewsIdea(siteId: string): Promise<{ item: NewsItem; ideaId: string } | null> {
  try {
    const idea = await prisma.seoIdea.findFirst({
      where: {
        siteId,
        type: "content",
        source: "serp",
        status: "NEW",
      },
      orderBy: { updatedAt: "desc" },
    });

    if (!idea) return null;

    let parsed: Record<string, string> = {};
    try {
      parsed = JSON.parse(idea.rationale);
    } catch {
      // JSON simple
    }

    const item: NewsItem = {
      title: idea.title,
      link: parsed.newsUrl || "https://google.com",
      snippet: parsed.snippet || idea.title,
      date: parsed.date,
      source: parsed.source,
    };

    return { item, ideaId: idea.id };
  } catch {
    return null;
  }
}

/**
 * Sélectionne le meilleur mot-clé cible pour le site.
 */
export async function selectTargetKeyword(
  siteId: string,
  profile: BlogSiteProfile
): Promise<string> {
  try {
    const existingKeywords = await prisma.seoKeyword.findMany({
      where: {
        OR: [{ siteId }, { seoSiteId: siteId }],
      },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "asc" }],
      take: 20,
      select: { query: true },
    });

    if (existingKeywords.length > 0) {
      const previousBlogs = await prisma.seoRecommendation.findMany({
        where: { siteId, fingerprint: { contains: "blog:" } },
        select: { title: true, detail: true },
      });
      const previousText = previousBlogs.map((b) => `${b.title} ${b.detail}`).join(" ").toLowerCase();

      for (const kw of existingKeywords) {
        if (!previousText.includes(kw.query.toLowerCase())) {
          return kw.query;
        }
      }
      return existingKeywords[0].query;
    }
  } catch {
    // Table non encore peuplée
  }

  return profile.defaultKeywords[0] ?? `solutions ${profile.name}`;
}

/**
 * Prépare un sujet complet d'article de blog (plan, méta, FAQ, instructions code).
 */
export async function planNextBlogTopic(
  site: { id: string; name: string; domain: string },
  deps: BlogPlannerDeps = {}
): Promise<PreparedBlogTopic | null> {
  const profile = findBlogProfile(site.domain, site.name);
  if (!profile || profile.isGeneric || !profile.repoFullName) return null;

  const now = deps.getNow ? deps.getNow() : new Date();
  const cadence = deps.cadenceMs ?? DEFAULT_BLOG_CADENCE_MS;

  const due = await isBlogDueForSite(site.id, now, cadence);
  if (!due) return null;

  let topicType = await getNextTopicType(site.id);

  let newsItem: NewsItem | null = null;
  let usedIdeaId: string | null = null;

  if (topicType === "NEWS") {
    if (deps.fetchNews) {
      newsItem = await deps.fetchNews(profile.newsQueries);
    } else {
      // Lecture pure en base de données : aucun appel réseau pendant le passage
      const stored = await getStoredNewsIdea(site.id);
      if (stored) {
        newsItem = stored.item;
        usedIdeaId = stored.ideaId;
      }
    }

    // Si aucune actualité n'est disponible, repli propre sur KEYWORD
    if (!newsItem) {
      topicType = "KEYWORD";
    }
  }

  const dateStr = now.toISOString().slice(0, 10);

  if (topicType === "NEWS" && newsItem) {
    if (usedIdeaId) {
      // Marque l'idée comme traitée
      await prisma.seoIdea.update({
        where: { id: usedIdeaId },
        data: { status: "TASKED" },
      }).catch(() => {});
    }

    const title = `Actualité : ${newsItem.title.slice(0, 90)}`;
    const slug = slugify(`actu-${newsItem.title}`);
    const metaDescription = `Analyse et décryptage : ${newsItem.title.slice(0, 110)}. Ce que cela change pour votre activité en Côte d'Ivoire.`;
    const targetKeyword = newsItem.title.split(" ").slice(0, 4).join(" ");
    const targetPath = profile.targetFilePath.replace("{slug}", slug);

    const bodyOutline = [
      `## 1. Ce qui vient de se passer (Les faits)`,
      `Rappel des faits récents rapportés par la presse (${newsItem.source ?? "Presse économique"} du ${newsItem.date ?? dateStr}) :`,
      `> "${newsItem.snippet}"`,
      `Source : ${newsItem.link}`,
      ``,
      `## 2. Décryptage : Les impacts concrets pour votre secteur`,
      `Analysez les conséquences directes pour les ${profile.targetAudience} :`,
      `- Enjeux réglementaires, opérationnels ou financiers immédiats.`,
      `- Opportunités ou risques à anticiper dès maintenant.`,
      ``,
      `## 3. Nos conseils et recommandations d'experts`,
      `Les 3 actions prioritaires recommandées par ${profile.name} pour s'adapter avec succès.`,
      ``,
      `## 4. Conclusion & Accompagnement`,
      `Présentez comment ${profile.name} aide ses clients à naviguer ces changements.`,
    ].join("\n");

    const suggestedFaq = [
      {
        question: `Qu'est-ce que cette actualité change concrètement ?`,
        answer: `Elle impose une adaptation rapide des processus opérationnels et met en avant la nécessité d'outils modernes et conformes.`,
      },
      {
        question: `Comment ${profile.name} vous accompagne sur ce sujet ?`,
        answer: `${profile.name} propose des solutions éprouvées et un accompagnement sur mesure pour répondre aux nouvelles exigences du marché.`,
      },
    ];

    return {
      type: "NEWS",
      title,
      slug,
      metaDescription,
      targetKeyword,
      rationale: `Actualité sectorielle détectée : « ${newsItem.title} » (${newsItem.source ?? "Presse"}, ${newsItem.date ?? dateStr}). Opportunité Freshness (QDF) pour le référencement.`,
      bodyOutline,
      suggestedFaq,
      newsSource: newsItem,
      targetFilePath: targetPath,
      codeInstruction: profile.codeInstruction,
    };
  }

  // Sujet de type KEYWORD
  const keyword = await selectTargetKeyword(site.id, profile);
  const title = `Guide pratique : Comment optimiser votre ${keyword}`;
  const slug = slugify(`guide-${keyword}`);
  const metaDescription = `Conseils d'experts et méthodes éprouvées sur : ${keyword}. Solutions concrètes et accompagnement par ${profile.name}.`;
  const targetPath = profile.targetFilePath.replace("{slug}", slug);

  const bodyOutline = [
    `## Introduction`,
    `Présentez pourquoi la thématique « ${keyword} » est un levier déterminant aujourd'hui pour les ${profile.targetAudience}.`,
    ``,
    `## 1. Les défis majeurs rencontrés sur le terrain`,
    `Détaillez les problématiques courantes, les erreurs fréquentes à éviter et les freins à la performance.`,
    ``,
    `## 2. La méthode en 4 étapes clés`,
    `1. Audit et état des lieux des besoins.`,
    `2. Choix de la solution ou des outils adaptés.`,
    `3. Mise en place pratique et formation des équipes.`,
    `4. Mesure du retour sur investissement et optimisation continue.`,
    ``,
    `## 3. Les avantages compétitifs à long terme`,
    `Expliquez comment une bonne maîtrise de « ${keyword} » transforme l'efficacité de l'organisation.`,
    ``,
    `## Conclusion`,
    `Synthèse pratique et appel à l'action invitant à contacter ${profile.name} ou à demander une démonstration.`,
  ].join("\n");

  const suggestedFaq = [
    {
      question: `Combien de temps faut-il pour optimiser sa démarche ?`,
      answer: `Avec une approche structurée et les outils de ${profile.name}, les premiers résultats concrets sont généralement visibles dès les premières semaines.`,
    },
    {
      question: `Quelle est la première étape recommandée ?`,
      answer: `Réaliser un diagnostic initial de vos processus actuels afin d'identifier les priorités à fort impact.`,
    },
  ];

  return {
    type: "KEYWORD",
    title,
    slug,
    metaDescription,
    targetKeyword: keyword,
    rationale: `Opportunité SEO ciblée sur la requête « ${keyword} ». Renforce l'autorité thématique du site sur son cœur de métier.`,
    bodyOutline,
    suggestedFaq,
    targetFilePath: targetPath,
    codeInstruction: profile.codeInstruction,
  };
}
