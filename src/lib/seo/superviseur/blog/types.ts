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
