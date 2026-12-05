/**
 * Chargeurs SQL du moteur de contrôles : ils préparent, par lots et en requêtes groupées, ce que les contrôles PURS
 * attendent (checks-logic-types.ts). Rien ne charge toutes les pages ni tous les liens en mémoire (10 000 pages, ~1 M de liens) :
 * les pages se lisent par curseur, les liens se comptent par groupBy, et seules les valeurs en double sont gardées en mémoire.
 * Requêtes Prisma uniquement, aucun SQL brut.
 */
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { decodeAuditPage } from "./checks-logic-codec";
import { isGenericAnchor } from "./checks-logic-pages-b";
import { isCanonicalElsewhere } from "./checks-logic-pages-c";
import { RESPONSE_TIME_BANDS } from "./checks-logic-pages-a";
import { isHtmlPage, isHttpsUrl, isIndexableHtmlPage, isNoindex, primaryLang } from "./checks-logic-helpers";
import { yieldToEventLoop } from "./linkrank";
import {
  EMPTY_LINK_FACTS,
  type DuplicateCounts,
  type NearDuplicateFact,
  type PageLinkFacts,
  type PageRow,
  type PageSpeedFacts,
  type SecurityAggregate,
  type SecurityHeaderKey,
  type SiteEnv,
  type SitePageStats,
  type TargetPage,
} from "./checks-logic-types";
import { findNearDuplicates, type NearDuplicateItem } from "./near-duplicates";
import { isSimhash } from "./simhash";
import { parseSiteFacts, type AuditSiteFactsExtended } from "./site-facts";
import type { HreflangEntry, RedirectHop } from "./types";

/** Taille des paquets de valeurs passées à un `in` (bien en dessous de la limite de variables de SQLite). */
const CHUNK = 500;

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Nombre de pages sources par fenêtre des requêtes lourdes sur AuditLink (et des gros `count` sur AuditPage). Le pilote SQLite
 * est synchrone : une instruction bloque la boucle d'événements pendant toute sa durée, donc on la découpe en tranches de
 * pages (~100 liens par page) et on rend la main entre deux tranches. Les tests passent une valeur minuscule en argument.
 */
export const LINK_WINDOW_PAGES = 2000;

/** Fenêtre d'identifiants de pages (bornes incluses). */
type IdWindow = { gte: number; lte: number };

/**
 * Découpe les identifiants de pages de l'audit en fenêtres de `size` pages consécutives (bornes incluses), lus par curseur
 * (identifiants seuls, par lots de 5 000) en rendant la main entre deux lots. Aucune fenêtre pour un audit sans page.
 */
async function pageIdWindows(auditId: string, size: number): Promise<IdWindow[]> {
  if (!Number.isInteger(size) || size < 1) throw new Error("La taille de fenêtre doit être un entier positif.");
  const windows: IdWindow[] = [];
  let cursor = 0;
  let pending: number[] = [];
  for (;;) {
    const rows = await prisma.auditPage.findMany({ where: { auditId, id: { gt: cursor } }, orderBy: { id: "asc" }, take: 5000, select: { id: true } });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) {
      pending.push(r.id);
      if (pending.length === size) {
        windows.push({ gte: pending[0], lte: pending[pending.length - 1] });
        pending = [];
      }
    }
    await yieldToEventLoop();
  }
  if (pending.length > 0) windows.push({ gte: pending[0], lte: pending[pending.length - 1] });
  return windows;
}

/* ---------- Lecture des pages ---------- */

/** Parcourt les pages de l'audit par lots, sur l'identifiant croissant (curseur, jamais de décalage). */
export async function* iteratePageRows(auditId: string, batchSize = 1000): AsyncGenerator<PageRow[]> {
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error("La taille de lot doit être un entier positif.");
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditPage.findMany({ where: { auditId, id: { gt: cursor } }, orderBy: { id: "asc" }, take: batchSize });
    if (rows.length === 0) return;
    cursor = rows[rows.length - 1].id;
    yield rows.map(decodeAuditPage);
    if (rows.length < batchSize) return;
  }
}

/* ---------- En-têtes de sécurité (agrégat de site) ---------- */

/** Nombre maximal d'adresses d'exemple par en-tête. */
export const SECURITY_SAMPLE_MAX = 10;

const SECURITY_KEYS: readonly SecurityHeaderKey[] = ["hsts", "csp", "xContentTypeOptions", "xFrameOptions", "referrerPolicy"];

/**
 * Agrégateur des en-têtes de sécurité, alimenté page par page pendant la boucle d'évaluation (rien n'est gardé en mémoire
 * sauf les compteurs et 10 adresses par en-tête). Pages comptées : HTML 2xx dont `securityHeaders` n'est pas nul ; pour HSTS,
 * seulement les pages HTTPS (adresse finale, sinon adresse). Les adresses d'exemple suivent l'ordre d'arrivée (ordre d'id).
 * `result()` renvoie null si aucune page n'a été mesurée (audit antérieur, colonnes nulles).
 */
export function createSecurityAggregator(): { add(page: PageRow): void; result(): SecurityAggregate | null } {
  const stats = Object.fromEntries(SECURITY_KEYS.map((k) => [k, { pages: 0, measuredPages: 0, sampleUrls: [] as string[] }])) as SecurityAggregate;
  let any = false;
  return {
    add(page) {
      const h = page.securityHeaders;
      if (!h || !isHtmlPage(page)) return;
      const https = isHttpsUrl(page.finalUrl || page.url);
      for (const k of SECURITY_KEYS) {
        if (k === "hsts" && !https) continue;
        const st = stats[k];
        st.measuredPages++;
        any = true;
        if (h[k] === false) {
          st.pages++;
          if (st.sampleUrls.length < SECURITY_SAMPLE_MAX) st.sampleUrls.push(page.url);
        }
      }
    },
    result: () => (any ? stats : null),
  };
}

/* ---------- Faits et environnement du site ---------- */

/** Faits du site ; null si l'audit est introuvable ou si les faits sont vides (les contrôles de site sont alors ignorés). */
export async function loadSiteFacts(auditId: string): Promise<AuditSiteFactsExtended | null> {
  const audit = await prisma.siteAudit.findUnique({ where: { id: auditId }, select: { siteFacts: true } });
  if (!audit) return null;
  const facts = parseSiteFacts(audit.siteFacts);
  return facts.scopeDomain === "" ? null : facts;
}

/** Codes de langue primaires (sans « x-default ») des entrées hreflang d'une liste JSON. */
function hreflangLangs(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const e of v) {
      if (typeof e !== "object" || e === null) continue;
      const lang = primaryLang((e as { lang?: unknown }).lang as string | undefined);
      if (lang && lang !== "x-default") out.push(lang);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * La source « site » (suivre les liens) était-elle active ? Lue dans `settingsSnapshot.sourceSite`.
 * Lecture tolérante : JSON illisible, audit introuvable ou champ absent/non booléen = vrai ; seul `false` explicite donne faux.
 */
export async function loadFollowLinks(auditId: string): Promise<boolean> {
  const row = await prisma.siteAudit.findUnique({ where: { id: auditId }, select: { settingsSnapshot: true } });
  if (!row) return true;
  try {
    const parsed: unknown = JSON.parse(row.settingsSnapshot);
    if (parsed && typeof parsed === "object" && (parsed as Record<string, unknown>).sourceSite === false) return false;
  } catch {
    // JSON illisible : comportement actuel (liens suivis).
  }
  return true;
}

/** Environnement du site (HTTPS, sitemap, robots.txt) et agrégats des pages, calculés en SQL. */
export async function loadSiteEnv(
  auditId: string,
  facts: AuditSiteFactsExtended | null,
  windowSize = LINK_WINDOW_PAGES,
): Promise<{ site: SiteEnv; stats: SitePageStats }> {
  // HTTPS : l'accueil (profondeur 0, sinon la moins profonde), à défaut la majorité des pages.
  const home = await prisma.auditPage.findFirst({
    where: { auditId, depth: { not: null } },
    orderBy: [{ depth: "asc" }, { id: "asc" }],
    select: { url: true },
  });
  let isHttps: boolean;
  if (home) {
    isHttps = /^https:\/\//i.test(home.url);
  } else {
    const [total, https] = await Promise.all([
      prisma.auditPage.count({ where: { auditId } }),
      prisma.auditPage.count({ where: { auditId, url: { startsWith: "https://" } } }),
    ]);
    isHttps = https * 2 > total;
  }

  const site: SiteEnv = {
    isHttps,
    hasSitemap: !!facts && facts.sitemaps.some((s) => s.found),
    hasRobotsTxt: !!facts && facts.robotsTxt.present,
    linksTruncated: await loadLinksTruncated(auditId, windowSize),
    followLinks: await loadFollowLinks(auditId),
  };

  // Gros décomptes sur AuditPage : par fenêtres d'identifiants, main rendue entre deux tranches.
  const windows = await pageIdWindows(auditId, windowSize);
  const countWindowed = async (where: Prisma.AuditPageWhereInput): Promise<number> => {
    let n = 0;
    for (const w of windows) {
      n += await prisma.auditPage.count({ where: { auditId, id: { gte: w.gte, lte: w.lte }, ...where } });
      await yieldToEventLoop();
    }
    return n;
  };
  const pagesCrawled = await countWindowed({ blockedByRobots: false });
  const pagesWithHreflang = await countWindowed({ hreflang: { not: "[]" } });
  const pagesWithOrganizationSchema = await countWindowed({
    OR: [{ schemaTypes: { contains: '"Organization"' } }, { schemaTypes: { contains: '"WebSite"' } }],
  });
  const langGroups = await prisma.auditPage.groupBy({ by: ["lang"], where: { auditId, lang: { not: null } } });
  await yieldToEventLoop();

  const langs = new Set<string>();
  for (const g of langGroups) {
    const l = primaryLang(g.lang);
    if (l && l !== "x-default") langs.add(l);
  }
  // Les hreflang ne se lisent que sur les pages qui en déclarent, par lots.
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditPage.findMany({
      where: { auditId, id: { gt: cursor }, hreflang: { not: "[]" } },
      orderBy: { id: "asc" },
      take: 1000,
      select: { id: true, hreflang: true },
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) for (const l of hreflangLangs(r.hreflang)) langs.add(l);
    await yieldToEventLoop();
  }

  return { site, stats: { pagesCrawled, distinctLangs: Array.from(langs).sort(), pagesWithHreflang, pagesWithOrganizationSchema } };
}

/* ---------- Doublons ---------- */

/** Valeurs en double (Map valeur → nombre de pages indexables qui la portent), une par famille. */
export type DuplicateIndex = {
  title: Map<string, number>;
  description: Map<string, number>;
  h1: Map<string, number>;
  content: Map<string, number>;
};

/** Filtre SQL équivalent à `isIndexableHtmlPage` : 2xx, sans erreur, indexable, non bloquée, type nul, vide ou HTML. */
function indexableHtmlWhere(auditId: string): Prisma.AuditPageWhereInput {
  return {
    auditId,
    statusCode: { gte: 200, lt: 300 },
    fetchError: null,
    indexable: true,
    blockedByRobots: false,
    OR: [{ contentType: null }, { contentType: "" }, { contentType: { contains: "html" } }],
  };
}

type DupField = "title" | "metaDescription" | "h1" | "contentHash";

/** Filtre des pages indexables-HTML qui portent une valeur non vide pour le champ. */
const duplicateWhere = (auditId: string, field: DupField): Prisma.AuditPageWhereInput => ({
  ...indexableHtmlWhere(auditId),
  AND: [{ [field]: { not: null } }, { [field]: { not: "" } }],
});

type DupRow = { id: number; url: string; finalUrl: string | null; canonical: string | null } & Partial<Record<DupField, string | null>>;

/**
 * Valeurs en double d'un champ, en deux temps : le groupBy SQL donne les valeurs candidates (plus d'une page), puis les seules
 * pages qui portent ces valeurs sont relues par paquets pour recompter SANS les pages dont la canonical pointe ailleurs
 * (isCanonicalElsewhere, même tolérance que le contrôle canonical-other). Seules les valeurs encore en double sont gardées.
 */
async function duplicatesOf(auditId: string, field: DupField): Promise<Map<string, number>> {
  // Champ de regroupement dynamique : le typage de groupBy/having de Prisma ne sait pas le suivre, d'où ce forçage ciblé.
  const groups = (await prisma.auditPage.groupBy({
    by: [field],
    where: duplicateWhere(auditId, field),
    _count: { _all: true },
    having: { [field]: { _count: { gt: 1 } } },
  } as never)) as unknown as Partial<Record<DupField, string | null>>[];
  const candidates = groups.map((g) => g[field]).filter((v): v is string => !!v);
  const out = new Map<string, number>();
  for (const part of chunks(candidates)) {
    const counts = new Map<string, number>();
    let cursor = 0;
    for (;;) {
      const rows = (await prisma.auditPage.findMany({
        where: { AND: [duplicateWhere(auditId, field), { id: { gt: cursor } }, { [field]: { in: part } }] },
        orderBy: { id: "asc" },
        take: 1000,
        select: { id: true, url: true, finalUrl: true, canonical: true, [field]: true },
      } as never)) as unknown as DupRow[];
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1].id;
      for (const r of rows) {
        const value = r[field];
        if (!value || isCanonicalElsewhere(r)) continue;
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    for (const [value, n] of counts) if (n > 1) out.set(value, n);
  }
  return out;
}

export async function loadDuplicateIndex(auditId: string): Promise<DuplicateIndex> {
  return {
    title: await duplicatesOf(auditId, "title"),
    description: await duplicatesOf(auditId, "metaDescription"),
    h1: await duplicatesOf(auditId, "h1"),
    content: await duplicatesOf(auditId, "contentHash"),
  };
}

/**
 * Nombre de pages indexables qui partagent chaque valeur de la page ; 0 si la page n'est pas indexable-HTML, sans valeur,
 * ou si sa canonical pointe ailleurs (elle est exclue du décompte).
 */
export function duplicateCountsFor(page: PageRow, idx: DuplicateIndex): DuplicateCounts {
  if (!isIndexableHtmlPage(page) || isCanonicalElsewhere(page)) return { title: 0, description: 0, h1: 0, content: 0 };
  const count = (value: string | null, map: Map<string, number>): number => (value ? (map.get(value) ?? 1) : 0);
  return {
    title: count(page.title, idx.title),
    description: count(page.metaDescription, idx.description),
    h1: count(page.h1, idx.h1),
    content: count(page.contentHash, idx.content),
  };
}

/**
 * Quasi-doublons de contenu : pages indexables (mêmes critères que les doublons exacts : HTML lu, indexable, canonique non « ailleurs »)
 * qui ont une empreinte simhash valide et au moins `minWords` mots, lues par curseur sur l'identifiant. Seuls id, adresse, empreinte et
 * contentHash restent en mémoire. Résultat : identifiant de page -> jumelle (voir near-duplicates.ts) ; absent = aucune jumelle.
 */
export async function loadNearDuplicateIndex(
  auditId: string,
  params: { maxDistance: number; minWords: number },
  batchSize = 1000,
): Promise<Map<number, NearDuplicateFact>> {
  const items: NearDuplicateItem[] = [];
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditPage.findMany({
      where: { auditId, id: { gt: cursor }, simhash: { not: null }, indexable: true, blockedByRobots: false, wordCount: { gte: params.minWords } },
      orderBy: { id: "asc" },
      take: batchSize,
      select: { id: true, url: true, finalUrl: true, canonical: true, simhash: true, contentHash: true, statusCode: true, contentType: true, fetchError: true, indexable: true, blockedByRobots: true },
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) {
      if (!isSimhash(r.simhash) || !isIndexableHtmlPage(r) || isCanonicalElsewhere(r)) continue;
      items.push({ id: r.id, url: r.url, simhash: r.simhash, contentHash: r.contentHash });
    }
    await yieldToEventLoop();
  }
  return findNearDuplicates(items, params.maxDistance);
}

/* ---------- Faits sur les liens ---------- */

/*
 * DÉFINITION UNIQUE du lien cassé (alignée sur le robot d'exploration : persist.ts, finalizeLinks et AuditPage.brokenLinksOut) :
 * - lien INTERNE cassé : la cible répond en 4xx/5xx (toStatus >= 400, rempli par le robot avec le statusCode de la page cible),
 *   OU la page cible n'a pas répondu (fetchError renseigné sur la page cible). Une cible bloquée par robots.txt n'est pas cassée.
 * - lien EXTERNE cassé : toStatus >= 400 seulement ; toStatus nul = pas de sonde = inconnu, jamais cassé.
 */

type LinkFactKey = keyof PageLinkFacts;

/** Pages candidates « noindex » en SQL (insensible à la casse) ; le filtre exact se fait ensuite en JS avec isNoindex (jeton entier). */
const NOINDEX_CANDIDATE: Prisma.AuditPageWhereInput = {
  OR: [
    { robotsMeta: { contains: "noindex" } },
    { robotsMeta: { contains: "none" } },
    { xRobotsTag: { contains: "noindex" } },
    { xRobotsTag: { contains: "none" } },
  ],
};

/** Identifiants EXACTS des pages noindex de l'audit (isNoindex : « none » seulement en jeton entier). */
async function loadNoindexPageIds(auditId: string): Promise<number[]> {
  const ids: number[] = [];
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditPage.findMany({
      where: { auditId, id: { gt: cursor }, ...NOINDEX_CANDIDATE },
      orderBy: { id: "asc" },
      take: 1000,
      select: { id: true, robotsMeta: true, xRobotsTag: true },
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) if (isNoindex(r)) ids.push(r.id);
  }
  return ids;
}

/** Nombre de lignes AuditLink lues par lot (une seule passe par curseur sur l'identifiant, puis calcul en mémoire). */
export const LINK_BATCH_ROWS = 50_000;

/** Identifiants des pages de l'audit dont la récupération a échoué (fetchError renseigné) : une cible en échec rend le lien cassé. */
async function loadFailedFetchPageIds(auditId: string): Promise<Set<number>> {
  const ids = new Set<number>();
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditPage.findMany({
      where: { auditId, id: { gt: cursor }, fetchError: { not: null } },
      orderBy: { id: "asc" },
      take: 5000,
      select: { id: true },
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) ids.add(r.id);
  }
  return ids;
}

/**
 * Faits sur les liens par page source, en UNE passe sur AuditLink : les lignes sont lues par lots de `batchRows` (curseur sur
 * l'identifiant, colonnes utiles seulement), les neuf compteurs sont calculés en mémoire (ensembles de pages noindex et en
 * échec chargés d'avance, ancres génériques reconnues par isGenericAnchor avec un cache par valeur distincte) et la main est
 * rendue à la boucle d'événements entre deux lots. Les huit groupBy fenêtrés précédents coûtaient dix fois plus cher au total.
 */
export async function loadLinkFacts(auditId: string, batchRows = LINK_BATCH_ROWS): Promise<Map<number, PageLinkFacts>> {
  if (!Number.isInteger(batchRows) || batchRows < 1) throw new Error("La taille de fenêtre (lot de lignes) doit être un entier positif.");
  const out = new Map<number, PageLinkFacts>();
  const noindex = new Set(await loadNoindexPageIds(auditId));
  const failed = await loadFailedFetchPageIds(auditId);
  const genericCache = new Map<string, boolean>();
  const isGeneric = (a: string): boolean => {
    let v = genericCache.get(a);
    if (v === undefined) {
      v = isGenericAnchor(a);
      genericCache.set(a, v);
    }
    return v;
  };
  let cursor = 0;
  for (;;) {
    const rows = await prisma.auditLink.findMany({
      where: { auditId, id: { gt: cursor } },
      orderBy: { id: "asc" },
      take: batchRows,
      select: { id: true, fromPageId: true, toPageId: true, isInternal: true, nofollow: true, anchor: true, toUrl: true, toStatus: true },
    });
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1].id;
    for (const r of rows) {
      let facts: PageLinkFacts | undefined;
      const bump = (key: LinkFactKey): void => {
        if (!facts) {
          facts = out.get(r.fromPageId);
          if (!facts) {
            facts = { ...EMPTY_LINK_FACTS };
            out.set(r.fromPageId, facts);
          }
        }
        facts[key] += 1;
      };
      const status = r.toStatus;
      if (!r.isInternal) {
        // toStatus nul = inconnu : jamais cassé.
        if (status !== null && status >= 400) bump("externalBroken");
        continue;
      }
      if (status !== null && status >= 300 && status < 400) bump("internalToRedirect");
      if ((status !== null && status >= 400) || (r.toPageId !== null && failed.has(r.toPageId))) bump("internalBroken");
      if (r.toUrl.slice(0, 7).toLowerCase() === "http://") bump("internalToHttp");
      if (r.nofollow) bump("internalNofollow");
      if (r.anchor === null || r.anchor === "") bump("anchorEmpty");
      else if (isGeneric(r.anchor)) bump("anchorGeneric");
      if (r.toPageId !== null && noindex.has(r.toPageId)) bump("internalToNoindex");
    }
    await yieldToEventLoop();
    if (rows.length < batchRows) break;
  }
  return out;
}

/* ---------- Cibles (canonical, hreflang, redirection) ---------- */

/** Adresses à retrouver : canonical différente de l'adresse, adresses hreflang différentes de l'adresse, finalUrl non nul. */
export function collectTargetUrls(pages: PageRow[]): Set<string> {
  const urls = new Set<string>();
  for (const p of pages) {
    if (p.canonical && p.canonical !== p.url) urls.add(p.canonical);
    for (const h of p.hreflang) if (h.url && h.url !== p.url) urls.add(h.url);
    if (p.finalUrl) urls.add(p.finalUrl);
  }
  return urls;
}

function parseJsonList<T>(raw: string, keep: (x: unknown) => x is T): T[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter(keep) : [];
  } catch {
    return [];
  }
}
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isHop = (x: unknown): x is RedirectHop => isObj(x) && typeof x.url === "string" && typeof x.status === "number";
const isHreflang = (x: unknown): x is HreflangEntry => isObj(x) && typeof x.lang === "string" && typeof x.url === "string";

/** Retrouve, par paquets de 500 adresses, les pages de l'audit ; les adresses absentes n'apparaissent pas dans la Map. */
export async function loadTargets(auditId: string, urls: Iterable<string>): Promise<Map<string, TargetPage>> {
  const out = new Map<string, TargetPage>();
  for (const part of chunks(Array.from(new Set(urls)))) {
    const rows = await prisma.auditPage.findMany({
      where: { auditId, url: { in: part } },
      select: {
        url: true,
        finalUrl: true,
        statusCode: true,
        redirectChain: true,
        canonical: true,
        robotsMeta: true,
        xRobotsTag: true,
        indexable: true,
        hreflang: true,
        contentType: true,
        blockedByRobots: true,
        fetchError: true,
      },
    });
    for (const r of rows) {
      out.set(r.url, { ...r, redirectChain: parseJsonList(r.redirectChain, isHop), hreflang: parseJsonList(r.hreflang, isHreflang) });
    }
  }
  return out;
}

/* ---------- PageSpeed ---------- */

/**
 * Clé d'appariement d'une adresse de mesure PageSpeed avec celle d'une page : sans fragment, sans « / » final, schéma et hôte
 * en minuscules (mêmes règles que sameUrl de checks-logic-pages-c.ts). À appliquer aussi à `page.url` avant `map.get(...)`.
 */
export function normalizeSpeedKey(raw: string): string {
  const s = raw.trim();
  try {
    const u = new URL(s);
    u.hash = "";
    return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return s.replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

/** Accesseur pratique : mesures d'une page à partir de son adresse telle que stockée. */
export function speedFor(map: ReadonlyMap<string, PageSpeedFacts>, pageUrl: string): PageSpeedFacts | undefined {
  return map.get(normalizeSpeedKey(pageUrl));
}

/**
 * Mesures PageSpeed du site rattachées à l'audit OU de la date `day` (AAAA-MM-JJ).
 * CLÉ DE LA MAP = forme NORMALISÉE de l'adresse (normalizeSpeedKey) : interroger avec `map.get(normalizeSpeedKey(page.url))`
 * ou `speedFor(map, page.url)`. Par adresse normalisée : on prend la mesure MOBILE la plus récente (fetchedAt, puis id), sans
 * compléter ses valeurs manquantes avec l'ordinateur ; l'ordinateur (le plus récent aussi) ne sert que s'il n'existe aucune
 * mesure mobile exploitable. Les lignes en erreur ou sans aucune valeur sont ignorées (elles ne comptent pas comme une mesure).
 */
export async function loadPageSpeedFacts(siteId: string, auditId: string, day: string): Promise<Map<string, PageSpeedFacts>> {
  const rows = await prisma.pageSpeedMeasure.findMany({
    where: { siteId, error: null, OR: [{ auditId }, { date: day }] },
    orderBy: [{ fetchedAt: "desc" }, { id: "desc" }],
    select: { url: true, device: true, labScore: true, cruxLcpMs: true, cruxInpMs: true, cruxCls: true },
  });
  type Row = (typeof rows)[number];
  const byUrl = new Map<string, { MOBILE?: Row; DESKTOP?: Row }>();
  for (const r of rows) {
    if (r.labScore == null && r.cruxLcpMs == null && r.cruxInpMs == null && r.cruxCls == null) continue;
    const key = normalizeSpeedKey(r.url);
    const slot = byUrl.get(key) ?? {};
    if (!slot[r.device]) slot[r.device] = r; // tri décroissant : la première rencontrée est la plus récente
    byUrl.set(key, slot);
  }
  const out = new Map<string, PageSpeedFacts>();
  for (const [key, { MOBILE: m, DESKTOP: d }] of byUrl) {
    const r = m ?? d;
    if (!r) continue;
    out.set(key, { labScore: r.labScore, cruxLcpMs: r.cruxLcpMs, cruxInpMs: r.cruxInpMs, cruxCls: r.cruxCls });
  }
  return out;
}

/* ---------- Répartitions des contrôles informatifs ---------- */

/** Pages par tranche de temps de réponse (les 4 tranches de RESPONSE_TIME_BANDS, dans l'ordre) : pages HTML lues sans redirection (isTimedHtmlPage). */
export async function loadResponseTimeDistribution(auditId: string): Promise<{ id: string; label: string; count: number }[]> {
  const out: { id: string; label: string; count: number }[] = [];
  for (const band of RESPONSE_TIME_BANDS) {
    const count = await prisma.auditPage.count({
      where: {
        auditId,
        // Même règle que isTimedHtmlPage : HTML lu en 2xx, sans erreur de récupération, sans redirection.
        statusCode: { gte: 200, lt: 300 },
        fetchError: null,
        redirectChain: "[]",
        AND: [{ OR: [{ contentType: null }, { contentType: "" }, { contentType: { contains: "html" } }] }],
        responseMs: band.max == null ? { gte: band.min } : { gte: band.min, lt: band.max },
      },
    });
    out.push({ id: band.id, label: band.label, count });
  }
  return out;
}

/** Nombre de pages (non bloquées) par type de données structurées, du plus fréquent au moins fréquent. */
export async function loadSchemaTypeDistribution(auditId: string): Promise<{ type: string; count: number }[]> {
  const groups = await prisma.auditPage.groupBy({
    by: ["schemaTypes"],
    where: { auditId, blockedByRobots: false, schemaTypes: { not: "[]" } },
    _count: { _all: true },
  });
  const totals = new Map<string, number>();
  for (const g of groups) {
    const types = new Set(parseJsonList(g.schemaTypes, (x): x is string => typeof x === "string" && x !== ""));
    for (const t of types) totals.set(t, (totals.get(t) ?? 0) + g._count._all);
  }
  return Array.from(totals, ([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

/**
 * Vrai si le robot a plafonné les liens : au moins une page a `internalLinksOut` supérieur au nombre de ses liens internes
 * enregistrés (AuditLink). Comptes par groupBy, pages lues par lots, arrêt dès la première page en défaut.
 */
export async function loadLinksTruncated(auditId: string, windowSize = LINK_WINDOW_PAGES): Promise<boolean> {
  // Aucun lien interne enregistré (liens supprimés par la rétention après 3 audits, ou audit sans lien) : rien à comparer, pas de plafonnement déduit.
  const anyLink = await prisma.auditLink.findFirst({ where: { auditId, isInternal: true }, select: { id: true } });
  if (!anyLink) return false;
  // Par fenêtres de pages sources : comptes par groupBy de la fenêtre, puis pages de la fenêtre qui annoncent plus de liens.
  for (const w of await pageIdWindows(auditId, windowSize)) {
    const groups = await prisma.auditLink.groupBy({
      by: ["fromPageId"],
      where: { auditId, isInternal: true, fromPageId: { gte: w.gte, lte: w.lte } },
      _count: { _all: true },
    });
    const stored = new Map<number, number>(groups.map((g) => [g.fromPageId, g._count._all]));
    await yieldToEventLoop();
    let cursor = w.gte - 1;
    for (;;) {
      const rows = await prisma.auditPage.findMany({
        where: { auditId, id: { gt: cursor, lte: w.lte }, internalLinksOut: { gt: 0 } },
        orderBy: { id: "asc" },
        take: 1000,
        select: { id: true, internalLinksOut: true },
      });
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1].id;
      for (const r of rows) if (r.internalLinksOut > (stored.get(r.id) ?? 0)) return true;
    }
    await yieldToEventLoop();
  }
  return false;
}
