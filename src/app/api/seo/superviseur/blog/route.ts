import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { resolveBlogProfile } from "@/lib/seo/superviseur/blog/site-profiles";
import { BlogCreationRefusee, createKeywordBlogRecommendation } from "@/lib/seo/superviseur/collecteurs/blog";
import { json, superviseurHandler } from "@/lib/seo/superviseur/executeurs/http";
import type { BlogSiteOptionDto, CreateBlogTasksResponseDto, CreatedBlogTaskItemDto } from "@/components/seo/superviseur/types";
import { toRecommendationDtoAvecSite } from "../recommandations/serialisation";

export const dynamic = "force-dynamic";

const MAX_KEYWORDS_PER_CALL = 10;
const MAX_TRACKED_KEYWORDS_PER_SITE = 30;

function extractStringList(pluralValue: unknown, singularValue: unknown): string[] {
  const raw: unknown[] = [];
  if (Array.isArray(pluralValue)) {
    raw.push(...pluralValue);
  } else if (typeof pluralValue === "string") {
    raw.push(...pluralValue.split(/[\n\r,;]+/));
  }
  if (typeof singularValue === "string") {
    raw.push(singularValue);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * GET /api/seo/superviseur/blog
 * Retourne la liste des sites non archivés disposant d'un profil de blog valide
 * (`resolveBlogProfile(site.domain, site.name).isGeneric !== true`), avec leur format,
 * chemin de fichier cible, mots-clés par défaut et mots-clés suivis en base (jusqu'à 30 par site).
 */
export const GET = superviseurHandler(async () => {
  const dbSites = await prisma.site.findMany({
    where: { archivedAt: null },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      domain: true,
      umamiWebsiteId: true,
    },
  });

  const validSites = dbSites
    .map((site) => ({
      site,
      profile: resolveBlogProfile(site.domain, site.name),
    }))
    .filter(({ profile }) => !profile.isGeneric && Boolean(profile.repoFullName));

  const sites: BlogSiteOptionDto[] = await Promise.all(
    validSites.map(async ({ site, profile }) => {
      const seoKeywords = await prisma.seoKeyword.findMany({
        where: {
          OR: [
            { siteId: site.id },
            { seoSiteId: site.id },
            ...(site.umamiWebsiteId ? [{ siteId: site.umamiWebsiteId }] : []),
          ],
          status: { not: "REJECTED" },
        },
        orderBy: [{ updatedAt: "desc" }, { createdAt: "asc" }],
        take: MAX_TRACKED_KEYWORDS_PER_SITE,
        select: { id: true, query: true, status: true },
      });

      const trackedKeywords: string[] = [];
      const seenQueries = new Set<string>();
      for (const kw of seoKeywords) {
        const q = kw.query.trim();
        if (!q || seenQueries.has(q.toLowerCase())) continue;
        seenQueries.add(q.toLowerCase());
        trackedKeywords.push(q);
      }

      return {
        id: site.id,
        name: site.name,
        domain: site.domain,
        blogFormat: profile.formatKind,
        blogFilePath: profile.targetFilePath,
        defaultKeywords: [...profile.defaultKeywords],
        trackedKeywords,
        keywords: seoKeywords.map((k) => ({ id: k.id, query: k.query, status: k.status })),
      };
    })
  );

  return json({ sites });
});

/**
 * POST /api/seo/superviseur/blog
 * Crée à la demande une ou plusieurs recommandations de blog dans le superviseur à partir de mots-clés.
 * Corps : `{ siteIds?: string[], siteId?: string, keywords?: string[], keyword?: string, autoApply?: boolean }`.
 */
export const POST = superviseurHandler(async (req: Request) => {
  let body: Record<string, unknown>;
  try {
    const raw: unknown = await req.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error("invalid");
    }
    body = raw as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Corps de requête JSON invalide.");
  }

  const siteIds = extractStringList(body.siteIds, body.siteId);
  if (siteIds.length === 0) {
    throw new HttpError(400, "Sélectionnez au moins un site disposant d'un blog.");
  }

  const keywords = extractStringList(body.keywords, body.keyword);
  if (keywords.length === 0) {
    throw new HttpError(400, "Indiquez au moins un mot-clé non vide.");
  }
  if (keywords.length > MAX_KEYWORDS_PER_CALL) {
    throw new HttpError(400, `Vous pouvez indiquer au plus ${MAX_KEYWORDS_PER_CALL} mots-clés par envoi.`);
  }

  if (body.autoApply !== undefined && typeof body.autoApply !== "boolean") {
    throw new HttpError(400, "Le champ « autoApply » doit être un booléen.");
  }
  const autoApply = body.autoApply === true;

  // Vérification préalable que tous les sites demandés existent, ne sont pas archivés et ont un profil de blog valide
  const dbSites = await prisma.site.findMany({
    where: { id: { in: siteIds }, archivedAt: null },
    select: { id: true, name: true, domain: true },
  });
  const dbSiteById = new Map(dbSites.map((s) => [s.id, s]));

  for (const siteId of siteIds) {
    const site = dbSiteById.get(siteId);
    if (!site) {
      throw new HttpError(400, `Le site « ${siteId} » est introuvable ou archivé.`);
    }
    const profile = resolveBlogProfile(site.domain, site.name);
    if (profile.isGeneric || !profile.repoFullName) {
      throw new HttpError(400, `Le site « ${site.name} » (${site.domain}) ne dispose pas d'un profil de blog configuré.`);
    }
  }

  const created: CreatedBlogTaskItemDto[] = [];

  for (const siteId of siteIds) {
    for (const keyword of keywords) {
      const res = await createKeywordBlogRecommendation({
        siteId,
        keyword,
        autoApply,
      }).catch((err: unknown) => {
        // Refus attendu : message clair (422) plutôt qu'une erreur 500 opaque.
        if (err instanceof BlogCreationRefusee) {
          const siteName = dbSiteById.get(siteId)?.name ?? siteId;
          const done = created.length > 0 ? ` (${created.length} tâche(s) déjà créée(s) avant ce refus)` : "";
          throw new HttpError(422, `« ${keyword} » (${siteName}) : ${err.message}${done}`);
        }
        throw err;
      });
      const recDto = await toRecommendationDtoAvecSite(res.recommendation);
      created.push({
        siteId,
        keyword,
        recommendation: recDto,
        appliedResult: res.appliedResult
          ? {
              ok: true,
              status: res.appliedResult.status,
              actionRunId: res.appliedResult.actionRunId,
              recommendation: await toRecommendationDtoAvecSite(res.appliedResult.recommendation),
            }
          : null,
      });
    }
  }

  const response: CreateBlogTasksResponseDto = {
    created,
    count: created.length,
  };

  return json(response, 201);
});
