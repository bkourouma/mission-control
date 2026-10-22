import type { AuditPageData } from "@/lib/seo/audit/types";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";

/** Maquettes typées du kit Audit (filtres et pages), réutilisables par les tests et les démonstrations. */

/** Filtre simple : Code HTTP >= 400. */
export const FILTER_SIMPLE: FilterGroup = {
  combinator: "and",
  children: [{ field: "statusCode", op: "gte", value: 400 }],
};

/** « Code HTTP >= 400 ET Indexable = oui ». */
export const FILTER_AND: FilterGroup = {
  combinator: "and",
  children: [
    { field: "statusCode", op: "gte", value: 400 },
    { field: "indexable", op: "eq", value: true },
  ],
};

/** Groupe imbriqué : Indexable = oui ET (Titre vide OU Méta description vide). */
export const FILTER_NESTED: FilterGroup = {
  combinator: "and",
  children: [
    { field: "indexable", op: "eq", value: true },
    {
      combinator: "or",
      children: [
        { field: "title", op: "isEmpty" },
        { field: "metaDescription", op: "isEmpty" },
      ],
    },
  ],
};

/** Texte et liste : URL contient « /blog/ » OU Types de données structurées contient « Article ». */
export const FILTER_TEXT_LIST: FilterGroup = {
  combinator: "or",
  children: [
    { field: "url", op: "contains", value: "/blog/" },
    { field: "schemaTypes", op: "contains", value: "Article" },
  ],
};

export const VALID_FILTERS: readonly FilterGroup[] = [FILTER_SIMPLE, FILTER_AND, FILTER_NESTED, FILTER_TEXT_LIST];

/** Filtre invalide : opérateur « supérieur à » sur un champ booléen (valeur brute volontairement hors contrat). */
export const FILTER_INVALID: unknown = {
  combinator: "and",
  children: [{ field: "indexable", op: "gt", value: 1 }],
};

/** Page complète d'exemple. */
export const SAMPLE_PAGE: AuditPageData = {
  url: "https://exemple.test/blog/audit-technique",
  finalUrl: "https://exemple.test/blog/audit-technique",
  statusCode: 200,
  redirectChain: [],
  depth: 2,
  responseMs: 412,
  htmlBytes: 48_213,
  cssBytes: 31_000,
  jsBytes: 215_040,
  imageBytes: 1_572_864,
  contentType: "text/html; charset=utf-8",
  title: "Audit technique : le guide complet",
  titleLength: 34,
  metaDescription: "Comprendre et corriger les problèmes techniques de votre site.",
  metaDescriptionLength: 63,
  h1: "Audit technique",
  h1Count: 1,
  canonical: "https://exemple.test/blog/audit-technique",
  robotsMeta: "index, follow",
  xRobotsTag: null,
  indexable: true,
  blockedByRobots: false,
  hreflang: [
    { lang: "fr", url: "https://exemple.test/blog/audit-technique" },
    { lang: "en", url: "https://exemple.test/en/blog/technical-audit" },
  ],
  lang: "fr",
  internalLinksOut: 24,
  externalLinksOut: 3,
  brokenLinksOut: 0,
  inlinks: 12,
  imagesCount: 6,
  imagesWithoutAlt: 1,
  schemaTypes: ["Article", "BreadcrumbList"],
  mixedContentCount: 0,
  schemaInvalidCount: 0,
  inSitemap: true,
  linkRank: 4.25,
  wordCount: 1280,
  contentHash: "a1b2c3d4e5f6",
  rendered: false,
  fetchError: null,
};

function page(url: string, extra: Partial<AuditPageData>): AuditPageData {
  return { ...SAMPLE_PAGE, url, finalUrl: url, canonical: url, ...extra };
}

/** Une dizaine de pages variées (erreurs, redirections, pages non indexables, contenu pauvre...). */
export const SAMPLE_PAGES: readonly AuditPageData[] = [
  page("https://exemple.test/", { depth: 0, inlinks: 120, title: "Accueil", h1: "Bienvenue", linkRank: 10, wordCount: 600 }),
  SAMPLE_PAGE,
  page("https://exemple.test/produits", { depth: 1, responseMs: 1840, title: null, titleLength: null, h1Count: 0, h1: null }),
  page("https://exemple.test/ancienne-page", {
    statusCode: 301,
    finalUrl: "https://exemple.test/nouvelle-page",
    redirectChain: [{ url: "https://exemple.test/ancienne-page", status: 301 }],
    indexable: false,
    title: null,
    h1: null,
    wordCount: null,
  }),
  page("https://exemple.test/introuvable", { statusCode: 404, indexable: false, title: "Page introuvable", wordCount: 40, inlinks: 3, brokenLinksOut: 1 }),
  page("https://exemple.test/erreur", { statusCode: 500, indexable: false, fetchError: null, responseMs: 5200, title: null, h1: null }),
  page("https://exemple.test/prive", { statusCode: null, blockedByRobots: true, indexable: false, depth: null, responseMs: null, fetchError: "Bloquée par robots.txt", title: null, h1: null }),
  page("https://exemple.test/en/technical-audit", { lang: "en", title: "Technical audit", h1: "Technical audit", inSitemap: false, hreflang: [{ lang: "fr", url: "https://exemple.test/blog/audit-technique" }] }),
  page("https://exemple.test/doublon", { contentHash: "a1b2c3d4e5f6", metaDescription: null, metaDescriptionLength: null, imagesWithoutAlt: 4, schemaTypes: [] }),
  page("https://exemple.test/application", { rendered: true, jsBytes: 4_300_000, mixedContentCount: 2, schemaInvalidCount: 1, redirectChain: [], hreflang: [] }),
];
