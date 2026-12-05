/**
 * Catalogue du site de démonstration « Démo Immobilier » (agence immobilière fictive à Abidjan) : identifiants stables,
 * pages, requêtes Search Console, mots-clés suivis et concurrents. Toutes les familles de données s'appuient sur ce
 * catalogue : une page en 404 de l'audit est aussi la cible de backlinks cassés, une requête cannibalisée dans Search
 * Console l'est aussi dans les relevés de positions, etc.
 * PUR : aucun accès à la base ni au réseau. Domaines en « .example » (réservés, jamais résolus).
 */

/** Marqueurs stables : tout ce que le script crée se retrouve à partir de ces identifiants et domaines. */
export const DEMO = {
  folderId: "cseodemodossier000000001",
  folderName: "Démonstration",
  richId: "cseodemoimmobilier000001",
  richName: "Démo Immobilier",
  richDomain: "demo-immobilier.example",
  emptyId: "cseodemovide000000000001",
  emptyName: "Démo Vide",
  emptyDomain: "demo-vide.example",
} as const;

export const DEMO_DOMAINS = [DEMO.richDomain, DEMO.emptyDomain] as const;
export const DEMO_SITE_IDS = [DEMO.richId, DEMO.emptyId] as const;

export const BASE_URL = `https://${DEMO.richDomain}`;
export const urlOf = (path: string): string => (path === "/" ? `${BASE_URL}/` : `${BASE_URL}${path}`);

/** Code de lieu DataForSEO de la Côte d'Ivoire (COUNTRY_LOCATION_CODES.ci). */
export const LOCATION_CI = 2384;
/** Code de lieu DataForSEO de la ville d'Abidjan (« Abidjan,Lagunes,Ivory Coast », repris de src/lib/dataforseo/core.test.ts). */
export const LOCATION_ABIDJAN = 1003596;
export const LANGUAGE = "fr";

/** Termes de marque (Site.brandTerms), en minuscules. */
export const BRAND_TERMS = ["demo immobilier", "demo-immobilier"] as const;

// ─────────────────────────────────────────────────────────────
// Pages du site
// ─────────────────────────────────────────────────────────────

export type PageKind = "home" | "category" | "listing" | "district" | "blog" | "service" | "static" | "error" | "redirect";

export interface PageDef {
  path: string;
  kind: PageKind;
  title: string | null;
  h1: string | null;
  description: string | null;
  words: number;
  /** Code HTTP au dernier audit (200 par défaut). */
  status?: number;
  /** Code HTTP à l'audit précédent, s'il diffère (page cassée entre les deux audits). */
  previousStatus?: number;
  /** Page absente de l'audit précédent (publiée entre les deux). */
  newInLastAudit?: boolean;
  /** Cible d'une redirection. */
  redirectTo?: string;
  /** Pages vers lesquelles celle-ci pointe (chemins). */
  links: string[];
}

const QUARTIERS = ["Cocody", "Marcory", "Plateau", "Riviera", "Yopougon", "Bingerville", "Angré", "Zone 4"] as const;
const slug = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

const LISTING_TYPES = [
  { label: "Appartement 3 pièces", mode: "à louer", category: "/location" },
  { label: "Villa 5 pièces", mode: "à vendre", category: "/vente" },
  { label: "Studio meublé", mode: "à louer", category: "/location" },
  { label: "Duplex 4 pièces", mode: "à louer", category: "/location" },
  { label: "Terrain de 500 m²", mode: "à vendre", category: "/terrains" },
  { label: "Bureau de 120 m²", mode: "à louer", category: "/bureaux-commerces" },
] as const;

/** 30 annonces /annonces/ref-1001 … ref-1030. */
function listings(): PageDef[] {
  const out: PageDef[] = [];
  for (let i = 0; i < 30; i++) {
    const ref = 1001 + i;
    const type = LISTING_TYPES[i % LISTING_TYPES.length]!;
    const quartier = QUARTIERS[(i * 3) % QUARTIERS.length]!;
    const title = `${type.label} ${type.mode} à ${quartier} – Réf. ${ref} | Démo Immobilier`;
    // Chaîne d'annonces de plus en plus profondes : 1026 → 1027 → 1028 → 1029 (chacune liée seulement par la précédente).
    const deepNext = ref >= 1026 && ref <= 1028 ? [`/annonces/ref-${ref + 1}`] : [];
    out.push({
      path: `/annonces/ref-${ref}`,
      kind: "listing",
      title,
      h1: `${type.label} ${type.mode} à ${quartier}`,
      // Méta-descriptions manquantes sur six annonces (et sur onze à l'audit précédent, voir audit.ts).
      description: ref >= 1020 && ref <= 1025 ? null : `${type.label} ${type.mode} à ${quartier}, Abidjan. Visite sur rendez-vous, dossier simple, photos et plan détaillés.`,
      words: 110 + ((i * 37) % 160),
      links: ["/", type.category, `/quartiers/${slug(quartier)}`, "/contact", ...deepNext],
    });
  }
  // Doublon exact de l'annonce 1012 (même contenu, même titre, URL différente).
  const original = out.find((p) => p.path === "/annonces/ref-1012")!;
  out.push({ ...original, path: "/annonces/ref-1012-bis", links: [...original.links] });
  return out;
}

const DISTRICT_PATHS = QUARTIERS.map((q) => `/quartiers/${slug(q)}`);

const BLOG: { path: string; title: string; words: number; links?: string[]; newInLastAudit?: boolean }[] = [
  { path: "/blog/prix-loyer-abidjan-2026", title: "Prix des loyers à Abidjan en 2026 : le guide par quartier", words: 2150 },
  { path: "/blog/acheter-terrain-abidjan-guide", title: "Acheter un terrain à Abidjan : le guide complet", words: 1840, links: ["/vente/terrain-bingerville", "/blog/acd-titre-foncier-explication"] },
  { path: "/blog/frais-agence-immobiliere-cote-divoire", title: "Frais d'agence immobilière en Côte d'Ivoire : qui paie quoi ?", words: 1250 },
  { path: "/blog/acd-titre-foncier-explication", title: "ACD et titre foncier : comprendre la différence", words: 1620 },
  { path: "/blog/quartiers-ou-habiter-abidjan", title: "Dans quel quartier habiter à Abidjan ?", words: 1980, links: DISTRICT_PATHS.slice(0, 5) },
  {
    path: "/blog/investir-immobilier-abidjan",
    title: "Investir dans l'immobilier à Abidjan en 2026 : rendement, quartiers porteurs, fiscalité et pièges à éviter",
    words: 2400,
  },
  { path: "/blog/bail-habitation-cote-divoire", title: "Le bail d'habitation en Côte d'Ivoire : ce que dit la loi", words: 1400, links: ["/blog/caution-loyer-abidjan", "/blog/ancien-article-2023"] },
  { path: "/blog/caution-loyer-abidjan", title: "Caution et avance de loyer à Abidjan : les règles", words: 980, links: ["/blog/prix-loyers-abidjan"] },
  { path: "/blog/credit-immobilier-cote-divoire", title: "Crédit immobilier en Côte d'Ivoire : taux et conditions", words: 1500 },
  { path: "/blog/louer-appartement-meuble-abidjan", title: "Louer un appartement meublé à Abidjan : prix et conseils", words: 1350, newInLastAudit: true },
  { path: "/blog/demenager-a-abidjan", title: "Déménager à Abidjan : la liste des démarches", words: 870 },
  { path: "/blog/visiter-un-logement-checklist", title: "Visiter un logement : la check-list", words: 640, links: ["/annonces/ref-0999"] },
];

export const SPEED_PATHS = ["/", "/location", "/location/appartement-cocody", "/blog/prix-loyer-abidjan-2026"] as const;

function buildPages(): PageDef[] {
  const pages: PageDef[] = [];
  const add = (p: Omit<PageDef, "description" | "h1"> & { description?: string | null; h1?: string | null }) =>
    pages.push({ description: `${p.title ?? "Démo Immobilier"} — agence immobilière à Abidjan : location, vente, gestion locative.`, h1: p.title, ...p });

  add({
    path: "/",
    kind: "home",
    title: "Démo Immobilier – Agence immobilière à Abidjan : location et vente",
    words: 780,
    links: ["/location", "/vente", "/terrains", "/bureaux-commerces", "/quartiers/cocody", "/quartiers/marcory", "/quartiers/plateau", "/blog", "/services/gestion-locative", "/services/estimation", "/a-propos", "/contact", "/faq", "/tarifs", "/nos-services"],
  });
  // Catégories
  add({ path: "/location", kind: "category", title: "Location d'appartements et de villas à Abidjan", words: 520, links: ["/", "/location/appartement-cocody", "/location/appartement-marcory", "/location/appartement-plateau", "/location/villa-riviera", "/location/studio-yopougon", "/location/appartement-meuble-zone-4", "/location/villa-bingerville", "/location/duplex-angre", "/location/appartement-treichville", "/annonces/ref-1001", "/annonces/ref-1003", "/annonces/ref-1004"] });
  add({ path: "/vente", kind: "category", title: "Maisons et villas à vendre à Abidjan", words: 480, links: ["/", "/vente/villa-cocody", "/vente/appartement-marcory", "/vente/maison-yopougon", "/vente/terrain-bingerville", "/annonces/ref-1002", "/annonces/ref-1008"] });
  add({ path: "/terrains", kind: "category", title: "Terrains à vendre à Abidjan et environs", words: 430, links: ["/", "/vente/terrain-bingerville", "/annonces/ref-1005", "/annonces/ref-1011", "/blog/acheter-terrain-abidjan-guide"] });
  add({ path: "/bureaux-commerces", kind: "category", title: "Bureaux et commerces à louer au Plateau", words: 390, links: ["/", "/annonces/ref-1006", "/annonces/ref-1012", "/annonces/ref-1012-bis"] });
  // Pages de location et de vente
  const rent: [string, string, number][] = [
    ["/location/appartement-cocody", "Appartement à louer à Cocody", 940],
    ["/location/appartement-marcory", "Appartement à louer à Marcory", 760],
    ["/location/appartement-plateau", "Appartement à louer au Plateau", 690],
    ["/location/villa-riviera", "Villa à louer à la Riviera", 720],
    ["/location/studio-yopougon", "Studio à louer à Yopougon", 610],
    ["/location/appartement-meuble-zone-4", "Appartement meublé à louer en Zone 4", 820],
    ["/location/villa-bingerville", "Maison et villa à louer à Bingerville", 540],
    ["/location/duplex-angre", "Duplex à louer à Angré", 580],
  ];
  for (const [path, title, words] of rent) add({ path, kind: "category", title, words, links: ["/", "/location", "/contact", "/annonces/ref-1007", "/annonces/ref-1009", "/annonces/ref-1010", "/annonces/ref-1013", "/annonces/ref-1015"] });
  const sale: [string, string, number][] = [
    ["/vente/villa-cocody", "Villa à vendre à Cocody", 870],
    ["/vente/appartement-marcory", "Appartement à vendre à Marcory", 640],
    ["/vente/maison-yopougon", "Maison à vendre à Yopougon", 590],
    ["/vente/terrain-bingerville", "Terrain à vendre à Bingerville", 1050],
  ];
  for (const [path, title, words] of sale) add({ path, kind: "category", title, words, links: ["/", "/vente", "/contact", "/annonces/ref-1014", "/annonces/ref-1016", "/annonces/ref-1017", "/annonces/ref-1018", "/annonces/ref-1019"] });
  // Quartiers (riviera et angré presque identiques : quasi-doublons)
  for (const q of QUARTIERS) {
    const path = `/quartiers/${slug(q)}`;
    add({ path, kind: "district", title: `Immobilier à ${q} : prix, annonces et vie de quartier`, words: q === "Angré" || q === "Riviera" ? 690 : 520 + q.length * 11, links: ["/", "/location", "/vente", "/annonces/ref-1020", "/annonces/ref-1021", "/annonces/ref-1022", "/annonces/ref-1023", "/annonces/ref-1024", "/annonces/ref-1025", "/annonces/ref-1026"] });
  }
  // Blog
  add({ path: "/blog", kind: "category", title: "Le blog de l'immobilier à Abidjan", words: 350, links: ["/", ...BLOG.map((b) => b.path)] });
  for (const b of BLOG) add({ path: b.path, kind: "blog", title: b.title, words: b.words, newInLastAudit: b.newInLastAudit, links: ["/", "/blog", "/contact", ...(b.links ?? [])] });
  // Services et pages fixes
  add({ path: "/services/gestion-locative", kind: "service", title: "Gestion locative à Abidjan", words: 820, links: ["/", "/contact", "/tarifs"] });
  add({ path: "/services/estimation", kind: "service", title: "Estimation gratuite de votre bien à Abidjan", words: 540, links: ["/", "/contact"] });
  add({ path: "/services/syndic", kind: "service", title: "Syndic de copropriété à Abidjan", words: 610, links: ["/", "/contact", "/location/appartement-treichville"] });
  add({ path: "/tarifs", kind: "service", title: "Nos tarifs : honoraires et frais d'agence", words: 450, links: ["/", "/contact", "/services/gestion-locative"] });
  add({ path: "/faq", kind: "static", title: "Questions fréquentes", words: 1200, links: ["/", "/contact", "/tarifs"] });
  add({ path: "/a-propos", kind: "static", title: "Qui sommes-nous ? L'agence Démo Immobilier", words: 640, links: ["/", "/equipe", "/contact"] });
  add({ path: "/equipe", kind: "static", title: "Notre équipe", h1: null, words: 380, links: ["/", "/a-propos"] });
  add({ path: "/contact", kind: "static", title: "Contactez l'agence", words: 85, links: ["/", "/mentions-legales", "/politique-confidentialite"] });
  add({ path: "/mentions-legales", kind: "static", title: null, h1: "Mentions légales", description: null, words: 520, links: ["/"] });
  add({ path: "/politique-confidentialite", kind: "static", title: "Politique de confidentialité", words: 1350, links: ["/"] });
  // Pages en erreur et redirections
  pages.push({ path: "/annonces/ref-0999", kind: "error", title: "Page introuvable", h1: "Page introuvable", description: null, words: 40, status: 404, links: ["/"] });
  pages.push({ path: "/blog/ancien-article-2023", kind: "error", title: "Page introuvable", h1: "Page introuvable", description: null, words: 40, status: 404, previousStatus: 200, links: ["/"] });
  pages.push({ path: "/location/appartement-treichville", kind: "error", title: "Page introuvable", h1: "Page introuvable", description: null, words: 40, status: 404, previousStatus: 200, links: ["/"] });
  pages.push({ path: "/nos-services", kind: "redirect", title: null, h1: null, description: null, words: 0, status: 301, redirectTo: "/services/gestion-locative", links: [] });
  pages.push({ path: "/blog/prix-loyers-abidjan", kind: "redirect", title: null, h1: null, description: null, words: 0, status: 301, redirectTo: "/blog/prix-loyer-abidjan-2026", links: [] });
  pages.push({ path: "/vente/villas", kind: "redirect", title: null, h1: null, description: null, words: 0, status: 302, redirectTo: "/vente", links: [] });
  pages.push(...listings());
  return pages;
}

export const PAGES: readonly PageDef[] = buildPages();

/** Pages qui renvoient des liens cassés (404) : cibles de backlinks perdus et d'alertes. */
export const ERROR_PATHS = PAGES.filter((p) => p.status === 404).map((p) => p.path);

// ─────────────────────────────────────────────────────────────
// Requêtes Search Console
// ─────────────────────────────────────────────────────────────

export interface QueryDef {
  query: string;
  /** Pages qui reçoivent les impressions (deux pages = cannibalisation). */
  pages: string[];
  /** Impressions quotidiennes de référence (tous appareils et pays, aujourd'hui). */
  impressions: number;
  /** Position moyenne de référence aujourd'hui. */
  position: number;
  brand?: boolean;
  /** Page en net déclin sur 90 jours. */
  declining?: boolean;
  /** Bien classée mais sans aucun clic (réponse donnée directement dans la page de résultats). */
  zeroClick?: boolean;
  /** Première apparition (jours avant aujourd'hui) pour une page récente. */
  sinceDaysAgo?: number;
}

export const QUERIES: readonly QueryDef[] = [
  { query: "demo immobilier", pages: ["/"], impressions: 45, position: 1.1, brand: true },
  { query: "demo immobilier abidjan", pages: ["/"], impressions: 12, position: 1.3, brand: true },
  { query: "agence demo immobilier", pages: ["/a-propos"], impressions: 5, position: 1.6, brand: true },
  { query: "appartement à louer cocody", pages: ["/location/appartement-cocody", "/quartiers/cocody"], impressions: 160, position: 7.5 },
  { query: "terrain à vendre bingerville", pages: ["/vente/terrain-bingerville", "/blog/acheter-terrain-abidjan-guide"], impressions: 90, position: 9.2 },
  { query: "location appartement abidjan", pages: ["/location"], impressions: 300, position: 12.4 },
  { query: "villa à vendre cocody", pages: ["/vente/villa-cocody"], impressions: 70, position: 6.2 },
  { query: "studio à louer yopougon", pages: ["/location/studio-yopougon"], impressions: 85, position: 5.8, declining: true },
  { query: "prix loyer abidjan", pages: ["/blog/prix-loyer-abidjan-2026"], impressions: 220, position: 4.6 },
  { query: "frais d'agence immobilière côte d'ivoire", pages: ["/blog/frais-agence-immobiliere-cote-divoire"], impressions: 60, position: 6.5, declining: true },
  { query: "maison à vendre yopougon", pages: ["/vente/maison-yopougon"], impressions: 50, position: 8.9, declining: true },
  { query: "acd c'est quoi", pages: ["/blog/acd-titre-foncier-explication"], impressions: 140, position: 2.2, zeroClick: true },
  { query: "titre foncier côte d'ivoire", pages: ["/blog/acd-titre-foncier-explication"], impressions: 60, position: 2.8, zeroClick: true },
  { query: "appartement meublé abidjan", pages: ["/location/appartement-meuble-zone-4"], impressions: 120, position: 11 },
  { query: "quartier où habiter abidjan", pages: ["/blog/quartiers-ou-habiter-abidjan"], impressions: 75, position: 5.1 },
  { query: "investir immobilier abidjan", pages: ["/blog/investir-immobilier-abidjan"], impressions: 55, position: 14.2 },
  { query: "bail d'habitation côte d'ivoire", pages: ["/blog/bail-habitation-cote-divoire"], impressions: 45, position: 9.8 },
  { query: "caution loyer abidjan", pages: ["/blog/caution-loyer-abidjan"], impressions: 35, position: 7.7 },
  { query: "gestion locative abidjan", pages: ["/services/gestion-locative"], impressions: 40, position: 13.5 },
  { query: "estimation maison abidjan", pages: ["/services/estimation"], impressions: 30, position: 16.3 },
  { query: "syndic de copropriété abidjan", pages: ["/services/syndic"], impressions: 25, position: 18.7 },
  { query: "appartement à louer marcory", pages: ["/location/appartement-marcory"], impressions: 65, position: 8.1 },
  { query: "appartement plateau abidjan", pages: ["/location/appartement-plateau"], impressions: 40, position: 10.6 },
  { query: "villa à louer riviera", pages: ["/location/villa-riviera"], impressions: 55, position: 6.9 },
  { query: "duplex à louer angré", pages: ["/location/duplex-angre"], impressions: 30, position: 9.3 },
  { query: "crédit immobilier côte d'ivoire", pages: ["/blog/credit-immobilier-cote-divoire"], impressions: 90, position: 19.5 },
  { query: "agence immobilière abidjan", pages: ["/"], impressions: 150, position: 15.8 },
  { query: "maison à louer bingerville", pages: ["/location/villa-bingerville"], impressions: 25, position: 12.2 },
  { query: "terrain à vendre abidjan", pages: ["/terrains"], impressions: 110, position: 17.4 },
  { query: "bureau à louer plateau", pages: ["/bureaux-commerces"], impressions: 20, position: 11.9 },
  { query: "location appartement meublé cocody", pages: ["/location/appartement-cocody"], impressions: 30, position: 13 },
  { query: "louer appartement meublé abidjan", pages: ["/blog/louer-appartement-meuble-abidjan"], impressions: 40, position: 9.4, sinceDaysAgo: 60 },
];

/** Page dont la position s'améliore après l'action « DONE » mesurée par SeoOutcome (voir pilotage.ts). */
export const BOOSTED_PAGE = "/blog/prix-loyer-abidjan-2026";
/** Jour (avant aujourd'hui) où la mise à jour de cette page a été appliquée. */
export const BOOST_APPLIED_DAYS_AGO = 34;
/** Jour (avant aujourd'hui) de la baisse nette de trafic (anomalie) : panne d'hébergement annotée. */
export const ANOMALY_DAYS_AGO = 4;

// ─────────────────────────────────────────────────────────────
// Mots-clés suivis (25)
// ─────────────────────────────────────────────────────────────

export interface KeywordDef {
  query: string;
  /** Page cible (chemin) ; null = page à créer. */
  page: string | null;
  tags: string[];
  /** Ville (lieu propre au mot-clé). */
  city?: boolean;
  /** Volume inconnu : `null` = ligne de métrique avec volume nul, `"absent"` = aucune ligne. */
  noVolume?: "null" | "absent";
  volume?: number;
  difficulty?: number;
  intent?: "informational" | "navigational" | "commercial" | "transactional";
  /** Position mobile actuelle si le mot-clé n'a pas de requête Search Console (null = non classé). */
  position?: number | null;
}

export const KEYWORDS: readonly KeywordDef[] = [
  { query: "demo immobilier", page: "/", tags: ["marque"], volume: 90, difficulty: 3, intent: "navigational" },
  { query: "appartement à louer cocody", page: "/location/appartement-cocody", tags: ["location", "prioritaire"], volume: 1900, difficulty: 34, intent: "transactional" },
  { query: "terrain à vendre bingerville", page: "/vente/terrain-bingerville", tags: ["vente", "prioritaire"], volume: 880, difficulty: 29, intent: "transactional" },
  { query: "location appartement abidjan", page: "/location", tags: ["location", "prioritaire"], volume: 4400, difficulty: 47, intent: "transactional" },
  { query: "villa à vendre cocody", page: "/vente/villa-cocody", tags: ["vente"], volume: 720, difficulty: 31, intent: "transactional" },
  { query: "studio à louer yopougon", page: "/location/studio-yopougon", tags: ["location"], volume: 1000, difficulty: 22, intent: "transactional" },
  { query: "prix loyer abidjan", page: "/blog/prix-loyer-abidjan-2026", tags: ["blog", "prioritaire"], volume: 2400, difficulty: 26, intent: "informational" },
  { query: "frais d'agence immobilière côte d'ivoire", page: "/blog/frais-agence-immobiliere-cote-divoire", tags: ["blog"], volume: 590, difficulty: 18, intent: "informational" },
  { query: "maison à vendre yopougon", page: "/vente/maison-yopougon", tags: ["vente"], volume: 480, difficulty: 24, intent: "transactional" },
  { query: "acd c'est quoi", page: "/blog/acd-titre-foncier-explication", tags: ["blog"], volume: 1300, difficulty: 15, intent: "informational" },
  { query: "appartement meublé abidjan", page: "/location/appartement-meuble-zone-4", tags: ["location"], volume: 1600, difficulty: 38, intent: "commercial" },
  { query: "quartier où habiter abidjan", page: "/blog/quartiers-ou-habiter-abidjan", tags: ["blog"], volume: 320, difficulty: 12, intent: "informational" },
  { query: "investir immobilier abidjan", page: "/blog/investir-immobilier-abidjan", tags: ["blog"], noVolume: "null", difficulty: 41, intent: "informational" },
  { query: "gestion locative abidjan", page: "/services/gestion-locative", tags: ["services", "prioritaire"], volume: 260, difficulty: 21, intent: "commercial" },
  { query: "estimation maison abidjan", page: "/services/estimation", tags: ["services"], noVolume: "absent", intent: "commercial" },
  { query: "syndic de copropriété abidjan", page: "/services/syndic", tags: ["services"], volume: 140, difficulty: 16, intent: "commercial" },
  { query: "villa à louer riviera", page: "/location/villa-riviera", tags: ["location"], volume: 590, difficulty: 27, intent: "transactional" },
  { query: "crédit immobilier côte d'ivoire", page: "/blog/credit-immobilier-cote-divoire", tags: ["blog"], volume: 1000, difficulty: 52, intent: "informational" },
  { query: "agence immobilière abidjan", page: "/", tags: ["prioritaire"], volume: 2900, difficulty: 44, intent: "commercial" },
  { query: "terrain à vendre abidjan", page: "/terrains", tags: ["vente"], volume: 2400, difficulty: 49, intent: "transactional" },
  { query: "appartement à louer angré", page: null, tags: ["location"], noVolume: "null", intent: "transactional", position: 34 },
  { query: "programme immobilier neuf abidjan", page: null, tags: ["vente"], volume: 390, difficulty: 36, intent: "commercial", position: null },
  { query: "agence immobilière", page: "/", tags: ["local", "prioritaire"], city: true, volume: 1600, difficulty: 39, intent: "commercial", position: 9 },
  { query: "appartement à louer", page: "/location", tags: ["local", "location"], city: true, volume: 5400, difficulty: 55, intent: "transactional", position: 23 },
  { query: "terrain à vendre", page: "/terrains", tags: ["local", "vente"], city: true, volume: 3600, difficulty: 51, intent: "transactional", position: 41 },
];

/** Questions « Autres questions posées » par mot-clé (mots-clés dont la page de résultats en affiche). */
export const PAA: Readonly<Record<string, readonly string[]>> = {
  "prix loyer abidjan": ["Quel est le prix moyen d'un loyer à Abidjan ?", "Quel quartier est le moins cher à Abidjan ?", "Combien coûte un studio à Cocody ?", "Combien de mois de caution à Abidjan ?"],
  "acd c'est quoi": ["Quelle est la différence entre ACD et titre foncier ?", "Combien coûte un ACD en Côte d'Ivoire ?", "Combien de temps pour obtenir un ACD ?"],
  "frais d'agence immobilière côte d'ivoire": ["Qui paie les frais d'agence en Côte d'Ivoire ?", "Combien prend une agence immobilière à Abidjan ?", "Les frais d'agence sont-ils remboursables ?"],
  "location appartement abidjan": ["Comment trouver un appartement à Abidjan ?", "Quel budget pour vivre à Abidjan ?", "Quels documents pour louer un appartement ?"],
  "terrain à vendre bingerville": ["Bingerville est-il un bon investissement ?", "Quel est le prix du m² à Bingerville ?", "Comment vérifier un terrain avant achat ?"],
  "crédit immobilier côte d'ivoire": ["Quelle banque pour un crédit immobilier en Côte d'Ivoire ?", "Quel apport pour un crédit immobilier ?"],
  "agence immobilière abidjan": ["Comment choisir une agence immobilière à Abidjan ?", "Une agence immobilière est-elle obligatoire ?"],
};

// ─────────────────────────────────────────────────────────────
// Concurrents
// ─────────────────────────────────────────────────────────────

export interface CompetitorDef {
  domain: string;
  name: string;
  /** Sitemap suivi ; null = introuvable. */
  sitemap: boolean;
  /** Trafic organique mensuel estimé aujourd'hui. */
  traffic: number;
  keywords: number;
  authority: number;
  referringDomains: number;
}

export const COMPETITORS: readonly CompetitorDef[] = [
  { domain: "abidjan-habitat.example", name: "Abidjan Habitat", sitemap: true, traffic: 14800, keywords: 1320, authority: 34, referringDomains: 410 },
  { domain: "ivoire-logement.example", name: "Ivoire Logement", sitemap: true, traffic: 9100, keywords: 860, authority: 27, referringDomains: 230 },
  { domain: "cocody-immo.example", name: "Cocody Immo", sitemap: false, traffic: 3200, keywords: 340, authority: 19, referringDomains: 95 },
];

/** Sites tiers qui complètent les pages de résultats (domaines fictifs ou génériques). */
export const SERP_FILLERS = [
  "facebook.com",
  "jumia-house.example",
  "annonces-ci.example",
  "expat-abidjan.example",
  "immo-plateau.example",
  "wikipedia.org",
  "youtube.com",
  "lemonde-afrique.example",
  "seloger-ci.example",
  "logement-ivoire.example",
  "agence-lagune.example",
  "maisons-ci.example",
  "guide-abidjan.example",
  "banque-habitat.example",
  "notaires-ci.example",
  "forum-immo.example",
  "petites-annonces.example",
  "ivoire-actu.example",
  "pinterest.com",
  "linkedin.com",
];

export const slugify = slug;
