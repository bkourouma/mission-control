export type BlogTopicType = "NEWS" | "KEYWORD";

export interface NewsItem {
  title: string;
  link: string;
  snippet: string;
  date?: string;
  source?: string;
}

export type BlogFormatKind = "MDX" | "CODE_LIB" | "WORDPRESS_OR_CODE";

export interface BlogSiteProfile {
  id: string;
  siteMatcher: (siteDomain: string, siteName: string) => boolean;
  name: string;
  theme: string;
  targetAudience: string;
  newsQueries: string[];
  defaultKeywords: string[];
  repoFullName: string;
  formatKind: BlogFormatKind;
  targetFilePath: string;
  codeInstruction: string;
  /**
   * Préfixe de la route publique des articles (sans barre finale). Défaut : `/blog`, ou `/ressources/blog` pour le format MDX.
   * CliniquePro publie ses articles sous `/guides`.
   */
  routePrefix?: string;
  /**
   * `REPO` (défaut) : l'article est un fichier du dépôt, livré par pull request.
   * `ADMIN_DB` : les articles vivent dans une base et se publient depuis un back-office (Alliance Consultants) ; aucun fichier à écrire,
   * le circuit « pull request » ne s'applique donc pas à ce site.
   */
  publishMode?: "REPO" | "ADMIN_DB";
  /**
   * Publication par l'API du site (mode `ADMIN_DB`) : chemin de l'API sur le domaine du site et nom de la variable d'environnement qui porte
   * le jeton. Sans jeton dans l'environnement du serveur, rien n'est généré ni envoyé.
   */
  apiPublish?: { path: string; tokenEnv: string };
}

export interface PreparedBlogTopic {
  type: BlogTopicType;
  title: string;
  slug: string;
  metaDescription: string;
  targetKeyword: string;
  rationale: string;
  bodyOutline: string;
  suggestedFaq: { question: string; answer: string }[];
  newsSource?: NewsItem;
  targetFilePath: string;
  codeInstruction: string;
  editorialPlanId?: string;
  editorialAction?: "ENRICH" | "MERGE" | "INTERNAL_LINKS" | "CREATE";
  targetUrl?: string;
  sourceUrls?: string[];
  manifestPath?: string;
}

export type SiteBlogProfile = BlogSiteProfile;
export type PlannedBlogTopic = PreparedBlogTopic;
