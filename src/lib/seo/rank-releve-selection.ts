import type { PrismaClient } from "@/generated/prisma/client";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { ON_DEMAND_MAX_KEYWORDS } from "@/lib/seo/rank-releve-types";
import { RANK_DEVICES, type RankDevice } from "@/lib/seo/rank-types";

/**
 * Choix automatique des mots-clés d'un relevé de positions à la demande lancé par le centre de pilotage (sans sélection manuelle).
 *
 * RÈGLE : parmi les mots-clés SUIVIS (TRACKED) du site qui ont un lieu connu (`resolveKeywordPlace`), on prend au plus
 * `ON_DEMAND_MAX_KEYWORDS` mots-clés :
 *  1. d'abord ceux JAMAIS relevés (aucun relevé source « dataforseo » pour l'appareil choisi), du plus ancien au plus récent
 *     (date de création, puis identifiant) ;
 *  2. puis ceux relevés LE PLUS ANCIENNEMENT (dernière date de relevé la plus lointaine), départagés par date de création puis identifiant.
 * Les mots-clés sans lieu (pays inconnu) ne sont jamais choisis : le service les refuserait.
 */

/** Appareil du relevé hebdomadaire de référence : le premier de `RANK_DEVICES` (ordinateur). */
export const DEFAULT_RELEVE_DEVICE: RankDevice = RANK_DEVICES[0];

export interface SelectionKeyword {
  id: string;
  createdAt: Date;
  /** Le lieu du mot-clé (ou du site) est connu. */
  hasPlace: boolean;
  /** Dernier relevé DataForSEO de l'appareil choisi, null si jamais relevé. */
  lastCheckedAt: Date | null;
}

/** Fonction pure : applique la règle ci-dessus et renvoie les identifiants choisis, dans l'ordre. */
export function selectKeywordsToRelease(keywords: SelectionKeyword[], limit: number = ON_DEMAND_MAX_KEYWORDS): string[] {
  const ordered = keywords
    .filter((k) => k.hasPlace)
    .sort((a, b) => {
      const aNever = a.lastCheckedAt === null;
      const bNever = b.lastCheckedAt === null;
      if (aNever !== bNever) return aNever ? -1 : 1;
      if (a.lastCheckedAt && b.lastCheckedAt) {
        const d = a.lastCheckedAt.getTime() - b.lastCheckedAt.getTime();
        if (d !== 0) return d;
      }
      const c = a.createdAt.getTime() - b.createdAt.getTime();
      if (c !== 0) return c;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  return ordered.slice(0, Math.max(0, limit)).map((k) => k.id);
}

export interface KeywordSelection {
  /** Identifiants choisis (au plus 10). */
  keywordIds: string[];
  /** Nombre de mots-clés suivis du site (avec ou sans lieu). */
  trackedCount: number;
}

/**
 * Lecture groupée (un `findMany` des mots-clés suivis + un `groupBy` des relevés) puis sélection. `null` si le site est inconnu.
 */
export async function loadKeywordSelection(opts: { siteId: string; device: RankDevice; prisma?: PrismaClient; limit?: number }): Promise<KeywordSelection | null> {
  const db = opts.prisma ?? ((await import("@/lib/db")).prisma as unknown as PrismaClient);
  const site = await db.site.findUnique({ where: { id: opts.siteId }, select: { id: true, country: true, language: true } });
  if (!site) return null;
  const rows = await db.seoKeyword.findMany({
    where: { seoSiteId: site.id, status: "TRACKED" },
    select: { id: true, createdAt: true, locationCode: true, languageCode: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const lastChecks = await db.seoRankCheck.groupBy({
    by: ["keywordId"],
    where: { siteId: site.id, source: "dataforseo", device: opts.device },
    _max: { checkedAt: true },
  });
  const lastBy = new Map(lastChecks.map((r) => [r.keywordId, r._max.checkedAt ?? null]));
  const keywords: SelectionKeyword[] = rows.map((k) => ({
    id: k.id,
    createdAt: k.createdAt,
    hasPlace: resolveKeywordPlace(k, site) !== null,
    lastCheckedAt: lastBy.get(k.id) ?? null,
  }));
  return { keywordIds: selectKeywordsToRelease(keywords, opts.limit), trackedCount: rows.length };
}
