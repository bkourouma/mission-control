import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { loadFollowLinks } from "./checks-logic-data";
import type { AuditStore, FinalizeLinksResult, PageBatchItem } from "./crawl-types";
import { serializeSecurityHeaders } from "./checks-logic-codec";
import { serializeSchemaDoc } from "./structured-doc";
import type { AuditPageData } from "./types";

/**
 * Écriture des résultats de l'exploration dans la base (implémentation Prisma de `AuditStore`).
 *
 * Principes :
 *  - écriture par lots (≈ 50 pages et au plus 15 000 liens par appel de `savePages`), découpée en morceaux pour rester sous la limite
 *    de variables SQL de SQLite ; jamais de longue transaction ;
 *  - idempotence : une page réécrite (même [auditId, url]) est mise à jour et ses liens sont remplacés ; un doublon de cible
 *    ([fromPageId, toUrl]) est ignoré ;
 *  - fin d'exploration (`finalizeLinks`) : requêtes d'ensemble en SQL paramétré, par tranches d'identifiants, sans rien charger en mémoire.
 */

/** Longueur maximale du texte d'ancre conservé. */
export const ANCHOR_MAX_LENGTH = 120;
/** Pages par morceau d'écriture (une page = une quarantaine de colonnes). */
const DEFAULT_PAGE_CHUNK = 50;
/** Liens par morceau d'écriture (8 colonnes : bien sous la limite de variables). */
const DEFAULT_LINK_CHUNK = 2_000;
/** Valeurs par requête `IN (…)` pour relire des identifiants. */
const IN_CHUNK = 500;
/** Lignes touchées par tranche lors de la finalisation (une requête de mise à jour, courte). */
const FINALIZE_SLICE = 5_000;

export interface PersistOptions {
  pageChunk?: number;
  linkChunk?: number;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Colonnes d'`AuditPage` (hors id, auditId, url) d'après les données du robot ; les listes sont écrites en JSON texte. */
function pageColumns(p: AuditPageData) {
  return {
    finalUrl: p.finalUrl,
    statusCode: p.statusCode,
    redirectChain: JSON.stringify(p.redirectChain ?? []),
    depth: p.depth,
    responseMs: p.responseMs,
    htmlBytes: p.htmlBytes,
    cssBytes: p.cssBytes,
    jsBytes: p.jsBytes,
    imageBytes: p.imageBytes,
    contentType: p.contentType,
    title: p.title,
    titleLength: p.titleLength,
    metaDescription: p.metaDescription,
    metaDescriptionLength: p.metaDescriptionLength,
    h1: p.h1,
    h1Count: p.h1Count,
    canonical: p.canonical,
    robotsMeta: p.robotsMeta,
    xRobotsTag: p.xRobotsTag,
    indexable: p.indexable,
    blockedByRobots: p.blockedByRobots,
    hreflang: JSON.stringify(p.hreflang ?? []),
    lang: p.lang,
    internalLinksOut: p.internalLinksOut,
    externalLinksOut: p.externalLinksOut,
    brokenLinksOut: p.brokenLinksOut,
    inlinks: p.inlinks,
    imagesCount: p.imagesCount,
    imagesWithoutAlt: p.imagesWithoutAlt,
    schemaTypes: JSON.stringify(p.schemaTypes ?? []),
    mixedContentCount: p.mixedContentCount,
    schemaInvalidCount: p.schemaInvalidCount,
    schemaItems: p.schemaItems ? serializeSchemaDoc(p.schemaItems) : null,
    inSitemap: p.inSitemap,
    linkRank: p.linkRank,
    wordCount: p.wordCount,
    contentHash: p.contentHash,
    simhash: p.simhash ?? null,
    securityHeaders: serializeSecurityHeaders(p.securityHeaders),
    imagesLegacyFormat: p.imagesLegacyFormat ?? null,
    imagesWithoutSize: p.imagesWithoutSize ?? null,
    rendered: p.rendered,
    fetchError: p.fetchError,
    crawledAt: p.crawledAt ?? new Date(),
  };
}

/** Nombre de l'unique colonne `n` d'un `SELECT COUNT(*)` brut (SQLite peut renvoyer un bigint). */
async function countRaw(query: Prisma.Sql): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: bigint | number }[]>(query);
  return Number(rows[0]?.n ?? 0);
}

/**
 * Tranches d'identifiants [min, max] d'une table pour un audit, d'environ `size` lignes chacune, sans charger les lignes.
 * La table vient d'une liste fermée (jamais d'une saisie).
 */
async function* idSlices(table: "AuditLink" | "AuditPage", auditId: string, size: number): AsyncGenerator<[number, number]> {
  let after = 0;
  for (;;) {
    const sql =
      table === "AuditLink"
        ? Prisma.sql`SELECT id FROM "AuditLink" WHERE auditId = ${auditId} AND id > ${after} ORDER BY id LIMIT 1 OFFSET ${size - 1}`
        : Prisma.sql`SELECT id FROM "AuditPage" WHERE auditId = ${auditId} AND id > ${after} ORDER BY id LIMIT 1 OFFSET ${size - 1}`;
    const rows = await prisma.$queryRaw<{ id: bigint | number }[]>(sql);
    if (rows.length === 0) {
      yield [after + 1, Number.MAX_SAFE_INTEGER];
      return;
    }
    const last = Number(rows[0].id);
    yield [after + 1, last];
    after = last;
  }
}

export function createPrismaAuditStore(auditId: string, opts: PersistOptions = {}): AuditStore {
  const pageChunk = Math.max(1, Math.floor(opts.pageChunk ?? DEFAULT_PAGE_CHUNK));
  const linkChunk = Math.max(1, Math.floor(opts.linkChunk ?? DEFAULT_LINK_CHUNK));

  /** Identifiants des pages de cet audit pour ces URL. */
  async function pageIds(urls: string[]): Promise<Map<string, number>> {
    const ids = new Map<string, number>();
    for (const part of chunks(urls, IN_CHUNK)) {
      const rows = await prisma.auditPage.findMany({ where: { auditId, url: { in: part } }, select: { id: true, url: true } });
      for (const r of rows) ids.set(r.url, r.id);
    }
    return ids;
  }

  async function savePages(items: PageBatchItem[]): Promise<void> {
    if (items.length === 0) return;

    // Une même URL deux fois dans un lot : la dernière l'emporte.
    const byUrl = new Map<string, PageBatchItem>();
    for (const it of items) byUrl.set(it.page.url, it);
    const batch = [...byUrl.values()];

    // 1. Pages : celles qui existent déjà sont mises à jour (transaction courte), les autres créées en bloc.
    const existing = await pageIds(batch.map((b) => b.page.url));
    const toUpdate = batch.filter((b) => existing.has(b.page.url));
    for (const part of chunks(toUpdate, pageChunk)) {
      await prisma.$transaction(part.map((b) => prisma.auditPage.update({ where: { id: existing.get(b.page.url)! }, data: pageColumns(b.page) })));
    }
    const toCreate = batch.filter((b) => !existing.has(b.page.url));
    for (const part of chunks(toCreate, pageChunk)) {
      await prisma.auditPage.createMany({ data: part.map((b) => ({ auditId, url: b.page.url, ...pageColumns(b.page) })) });
    }

    // 2. Identifiants des pages du lot.
    const ids = await pageIds(batch.map((b) => b.page.url));

    // 3. Liens : ceux des pages réécrites sont remplacés. (`skipDuplicates` n'existe pas sur SQLite : l'unicité est garantie ici par le dédoublonnage par page
    // et par la suppression préalable des liens d'une page déjà connue, ce qui rend aussi la reprise après interruption sûre.)
    const rewrittenIds = toUpdate.map((b) => existing.get(b.page.url)!);
    for (const part of chunks(rewrittenIds, IN_CHUNK)) {
      await prisma.auditLink.deleteMany({ where: { auditId, fromPageId: { in: part } } });
    }
    const rows: Prisma.AuditLinkCreateManyInput[] = [];
    for (const b of batch) {
      const fromPageId = ids.get(b.page.url);
      if (fromPageId === undefined) continue;
      const seen = new Set<string>();
      for (const l of b.links) {
        if (seen.has(l.toUrl)) continue; // doublon de cible : ignoré
        seen.add(l.toUrl);
        rows.push({
          auditId,
          fromPageId,
          toUrl: l.toUrl,
          isInternal: l.isInternal,
          nofollow: l.nofollow,
          anchor: l.anchor === null ? null : l.anchor.slice(0, ANCHOR_MAX_LENGTH),
          // toPageId : rempli en fin d'exploration (finalizeLinks). toStatus : celui des liens EXTERNES est sondé par le robot et conservé ;
          // celui des liens internes est rempli par finalizeLinks.
          toStatus: l.isInternal ? null : (l.toStatus ?? null),
        });
      }
    }
    for (const part of chunks(rows, linkChunk)) {
      await prisma.auditLink.createMany({ data: part });
    }
  }

  async function finalizeLinks(): Promise<FinalizeLinksResult> {
    // (1) Cible des liens internes : la page du même audit dont l'URL est toUrl.
    for await (const [lo, hi] of idSlices("AuditLink", auditId, FINALIZE_SLICE)) {
      await prisma.$executeRaw`
        UPDATE "AuditLink"
        SET toPageId = (SELECT p.id FROM "AuditPage" p WHERE p.auditId = ${auditId} AND p.url = "AuditLink".toUrl)
        WHERE auditId = ${auditId} AND isInternal = 1 AND id BETWEEN ${lo} AND ${hi}`;
    }
    // (2) Code HTTP de la cible.
    for await (const [lo, hi] of idSlices("AuditLink", auditId, FINALIZE_SLICE)) {
      await prisma.$executeRaw`
        UPDATE "AuditLink"
        SET toStatus = (SELECT p.statusCode FROM "AuditPage" p WHERE p.id = "AuditLink".toPageId)
        WHERE auditId = ${auditId} AND isInternal = 1 AND id BETWEEN ${lo} AND ${hi}`;
    }
    // (3) Entrants : pages sources distinctes, hors lien d'une page vers elle-même ; (4) liens internes vers une cible en erreur ou sans réponse.
    for await (const [lo, hi] of idSlices("AuditPage", auditId, FINALIZE_SLICE)) {
      await prisma.$executeRaw`
        UPDATE "AuditPage"
        SET inlinks = (
          SELECT COUNT(DISTINCT l.fromPageId) FROM "AuditLink" l
          WHERE l.auditId = ${auditId} AND l.toPageId = "AuditPage".id AND l.fromPageId <> "AuditPage".id
        )
        WHERE auditId = ${auditId} AND id BETWEEN ${lo} AND ${hi}`;
      await prisma.$executeRaw`
        UPDATE "AuditPage"
        SET brokenLinksOut = (
          SELECT COUNT(*) FROM "AuditLink" l JOIN "AuditPage" t ON t.id = l.toPageId
          WHERE l.fromPageId = "AuditPage".id AND l.isInternal = 1 AND (t.statusCode >= 400 OR t.fetchError IS NOT NULL)
        )
        WHERE auditId = ${auditId} AND id BETWEEN ${lo} AND ${hi}`;
    }

    // Orpheline = même définition que le contrôle `page-orphan` (checks-logic-pages-b.ts) : page HTML lue (2xx, sans erreur de
    // récupération, type vide ou html), présente dans le sitemap, que l'exploration n'a jamais atteinte par un lien (profondeur nulle).
    // Une page bloquée par robots.txt n'a pas de statusCode : exclue.
    // Source « site » désactivée dans les réglages de l'audit : aucune page n'est atteinte par un lien, donc aucune orpheline
    // (même règle que le contrôle page-orphan, qui reste muet dans ce cas).
    const followLinks = await loadFollowLinks(auditId);
    const [storedLinks, internalLinks, brokenInternalLinks, orphanPages] = await Promise.all([
      prisma.auditLink.count({ where: { auditId } }),
      prisma.auditLink.count({ where: { auditId, isInternal: true } }),
      countRaw(Prisma.sql`
        SELECT COUNT(*) AS n FROM "AuditLink" l JOIN "AuditPage" t ON t.id = l.toPageId
        WHERE l.auditId = ${auditId} AND l.isInternal = 1 AND (t.statusCode >= 400 OR t.fetchError IS NOT NULL)`),
      !followLinks ? Promise.resolve(0) : countRaw(Prisma.sql`
        SELECT COUNT(*) AS n FROM "AuditPage"
        WHERE auditId = ${auditId} AND inSitemap = 1 AND depth IS NULL
          AND statusCode >= 200 AND statusCode < 300 AND fetchError IS NULL
          AND (contentType IS NULL OR contentType = '' OR LOWER(contentType) LIKE '%html%')`),
    ]);
    return { storedLinks, internalLinks, brokenInternalLinks, orphanPages };
  }

  return { savePages, finalizeLinks };
}
