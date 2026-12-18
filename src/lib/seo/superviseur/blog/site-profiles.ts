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
  isConfigured?: boolean;
}

export const SITE_BLOG_PROFILES: ExtendedBlogSiteProfile[] = [
  {
    id: "cliniquepro",
    name: "CliniquePro",
    version: "2026.11",
    isGeneric: false,
    isConfigured: true,
    // Le site vit sur cliniquepro.cloud depuis le 18 décembre 2026 ; l'ancien sous-domaine y redirige en 301 et reste un alias.
    exactDomains: ["cliniquepro.cloud", "cliniquepro-web.allianceconsultants.net", "cliniquepro.ci", "cliniquepro.net"],
    siteMatcher: (domain) => {
      const d = normalizeDomain(domain);
      return ["cliniquepro.cloud", "cliniquepro-web.allianceconsultants.net", "cliniquepro.ci", "cliniquepro.net"].includes(d);
    },
    theme: "Logiciel médical de gestion de cliniques, dossiers patients informatisés, facturation tiers-payant assurances et gestion hospitalière",
    targetAudience: "Médecins, directeurs de cliniques privées, gestionnaires de centres médicaux et comptables de santé en Côte d'Ivoire et Afrique",
    newsQueries: [], // veille coupée : actualités hors sujet, site sorti de l'index Google (décembre 2026)
    defaultKeywords: [
      "logiciel gestion clinique médicale Côte d'Ivoire",
      "dossier patient informatisé Afrique",
      "facturation assurance tiers payant clinique",
      "gestion cabinet médical Abidjan",
      "informatisation centre de santé Côte d'Ivoire",
    ],
    repoFullName: "bkourouma/cliniquepro_web_v2",
    formatKind: "CODE_LIB",
    // Le dépôt n'a pas de blog : ses articles sont les « guides » (/guides/<slug>), un tableau `guides: Guide[]` dans src/lib/guides.ts.
    targetFilePath: "src/lib/guides.ts",
    routePrefix: "/guides",
    codeInstruction:
      "- Ajouter UN SEUL guide à la fin du tableau `guides: Guide[]` de src/lib/guides.ts, en copiant la structure des guides existants (type Guide : slug, title, h1, description, published au format YYYY-MM-DD = date du jour, lead, sections avec h2, paragraphs, bullets). Ne modifier aucun autre guide ni aucun autre fichier.\n- Respecter la discipline éditoriale du fichier : aucun concurrent nommé, aucun chiffre ni délai qui ne figure pas dans les sources du site, aucune étude de cas inventée, aucun conseil médical (gestion d'établissement uniquement). Auteur : celui du fichier (GUIDE_AUTHOR).\n- Au moins 4 sections H2 et 600 mots ; relier le guide à une page produit existante par un lien contextuel.\n- S'assurer du bon typage et lancer 'npm run build' pour vérifier.",
  },
  {
    id: "ecoledigitale",
    name: "EcoleDigitale",
    version: "2026.11",
    isGeneric: false,
    isConfigured: true,
    // Le site vit sur ecoledigitale.cloud depuis le 18 décembre 2026 ; l'ancien sous-domaine y redirige en 301 et reste un alias.
    exactDomains: ["ecoledigitale.cloud", "ecoledigitale.allianceconsultants.net", "ecoledigitale.ci", "ecoledigitale.net"],
    siteMatcher: (domain) => {
      const d = normalizeDomain(domain);
      return ["ecoledigitale.cloud", "ecoledigitale.allianceconsultants.net", "ecoledigitale.ci", "ecoledigitale.net"].includes(d);
    },
    theme: "Logiciel de gestion scolaire globale, scolarité, bulletins de notes numériques, communication parents et vie scolaire",
    targetAudience: "Fondateurs d'établissements, proviseurs, censeurs, directeurs des études et comptables d'écoles privées en Côte d'Ivoire et Afrique",
    newsQueries: [], // veille coupée : actualités hors sujet, site sorti de l'index Google (décembre 2026)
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
    isGeneric: false,
    isConfigured: true,
    exactDomains: ["immotopia.cloud", "immotopia.ci", "immotopia.net"],
    siteMatcher: (domain) => {
      const d = normalizeDomain(domain);
      return ["immotopia.cloud", "immotopia.ci", "immotopia.net"].includes(d);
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
    isGeneric: false,
    isConfigured: true,
    exactDomains: ["allianceconsultants.net", "allianceconsultants.ci"],
    siteMatcher: (domain) => {
      const d = normalizeDomain(domain);
      return ["allianceconsultants.net", "allianceconsultants.ci"].includes(d);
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
    // Les articles vivent dans la base du site et se publient depuis /admin : il n'y a aucun fichier à modifier dans le dépôt.
    publishMode: "ADMIN_DB",
    apiPublish: { path: "/api/automation/blog", tokenEnv: "ALLIANCE_BLOG_API_TOKEN" },
    codeInstruction:
      "- Déclarer l'article selon le schéma de blog du site dans src/lib/blog.ts (ou fichier de données associé).\n- Inclure le slug, le titre, l'extrait (excerpt), la date du jour au format ISO, l'auteur ('Alliance Consultants'), les tags pertinents, et la FAQ structurée.\n- Vérifier que 'npm run build' passe sans erreur.",
  },
  {
    id: "immo-annonces",
    name: "ImmoAnnonces",
    version: "2026.12",
    isGeneric: false,
    isConfigured: true,
    exactDomains: ["immo-annonces.fr"],
    siteMatcher: (domain) => normalizeDomain(domain) === "immo-annonces.fr",
    theme: "Petites annonces immobilières en Côte d'Ivoire : louer, acheter ou vendre un bien, prix et quartiers d'Abidjan, démarches, pièges à éviter, rédaction d'annonces",
    targetAudience: "Particuliers, locataires, acheteurs, propriétaires et démarcheurs immobiliers qui cherchent ou publient un bien à Abidjan et en Côte d'Ivoire",
    newsQueries: [
      "immobilier Abidjan loyers",
      "location appartement Abidjan",
      "acheter terrain Côte d'Ivoire",
      "arnaque annonce immobilière Côte d'Ivoire",
    ],
    defaultKeywords: [
      "louer un appartement à Abidjan",
      "acheter un terrain en Côte d'Ivoire",
      "loyer par quartier Abidjan",
      "annonce immobilière Côte d'Ivoire",
      "arnaque location Abidjan",
    ],
    repoFullName: "bkourouma/annoncesweb",
    formatKind: "MDX",
    targetFilePath: "frontend/content/blog/{slug}.mdx",
    routePrefix: "/blog",
    codeInstruction:
      "- Lire docs/BLOG.md du dépôt, puis copier frontend/content/blog/_TEMPLATE-BLOG.mdx en frontend/content/blog/{slug}.mdx (le slug est le nom du fichier : minuscules, chiffres, tirets).\n- Frontmatter : slug, title (60 car. max), description (80 à 160 car.), type: blog, status: draft, publishedAt et updatedAt (\"YYYY-MM-DD\"), author: \"Équipe ImmoAnnonces\", category (même écriture que les articles existants), tags, cover (/blog/covers/{slug}.webp) et coverAlt, seo.keywords, faq (texte simple).\n- Corps en Markdown standard (pas de JSX, pas de H1 : le H1 est le title), liens internes seulement vers des pages ou articles publiés.\n- Ne pas passer à status: published tant que la couverture WebP 1200 x 630 n'est pas déposée dans frontend/public/blog/covers/ ; le dire dans la PR.\n- Aucune loi, procédure ou chiffre non vérifié : lister dans la PR les affirmations factuelles à faire relire.\n- Valider avec npm run build --workspace=frontend puis npm run test:blog --workspace=frontend.",
  },
];

/**
 * Recherche le profil de blog correspondant à un site.
 * Règle stricte : correspondance exacte sur le domaine ou un alias approuvé.
 * Aucune correspondance par sous-chaîne pour interdire qu'un domaine inconnu
 * (ex: cliniquepro.example) reçoive un profil officiel de l'écosystème.
 */
export function findBlogProfile(domain: string, name?: string): ExtendedBlogSiteProfile | null {
  const normalized = normalizeDomain(domain);
  const found = SITE_BLOG_PROFILES.find((p) => p.exactDomains?.includes(normalized) || p.siteMatcher(domain, name ?? ""));
  return found ?? null;
}

/** Retourne le domaine principal et ses alias officiels connus pour un site supervisé (sans doublon). */
export function domainAliasesFor(domain: string): string[] {
  const normalized = normalizeDomain(domain);
  if (!normalized) return [];
  const profile = SITE_BLOG_PROFILES.find((p) => p.exactDomains?.includes(normalized));
  if (!profile?.exactDomains?.length) return [normalized];
  return [...new Set([normalized, ...profile.exactDomains.map(normalizeDomain).filter(Boolean)])];
}

/**
 * Domaine en vigueur d'un site supervisé : le premier de la liste de son profil. Un ancien domaine (qui redirige vers le nouveau)
 * et le nouveau donnent donc la même valeur, ce qui permet de reconnaître une même page avant et après un changement de domaine.
 * Un domaine inconnu est rendu tel quel, normalisé.
 */
export function domainePrincipal(domain: string): string {
  const normalized = normalizeDomain(domain);
  const profile = SITE_BLOG_PROFILES.find((p) => p.exactDomains?.includes(normalized));
  return profile?.exactDomains?.[0] ?? normalized;
}

/**
 * Résout le profil de blog. Si le site n'est pas répertorié avec un domaine approuvé,
 * retourne un profil générique « profil à configurer » avec repoFullName: ""
 * pour interdire toute publication automatique non contrôlée.
 */
export function resolveBlogProfile(domain: string, name?: string): ExtendedBlogSiteProfile {
  const fallbackName = name ?? normalizeDomain(domain);
  const found = findBlogProfile(domain, fallbackName);
  if (found) return { ...found, isGeneric: false };

  const cleanDomain = normalizeDomain(domain);
  return {
    id: `unconfigured-${cleanDomain}`,
    name: fallbackName,
    isGeneric: true,
    isConfigured: false,
    version: "2026.11-unconfigured",
    siteMatcher: () => false,
    theme: `Profil éditorial à configurer pour ${name}`,
    targetAudience: `Non configuré (profil à configurer pour ${cleanDomain})`,
    newsQueries: [],
    defaultKeywords: [],
    repoFullName: "", // Bloque toute publication
    formatKind: "CODE_LIB",
    targetFilePath: "",
    codeInstruction:
      "Profil à configurer : la publication automatique est désactivée. Veuillez configurer le profil éditorial et associer un dépôt approuvé.",
  };
}
