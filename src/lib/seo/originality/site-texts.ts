/** Lecture des autres textes d'un site, pour comparer l'originalité d'un document. */
import type { SiteTextLoader, SiteTextRow } from "./ports";

/** On lit plus que les 25 textes conservés : beaucoup de textes sont trop courts pour servir de source. */
export const SITE_TEXT_FETCH_LIMIT = 200;
const MAX_LIMIT = 200;

export interface SiteTextPrismaLike {
  seoWritingDocument: {
    findMany(args: {
      where: {
        siteId: string;
        id: { not: string };
        status: { not: string };
        content: { not: string };
      };
      orderBy: ({ updatedAt: "desc" } | { id: "asc" })[];
      take: number;
      select: { id: true; title: true; keyword: true; content: true; updatedAt: true };
    }): Promise<SiteTextRow[]>;
  };
}

/** Chargeur adossé à `SeoWritingDocument` ; `limit` est borné entre 1 et 200. */
export function createPrismaSiteTextLoader(prisma?: SiteTextPrismaLike): SiteTextLoader {
  let client = prisma;
  return async (siteId, excludeDocId, limit) => {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as SiteTextPrismaLike;
    const take = Number.isFinite(limit) ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit))) : SITE_TEXT_FETCH_LIMIT;
    const rows = await client.seoWritingDocument.findMany({
      where: { siteId, id: { not: excludeDocId }, status: { not: "GENERATING" }, content: { not: "" } },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take,
      select: { id: true, title: true, keyword: true, content: true, updatedAt: true },
    });
    return rows.map((r) => ({ id: r.id, title: r.title, keyword: r.keyword, content: r.content, updatedAt: r.updatedAt }));
  };
}
