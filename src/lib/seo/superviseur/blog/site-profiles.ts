import type { BlogSiteProfile } from "./types";

export const SITE_BLOG_PROFILES: BlogSiteProfile[] = [
  {
    id: "alliance-consultants",
    name: "Alliance Consultants",
    siteMatcher: (domain, name) =>
      domain.toLowerCase().includes("allianceconsultants") ||
      name.toLowerCase().includes("alliance"),
    theme: "Conseil en stratégie, organisation, finance, fiscalité ivoirienne et comptabilité SYSCOHADA / OHADA",
    targetAudience: "Dirigeants de PME, directeurs financiers, experts-comptables et investisseurs en Côte d'Ivoire et Afrique de l'Ouest",
    newsQueries: [
      "fiscalité entreprise Côte d'Ivoire",
      "SYSCOHADA OHADA finance Afrique",
      "PME gestion stratégie Abidjan",
      "climat des affaires investissement Côte d'Ivoire",
    ],
    defaultKeywords: [
      "conseil en gestion d'entreprise Abidjan",
      "expert comptable SYSCOHADA Côte d'Ivoire",
      "optimisation fiscale PME Abidjan",
      "audit organisationnel entreprise Côte d'Ivoire",
      "plan d'affaires et levée de fonds Abidjan",
    ],
    repoFullName: "bkourouma/allianceconsultants_net",
    formatKind: "CODE_LIB",
    targetFilePath: "src/lib/blog.ts",
    codeInstruction:
      "- Déclarer l'article selon le schéma de blog du site dans src/lib/blog.ts (ou fichier de données associé).\n- Inclure le slug, le titre, l'extrait (excerpt), la date du jour au format ISO, l'auteur ('Alliance Consultants'), les tags pertinents, et la FAQ structurée.\n- Vérifier que 'npm run build' passe sans erreur.",
  },
  {
    id: "cliniquepro",
    name: "CliniquePro",
    siteMatcher: (domain, name) =>
      domain.toLowerCase().includes("cliniquepro") ||
      name.toLowerCase().includes("clinique"),
    theme: "Logiciel médical de gestion de cliniques, dossiers patients informatisés, facturation tiers-payant assurances et gestion hospitalière",
    targetAudience: "Médecins, directeurs de cliniques privées, gestionnaires de centres médicaux et comptables de santé en Côte d'Ivoire et Afrique",
    newsQueries: [
      "santé numérique Afrique",
      "assurance maladie CNAM Côte d'Ivoire",
      "gestion clinique hôpital Abidjan",
      "tiers payant mutuelle santé Afrique",
    ],
    defaultKeywords: [
      "logiciel gestion clinique médicale Côte d'Ivoire",
      "dossier patient informatisé Afrique",
      "facturation assurance tiers payant clinique",
      "gestion cabinet médical Abidjan",
      "informatisation centre de santé Côte d'Ivoire",
    ],
    repoFullName: "bkourouma/cliniquepro_web_v2",
    formatKind: "CODE_LIB",
    targetFilePath: "src/lib/blog.ts",
    codeInstruction:
      "- Ajouter l'article dans le tableau BlogPost[] de src/lib/blog.ts en respectant scrupuleusement l'interface TypeScript.\n- Inclure slug, title, metaTitle, description, category, tags, publishedAt (YYYY-MM-DD), readingTime, author (direction ou tech), lead, sections (title, id, paragraphs, list, callout) et conclusion.\n- S'assurer du bon typage et lancer 'npm run build' pour vérifier.",
  },
  {
    id: "ecoledigitale",
    name: "EcoleDigitale",
    siteMatcher: (domain, name) =>
      domain.toLowerCase().includes("ecoledigitale") ||
      name.toLowerCase().includes("ecole"),
    theme: "Logiciel de gestion scolaire globale, scolarité, bulletins de notes numériques, communication parents et vie scolaire",
    targetAudience: "Fondateurs d'établissements, proviseurs, censeurs, directeurs des études et comptables d'écoles privées en Côte d'Ivoire et Afrique",
    newsQueries: [
      "éducation numérique Côte d'Ivoire",
      "gestion école privée rentrée scolaire Afrique",
      "logiciel vie scolaire bulletins Côte d'Ivoire",
      "EdTech éducation Afrique de l'Ouest",
    ],
    defaultKeywords: [
      "logiciel de gestion scolaire Côte d'Ivoire",
      "bulletin de notes numérique école privée",
      "gestion des frais de scolarité Abidjan",
      "communication parents école par SMS WhatsApp",
      "digitalisation école collège lycée Afrique",
    ],
    repoFullName: "bkourouma/ecoledigitale_web",
    formatKind: "MDX",
    targetFilePath: "content/ressources/blog/{slug}.mdx",
    codeInstruction:
      "- Créer un nouveau fichier content/ressources/blog/{slug}.mdx en suivant le modèle de _TEMPLATE-BLOG.mdx.\n- Renseigner le frontmatter YAML : slug, title, description (80-160 car.), type: blog, status: published, publishedAt (YYYY-MM-DD), author: equipe-ecoledigitale, personas: [tous], category, seo.keywords et faq.\n- Rédiger le corps en MDX avec les titres H2 (## Introduction, ## Enjeux, ## Conseils pratiques, ## Conclusion).\n- Valider avec pnpm build.",
  },
  {
    id: "immotopia",
    name: "ImmoTopia",
    siteMatcher: (domain, name) =>
      domain.toLowerCase().includes("immotopia") ||
      name.toLowerCase().includes("immo"),
    theme: "Logiciel de gestion locative immobilière, baux d'habitation, quittances de loyer, états des lieux et gestion de syndic",
    targetAudience: "Propriétaires bailleurs, agences immobilières, gestionnaires de patrimoine et syndics à Abidjan et en Côte d'Ivoire",
    newsQueries: [
      "immobilier Abidjan loyers",
      "loi bail habitation Côte d'Ivoire",
      "gestion locative agence immobilière Abidjan",
      "quittance de loyer caution Côte d'Ivoire",
    ],
    defaultKeywords: [
      "logiciel de gestion locative Côte d'Ivoire",
      "contrat de bail habitation loi ivoirienne",
      "modèle quittance de loyer Abidjan",
      "gestion loyers impayés propriétaire Côte d'Ivoire",
      "logiciel agence immobilière Abidjan",
    ],
    repoFullName: "bkourouma/immotopia_website_v2",
    formatKind: "CODE_LIB",
    targetFilePath: "src/lib/blog.ts",
    codeInstruction:
      "- Déclarer l'article dans le catalogue du blog (src/lib/blog.ts) avec support bilingue ou français par défaut.\n- Renseigner slug, title, description, date de publication, tags et contenu structuré.\n- Lancer 'npm run build' pour vérifier la compilation Next.js.",
  },
];

export function findBlogProfile(domain: string, name: string): BlogSiteProfile | null {
  return SITE_BLOG_PROFILES.find((p) => p.siteMatcher(domain, name)) ?? null;
}

export function resolveBlogProfile(domain: string, name: string): BlogSiteProfile {
  const found = findBlogProfile(domain, name);
  if (found) return found;

  const cleanDomain = domain.replace(/^www\./i, "");
  return {
    id: `site-${cleanDomain}`,
    name,
    siteMatcher: () => true,
    theme: `Contenu d'expertise et actualités du secteur de ${name}`,
    targetAudience: `Clients, prospects et décideurs intéressés par ${domain}`,
    newsQueries: [`actualité ${name}`, `tendances ${domain}`],
    defaultKeywords: [`guide ${name}`, `solutions ${domain}`],
    repoFullName: "",
    formatKind: "CODE_LIB",
    targetFilePath: "src/lib/blog.ts",
    codeInstruction:
      "- Créer ou ajouter le nouvel article dans le système de blog du site.\n- Renseigner le titre, slug, date de publication et métadonnées SEO.\n- Vérifier que le build de l'application passe sans erreur.",
  };
}
