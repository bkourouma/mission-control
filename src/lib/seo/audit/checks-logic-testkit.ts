/**
 * Fabriques de test des contrôles : une page saine, un environnement sain, des faits de site sains.
 * Un test part du cas sain, y change ce qu'il veut tester, et vérifie que le contrôle se déclenche (ou non).
 * Ne pas importer hors des fichiers de test.
 */
import {
  EMPTY_LINK_FACTS,
  type CheckParams,
  type PageCheckEnv,
  type PageRow,
  type SiteCheckEnv,
  type TargetPage,
} from "./checks-logic-types";
import { AUDIT_CHECKS } from "./checks-catalog";
import type { AuditSiteFactsExtended } from "./site-facts";

/** Une page saine, indexable, en HTTPS, sans le moindre problème (aucun contrôle de page ne doit la signaler). */
export function makePage(over: Partial<PageRow> = {}): PageRow {
  const url = over.url ?? "https://exemple.com/page";
  return {
    id: 1,
    url,
    finalUrl: null,
    statusCode: 200,
    redirectChain: [],
    depth: 1,
    responseMs: 300,
    htmlBytes: 50_000,
    cssBytes: 20_000,
    jsBytes: 100_000,
    imageBytes: 200_000,
    contentType: "text/html; charset=utf-8",
    title: "Un titre de page tout à fait correct et lisible",
    titleLength: 47,
    metaDescription: "Une description de page suffisamment longue pour être utile aux internautes dans les résultats de recherche.",
    metaDescriptionLength: 110,
    h1: "Un titre principal",
    h1Count: 1,
    canonical: url,
    robotsMeta: null,
    xRobotsTag: null,
    indexable: true,
    blockedByRobots: false,
    hreflang: [],
    lang: "fr",
    internalLinksOut: 10,
    externalLinksOut: 2,
    brokenLinksOut: 0,
    inlinks: 5,
    imagesCount: 5,
    imagesWithoutAlt: 0,
    schemaTypes: ["Article"],
    mixedContentCount: 0,
    schemaInvalidCount: 0,
    inSitemap: true,
    linkRank: 50,
    wordCount: 800,
    contentHash: "hash-" + url,
    rendered: false,
    fetchError: null,
    ...over,
  };
}

/** Un environnement sain : site en HTTPS avec sitemap et robots.txt, aucun lien en défaut, aucun doublon, aucune mesure PageSpeed. */
export function makeEnv(over: Partial<Omit<PageCheckEnv, "site" | "links" | "duplicates" | "targets">> & {
  site?: Partial<PageCheckEnv["site"]>;
  links?: Partial<PageCheckEnv["links"]>;
  duplicates?: Partial<PageCheckEnv["duplicates"]>;
  targets?: TargetPage[] | ReadonlyMap<string, TargetPage>;
} = {}): PageCheckEnv {
  const targets = over.targets instanceof Map ? over.targets : new Map((Array.isArray(over.targets) ? over.targets : []).map((t) => [t.url, t]));
  return {
    site: { isHttps: true, hasSitemap: true, hasRobotsTxt: true, linksTruncated: false, followLinks: true, ...over.site },
    links: { ...EMPTY_LINK_FACTS, ...over.links },
    targets,
    duplicates: { title: 1, description: 1, h1: 1, content: 1, ...over.duplicates },
    speed: over.speed ?? null,
    ...(over.nearDuplicate !== undefined ? { nearDuplicate: over.nearDuplicate } : {}),
  };
}

/** Une page cible saine (200, indexable, canonique sur elle-même). */
export function makeTarget(url: string, over: Partial<TargetPage> = {}): TargetPage {
  return { url, finalUrl: null, statusCode: 200, redirectChain: [], canonical: url, robotsMeta: null, xRobotsTag: null, indexable: true, hreflang: [], contentType: "text/html", blockedByRobots: false, fetchError: null, ...over };
}

/** Des faits de site sains : robots.txt valide avec sitemap déclaré, sitemap lu, HTTPS et certificat valides pour longtemps. */
export function makeFacts(over: Partial<AuditSiteFactsExtended> = {}): AuditSiteFactsExtended {
  return {
    scopeDomain: "exemple.com",
    robotsTxt: { present: true, valid: true, text: "User-agent: *\nDisallow: /admin/\nSitemap: https://exemple.com/sitemap.xml\n" },
    sitemaps: [{ url: "https://exemple.com/sitemap.xml", found: true, urlCount: 10 }],
    httpRedirectsToHttps: true,
    certificate: { valid: true, validUntil: new Date(Date.now() + 200 * 86_400_000) },
    ...over,
  };
}

export function makeSiteEnv(over: Partial<Omit<SiteCheckEnv, "site" | "stats">> & { site?: Partial<SiteCheckEnv["site"]>; stats?: Partial<SiteCheckEnv["stats"]> } = {}): SiteCheckEnv {
  return {
    site: { isHttps: true, hasSitemap: true, hasRobotsTxt: true, linksTruncated: false, followLinks: true, ...over.site },
    stats: { pagesCrawled: 10, distinctLangs: ["fr"], pagesWithHreflang: 0, pagesWithOrganizationSchema: 1, ...over.stats },
    now: over.now ?? new Date(),
    ...(over.gscUnseen !== undefined ? { gscUnseen: over.gscUnseen } : {}),
    ...(over.security !== undefined ? { security: over.security } : {}),
  };
}

/** Seuils par défaut du catalogue pour un contrôle (les contrôles reçoivent toujours ces seuils, sauf test explicite). */
export function defaultParams(checkId: string): CheckParams {
  return { ...(AUDIT_CHECKS.find((c) => c.id === checkId)?.params ?? {}) };
}
