/**
 * Accès base du module Backlinks : instantanés (`SeoBacklinkSnapshot`), liens (`SeoBacklink`), domaines référents
 * (`SeoReferringDomain`).
 *
 * Règles :
 *  - isolation par site : chaque lecture d'un instantané filtre sur `siteId` (un instantané d'un autre site est introuvable) ;
 *  - un instantané est écrit en UNE transaction (instantané, lignes par paquets, rétention) ;
 *  - dates en base : texte AAAA-MM-JJ (UTC) ; les totaux inconnus (null) valent 0 en base ;
 *  - rang et rang source restent BRUTS (0-1000) : l'écran les convertit en autorité 0-100.
 * Le client Prisma est injectable (tests) ; sinon le client partagé est importé à la première utilisation.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import type { SnapshotDiffSide } from "./diff";
import { snapshotIdsToPrune } from "./retention";
import { parseDistributions, serializeDistributions, toSnapshotSummary } from "./snapshot-codec";
import {
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  SNAPSHOT_RETENTION,
  type BacklinkRow,
  type PagedResult,
  type ReferringDomainRow,
  type SnapshotData,
  type SnapshotDistributions,
  type SnapshotSummary,
  type SortOrder,
} from "./types";

export type BacklinksDb = PrismaClient;

/** Lignes insérées par requête (SQLite limite le nombre de variables d'une requête). */
export const INSERT_CHUNK_SIZE = 500;

export type DomainSort = "rang" | "liens" | "premiere-vue" | "domaine";
export type LinkSort = "rang" | "source" | "premiere-vue";
export type DofollowFilter = "oui" | "non" | "tous";

export interface PageQuery {
  /** Recherche texte (insensible à la casse pour les caractères ASCII). */
  q?: string;
  ordre?: SortOrder;
  /** À partir de 1. */
  page?: number;
  taille?: number;
}
export interface DomainsPageQuery extends PageQuery {
  tri?: DomainSort;
}
export interface LinksPageQuery extends PageQuery {
  tri?: LinkSort;
  dofollow?: DofollowFilter;
}

/** Instantané relu : en-tête et répartitions (vides si le JSON est illisible). */
export interface StoredSnapshot {
  summary: SnapshotSummary;
  distributions: SnapshotDistributions;
}

export function emptyDistributions(): SnapshotDistributions {
  return {
    v: 1,
    anchors: [],
    topAnchors: [],
    countries: [],
    tlds: [],
    linkTypes: [],
    history: [],
    truncated: { backlinks: false, referringDomains: false },
    spamScore: null,
    brokenBacklinks: null,
    referringPages: null,
  };
}

export interface BacklinksStore {
  saveSnapshot(siteId: string, data: SnapshotData): Promise<{ id: string; created: boolean }>;
  /** Date croissante, 12 au plus (les plus récents). */
  listSnapshots(siteId: string): Promise<SnapshotSummary[]>;
  /** Le dernier instantané par défaut ; null s'il n'existe pas pour CE site. */
  getSnapshot(siteId: string, id?: string): Promise<StoredSnapshot | null>;
  /** null si l'instantané n'appartient pas au site. */
  pageDomains(siteId: string, snapshotId: string, query?: DomainsPageQuery): Promise<PagedResult<ReferringDomainRow> | null>;
  pageLinks(siteId: string, snapshotId: string, query?: LinksPageQuery): Promise<PagedResult<BacklinkRow> | null>;
  /** Toutes les lignes (exports), triées par rang décroissant ; null si l'instantané n'appartient pas au site. */
  allDomains(siteId: string, snapshotId: string): Promise<ReferringDomainRow[] | null>;
  allLinks(siteId: string, snapshotId: string): Promise<BacklinkRow[] | null>;
  /** Listes complètes des deux instantanés pour `diffSnapshots` ; null si l'un n'appartient pas au site. */
  loadSnapshotDiffSides(
    siteId: string,
    latestId: string,
    previousId: string,
  ): Promise<{ current: SnapshotDiffSide; previous: SnapshotDiffSide } | null>;
  /** Mots-clés suivis (TRACKED) du site, 200 au plus. */
  trackedKeywords(siteId: string, limit?: number): Promise<string[]>;
  /** Domaines des concurrents suivis du site. */
  competitorDomains(siteId: string): Promise<string[]>;
}

// ─────────────────────────────────────────────────────────────
// Conversions
// ─────────────────────────────────────────────────────────────

const day = (value: string | null | undefined): string | null => (value ? value.slice(0, 10) : null);

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function pageWindow(query: PageQuery): { page: number; pageSize: number; skip: number } {
  const page = clampInt(query.page, 1, 1, Number.MAX_SAFE_INTEGER);
  const pageSize = clampInt(query.taille, PAGE_SIZE_DEFAULT, 1, PAGE_SIZE_MAX);
  return { page, pageSize, skip: (page - 1) * pageSize };
}

/** Hôte d'une adresse (minuscules, sans « www. ») ; l'adresse brute si elle est illisible. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return url;
  }
}

type SnapshotRow = Prisma.SeoBacklinkSnapshotGetPayload<object>;

function summaryOf(row: SnapshotRow): SnapshotSummary {
  return toSnapshotSummary(row.id, {
    date: row.date,
    totalBacklinks: row.totalBacklinks,
    referringDomains: row.referringDomains,
    dofollow: row.dofollow,
    nofollow: row.nofollow,
    rank: row.domainRank,
    costUsd: row.costUsd,
  });
}

const toDomainRow = (r: { domain: string; rank: number | null; backlinks: number; firstSeen: string | null; country: string | null }): ReferringDomainRow => ({
  domain: r.domain,
  rank: r.rank,
  backlinks: r.backlinks,
  firstSeen: r.firstSeen,
  country: r.country,
});

const toLinkRow = (r: {
  sourceUrl: string;
  targetUrl: string;
  anchor: string | null;
  dofollow: boolean;
  firstSeen: string | null;
  lastSeen: string | null;
  sourceRank: number | null;
}): BacklinkRow => ({
  urlFrom: r.sourceUrl,
  urlTo: r.targetUrl,
  domainFrom: hostOf(r.sourceUrl),
  anchor: r.anchor,
  dofollow: r.dofollow,
  firstSeen: r.firstSeen,
  lastSeen: r.lastSeen,
  domainRank: r.sourceRank,
});

const nullsLast = (order: SortOrder) => ({ sort: order, nulls: "last" as const });

// ─────────────────────────────────────────────────────────────
// Fabrique
// ─────────────────────────────────────────────────────────────

/** Magasin adossé à Prisma. `prisma` absent : le client partagé (`@/lib/db`) est importé à la première utilisation. */
export function createBacklinksStore(prisma?: BacklinksDb): BacklinksStore {
  let client = prisma;
  async function db(): Promise<BacklinksDb> {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as BacklinksDb;
    return client;
  }

  /** L'instantané appartient-il au site ? (isolation par site) */
  async function owns(siteId: string, snapshotId: string): Promise<SnapshotRow | null> {
    return (await db()).seoBacklinkSnapshot.findFirst({ where: { id: snapshotId, siteId } });
  }

  async function saveSnapshot(siteId: string, data: SnapshotData): Promise<{ id: string; created: boolean }> {
    const prismaDb = await db();
    const date = data.date.slice(0, 10);
    const free = !(data.costUsd > 0);
    return prismaDb.$transaction(
      async (tx) => {
        const sameDay = await tx.seoBacklinkSnapshot.findMany({
          where: { siteId, date },
          select: { id: true },
          orderBy: { createdAt: "desc" },
        });
        // Relevé qui n'a rien coûté (cache) et instantané du jour déjà là : rien à ajouter.
        if (sameDay.length > 0 && free) return { id: sameDay[0].id, created: false };
        // Relevé payé : il remplace l'instantané du même jour.
        if (sameDay.length > 0) await tx.seoBacklinkSnapshot.deleteMany({ where: { id: { in: sameDay.map((s) => s.id) } } });

        const snap = await tx.seoBacklinkSnapshot.create({
          data: {
            siteId,
            date,
            totalBacklinks: data.totalBacklinks ?? 0,
            referringDomains: data.referringDomains ?? 0,
            dofollow: data.dofollow ?? 0,
            nofollow: data.nofollow ?? 0,
            domainRank: data.rank === null ? null : Math.round(data.rank),
            breakdown: serializeDistributions(data.distributions),
            costUsd: data.costUsd,
          },
        });

        const links = data.backlinks.map((b) => ({
          snapshotId: snap.id,
          sourceUrl: b.urlFrom,
          targetUrl: b.urlTo,
          anchor: b.anchor,
          dofollow: b.dofollow,
          firstSeen: day(b.firstSeen),
          lastSeen: day(b.lastSeen),
          sourceRank: b.domainRank === null ? null : Math.round(b.domainRank),
        }));
        for (let i = 0; i < links.length; i += INSERT_CHUNK_SIZE) {
          await tx.seoBacklink.createMany({ data: links.slice(i, i + INSERT_CHUNK_SIZE) });
        }

        // Unicité [snapshotId, domain] : un domaine en double est écarté (le premier, le mieux classé, est gardé).
        const seen = new Set<string>();
        const domains: Array<{ snapshotId: string; domain: string; rank: number | null; backlinks: number; firstSeen: string | null; country: string | null }> = [];
        for (const d of data.referringDomainRows) {
          const key = d.domain.trim().toLowerCase();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          domains.push({
            snapshotId: snap.id,
            domain: d.domain,
            rank: d.rank === null ? null : Math.round(d.rank),
            backlinks: d.backlinks,
            firstSeen: day(d.firstSeen),
            country: d.country,
          });
        }
        for (let i = 0; i < domains.length; i += INSERT_CHUNK_SIZE) {
          await tx.seoReferringDomain.createMany({ data: domains.slice(i, i + INSERT_CHUNK_SIZE) });
        }

        // Rétention : au-delà de 12 instantanés, les plus anciens partent avec leurs lignes (cascade).
        const all = await tx.seoBacklinkSnapshot.findMany({ where: { siteId }, select: { id: true, date: true } });
        const prune = snapshotIdsToPrune(all, SNAPSHOT_RETENTION);
        if (prune.length > 0) await tx.seoBacklinkSnapshot.deleteMany({ where: { id: { in: prune } } });
        return { id: snap.id, created: true };
      },
      { timeout: 120_000, maxWait: 15_000 },
    );
  }

  async function listSnapshots(siteId: string): Promise<SnapshotSummary[]> {
    const rows = await (await db()).seoBacklinkSnapshot.findMany({
      where: { siteId },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      take: SNAPSHOT_RETENTION,
    });
    return rows.reverse().map(summaryOf);
  }

  async function getSnapshot(siteId: string, id?: string): Promise<StoredSnapshot | null> {
    const prismaDb = await db();
    const row = id
      ? await prismaDb.seoBacklinkSnapshot.findFirst({ where: { id, siteId } })
      : await prismaDb.seoBacklinkSnapshot.findFirst({ where: { siteId }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
    if (!row) return null;
    return { summary: summaryOf(row), distributions: parseDistributions(row.breakdown) ?? emptyDistributions() };
  }

  async function pageDomains(siteId: string, snapshotId: string, query: DomainsPageQuery = {}): Promise<PagedResult<ReferringDomainRow> | null> {
    if (!(await owns(siteId, snapshotId))) return null;
    const prismaDb = await db();
    const { page, pageSize, skip } = pageWindow(query);
    const q = query.q?.trim();
    const where: Prisma.SeoReferringDomainWhereInput = { snapshotId, ...(q ? { domain: { contains: q } } : {}) };
    const order = query.ordre ?? (query.tri === "domaine" ? "asc" : "desc");
    const orderBy: Prisma.SeoReferringDomainOrderByWithRelationInput[] = [];
    switch (query.tri ?? "rang") {
      case "rang":
        orderBy.push({ rank: nullsLast(order) });
        break;
      case "liens":
        orderBy.push({ backlinks: order });
        break;
      case "premiere-vue":
        orderBy.push({ firstSeen: nullsLast(order) });
        break;
      case "domaine":
        orderBy.push({ domain: order });
        break;
    }
    orderBy.push({ id: "asc" });
    const [total, rows] = await Promise.all([
      prismaDb.seoReferringDomain.count({ where }),
      prismaDb.seoReferringDomain.findMany({ where, orderBy, skip, take: pageSize }),
    ]);
    return { items: rows.map(toDomainRow), total, page, pageSize };
  }

  async function pageLinks(siteId: string, snapshotId: string, query: LinksPageQuery = {}): Promise<PagedResult<BacklinkRow> | null> {
    if (!(await owns(siteId, snapshotId))) return null;
    const prismaDb = await db();
    const { page, pageSize, skip } = pageWindow(query);
    const q = query.q?.trim();
    const where: Prisma.SeoBacklinkWhereInput = {
      snapshotId,
      ...(query.dofollow === "oui" ? { dofollow: true } : query.dofollow === "non" ? { dofollow: false } : {}),
      ...(q ? { OR: [{ sourceUrl: { contains: q } }, { targetUrl: { contains: q } }, { anchor: { contains: q } }] } : {}),
    };
    const order = query.ordre ?? (query.tri === "source" ? "asc" : "desc");
    const orderBy: Prisma.SeoBacklinkOrderByWithRelationInput[] = [];
    switch (query.tri ?? "rang") {
      case "rang":
        orderBy.push({ sourceRank: nullsLast(order) });
        break;
      case "source":
        orderBy.push({ sourceUrl: order });
        break;
      case "premiere-vue":
        orderBy.push({ firstSeen: nullsLast(order) });
        break;
    }
    orderBy.push({ id: "asc" });
    const [total, rows] = await Promise.all([
      prismaDb.seoBacklink.count({ where }),
      prismaDb.seoBacklink.findMany({ where, orderBy, skip, take: pageSize }),
    ]);
    return { items: rows.map(toLinkRow), total, page, pageSize };
  }

  async function allDomains(siteId: string, snapshotId: string): Promise<ReferringDomainRow[] | null> {
    if (!(await owns(siteId, snapshotId))) return null;
    const rows = await (await db()).seoReferringDomain.findMany({ where: { snapshotId }, orderBy: [{ rank: nullsLast("desc") }, { id: "asc" }] });
    return rows.map(toDomainRow);
  }

  async function allLinks(siteId: string, snapshotId: string): Promise<BacklinkRow[] | null> {
    if (!(await owns(siteId, snapshotId))) return null;
    const rows = await (await db()).seoBacklink.findMany({ where: { snapshotId }, orderBy: [{ sourceRank: nullsLast("desc") }, { id: "asc" }] });
    return rows.map(toLinkRow);
  }

  async function side(siteId: string, snapshotId: string): Promise<SnapshotDiffSide | null> {
    const row = await owns(siteId, snapshotId);
    if (!row) return null;
    const [backlinks, referringDomainRows] = await Promise.all([allLinks(siteId, snapshotId), allDomains(siteId, snapshotId)]);
    const dist = parseDistributions(row.breakdown) ?? emptyDistributions();
    return { backlinks: backlinks ?? [], referringDomainRows: referringDomainRows ?? [], truncated: dist.truncated };
  }

  async function loadSnapshotDiffSides(siteId: string, latestId: string, previousId: string) {
    const [current, previous] = await Promise.all([side(siteId, latestId), side(siteId, previousId)]);
    return current && previous ? { current, previous } : null;
  }

  async function trackedKeywords(siteId: string, limit = 200): Promise<string[]> {
    const rows = await (await db()).seoKeyword.findMany({
      where: { seoSiteId: siteId, status: "TRACKED" },
      select: { query: true },
      orderBy: { createdAt: "asc" },
      take: Math.max(1, Math.min(200, limit)),
    });
    // Une requête suivie dans plusieurs lieux n'est citée qu'une fois.
    return [...new Set(rows.map((r) => r.query))];
  }

  async function competitorDomains(siteId: string): Promise<string[]> {
    const rows = await (await db()).siteCompetitor.findMany({ where: { siteId }, select: { domain: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    return rows.map((r) => r.domain);
  }

  return { saveSnapshot, listSnapshots, getSnapshot, pageDomains, pageLinks, allDomains, allLinks, loadSnapshotDiffSides, trackedKeywords, competitorDomains };
}
