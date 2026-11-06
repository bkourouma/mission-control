import type { BlogSiteProfile } from "./types";

/**
 * Normalise un nom de domaine ou une URL en nom d'hôte propre en minuscules :
 * supprime le protocole, le port, le chemin, et le préfixe « www. ».
 */
export function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, "")
    .replace(/[:/].*$/, "")
    .replace(/^www\./i, "");
}

export interface ExtendedBlogSiteProfile extends BlogSiteProfile {
  version?: string;
  exactDomains?: string[];
  isGeneric?: boolean;
}

export const SITE_BLOG_PROFILES: ExtendedBlogSiteProfile[] = [
  {
    id: "cliniquepro",
    name: "CliniquePro",
    version: "2026.11",
    exactDomains: ["cliniquepro-web.allianceconsultants.net", "cliniquepro.ci", "cliniquepro.net"],
    siteMatcher: (domain, name) => {
      const d = normalizeDomain(domain);
      const n = name.trim().toLowerCase();
      if (d === "cliniquepro-web.allianceconsultants.net" || d.includes("cliniquepro")) return true;
      return n.includes("cliniquepro") || n.includes("clinique pro") || n === "clinique";
    },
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
    version: "2026.11",
    exactDomains: ["ecoledigitale.allianceconsultants.net", "ecoledigitale.ci", "ecoledigitale.net"],
    siteMatcher: (domain, name) => {
      const d = normalizeDomain(domain);
      const n = name.trim().toLowerCase();
      if (d === "ecoledigitale.allianceconsultants.net" || d.includes("ecoledigitale")) return true;
      return n.includes("ecoledigitale") || n.includes("école digitale") || n.includes("ecole digitale");
    },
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
    version: "2026.11",
    exactDomains: ["immotopia.cloud", "immotopia.ci", "immotopia.net"],
    siteMatcher: (domain, name) => {
      const d = normalizeDomain(domain);
      const n = name.trim().toLowerCase();
      if (d === "immotopia.cloud" || d.includes("immotopia")) return true;
      return n.includes("immotopia") || n.includes("immo topia");
    },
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
  {
    id: "alliance-consultants",
    name: "Alliance Consultants",
    version: "2026.11",
    exactDomains: ["allianceconsultants.net", "allianceconsultants.ci"],
    siteMatcher: (domain, name) => {
      const d = normalizeDomain(domain);
      const n = name.trim().toLowerCase();
      // Exclusion explicite des sous-domaines de produits pour éviter toute contamination
      if (d.includes("cliniquepro") || d.includes("ecoledigitale") || d.includes("immotopia")) {
        return false;
      }
      if (d === "allianceconsultants.net" || d === "allianceconsultants.ci") return true;
      if (d.endsWith(".allianceconsultants.net") && !d.startsWith("docupro") && !d.startsWith("app")) {
        return false;
      }
      return n === "alliance consultants" || n === "alliance" || (n.includes("alliance") && !n.includes("clinique") && !n.includes("ecole") && !n.includes("immo"));
    },
    theme: "Logiciels SaaS d'entreprise, intégration GED (DocuPro), automatisation IA, transformation numérique et solutions logicielles",
    targetAudience: "Dirigeants d'entreprises, DSI, directeurs administratifs et directeurs financiers en Côte d'Ivoire et Afrique de l'Ouest",
    newsQueries: [
      "transformation numérique entreprise Côte d'Ivoire",
      "GED archivage électronique Afrique",
      "intelligence artificielle entreprise Abidjan",
      "logiciel gestion documentaire Côte d'Ivoire",
    ],
    defaultKeywords: [
      "logiciel GED archivage électronique Côte d'Ivoire",
      "transformation digitale entreprise Abidjan",
      "solution IA gestion entreprise Afrique",
      "intégration progiciel gestion Côte d'Ivoire",
      "GED DocuPro Côte d'Ivoire",
    ],
    repoFullName: "bkourouma/allianceconsultants_net",
    formatKind: "CODE_LIB",
    targetFilePath: "src/lib/blog.ts",
    codeInstruction:
      "- Déclarer l'article selon le schéma de blog du site dans src/lib/blog.ts (ou fichier de données associé).\n- Inclure le slug, le titre, l'extrait (excerpt), la date du jour au format ISO, l'auteur ('Alliance Consultants'), les tags pertinents, et la FAQ structurée.\n- Vérifier que 'npm run build' passe sans erreur.",
  },
];

/**
 * Recherche le profil de blog correspondant à un site.
 * Priorité 1 : correspondance exacte sur le domaine normalisé (évite les faux positifs par sous-chaîne).
 * Priorité 2 : prédicat siteMatcher.
 */
export function findBlogProfile(domain: string, name: string): ExtendedBlogSiteProfile | null {
  const normalized = normalizeDomain(domain);
  // Recherche par domaine exact d'abord
  const exact = SITE_BLOG_PROFILES.find((p) => p.exactDomains?.includes(normalized));
  if (exact) return exact;

  return SITE_BLOG_PROFILES.find((p) => p.siteMatcher(domain, name)) ?? null;
}

/**
 * Résout le profil de blog. Si le site n'est pas répertorié, retourne un profil
 * générique marqué isGeneric: true et repoFullName: "" pour empêcher une publication automatique non contrôlée.
 */
export function resolveBlogProfile(domain: string, name: string): ExtendedBlogSiteProfile {
  const found = findBlogProfile(domain, name);
  if (found) return found;

  const cleanDomain = normalizeDomain(domain);
  return {
    id: `site-${cleanDomain}`,
    name,
    isGeneric: true,
    version: "2026.11-generic",
    siteMatcher: () => true,
    theme: `Contenu d'expertise et actualités du secteur de ${name}`,
    targetAudience: `Clients, prospects et décideurs intéressés par ${domain}`,
    newsQueries: [`actualité ${name}`, `tendances ${cleanDomain}`],
    defaultKeywords: [`guide ${name}`, `solutions ${cleanDomain}`],
    repoFullName: "",
    formatKind: "CODE_LIB",
    targetFilePath: "src/lib/blog.ts",
    codeInstruction:
      "- Créer ou ajouter le nouvel article dans le système de blog du site.\n- Renseigner le titre, slug, date de publication et métadonnées SEO.\n- Vérifier que le build de l'application passe sans erreur.",
  };
}
