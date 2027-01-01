/**
 * Référence d'une mise en ligne : les positions DÉJÀ en base avant elle, pour les mots-clés suivis dont la page est concernée.
 * Aucun relevé n'est demandé (aucune dépense). L'instantané est écrit une seule fois et ne change plus ; `results` n'est jamais copié.
 */
import { measureCheck } from "@/lib/seo/rank-measure";
import { prisma } from "@/lib/db";
import { RANK_DEVICES, UNKNOWN_LOCATION_CODE } from "@/lib/seo/rank-types";
import { releasePageKey, type DetectedRelease } from "./detect";
import { BASELINE_MAX_AGE_DAYS, type BaselineEntry, type ReleaseBaseline } from "./types";

const DAY_MS = 86_400_000;

/** null : aucun mot-clé suivi ne concerne les pages de la mise en ligne (rien à figer). */
export async function buildBaseline(release: Pick<DetectedRelease, "siteId" | "pages" | "releasedAt">, now: Date): Promise<ReleaseBaseline | null> {
  const keywords = await prisma.seoKeyword.findMany({
    where: { seoSiteId: release.siteId, status: "TRACKED" },
    select: { id: true, query: true, page: true, locationCode: true, languageCode: true, seoSite: { select: { language: true } } },
    orderBy: [{ query: "asc" }, { id: "asc" }],
  });
  if (keywords.length === 0) return null;
  const checks = await prisma.seoRankCheck.findMany({
    where: {
      keyword: { seoSiteId: release.siteId, status: "TRACKED" },
      status: { not: "ERREUR" },
      checkedAt: { lte: release.releasedAt, gte: new Date(release.releasedAt.getTime() - BASELINE_MAX_AGE_DAYS * DAY_MS) },
    },
    select: { keywordId: true, device: true, locationCode: true, languageCode: true, checkedAt: true, position: true, url: true, status: true, depthRead: true },
    orderBy: [{ checkedAt: "desc" }, { id: "desc" }],
  });
  const byKeyword = new Map<string, typeof checks>();
  for (const c of checks) {
    const list = byKeyword.get(c.keywordId);
    if (list) list.push(c);
    else byKeyword.set(c.keywordId, [c]);
  }

  const pages = new Set(release.pages);
  const concerns = (raw: string | null) => {
    const key = releasePageKey(raw);
    return key !== null && pages.has(key);
  };
  const entries: BaselineEntry[] = [];
  for (const keyword of keywords) {
    const own = byKeyword.get(keyword.id) ?? [];
    if (!concerns(keyword.page) && !own.some((c) => concerns(c.url))) continue;
    // Les deux appareils sont comparés au même lieu : celui du mot-clé, sinon celui de son dernier relevé.
    const locationCode = keyword.locationCode ?? own[0]?.locationCode ?? UNKNOWN_LOCATION_CODE;
    for (const device of RANK_DEVICES) {
      // Un relevé non mesuré ne devient jamais un « hors top 100 » de référence.
      const check = own.find((c) => c.device === device && c.locationCode === locationCode && measureCheck(c) !== "unknown");
      entries.push({
        keywordId: keyword.id,
        query: keyword.query,
        device,
        locationCode,
        languageCode: check?.languageCode ?? keyword.languageCode ?? own[0]?.languageCode ?? keyword.seoSite?.language ?? "fr",
        point: check ? { checkedAt: check.checkedAt.toISOString(), position: check.position, url: check.url, suspect: check.status === "SUSPECT" } : null,
      });
    }
  }
  return entries.length === 0 ? null : { version: 1, capturedAt: now.toISOString(), entries };
}
