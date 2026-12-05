import { z } from "zod";
import { checkCompetitorSitemapOnDemand, loadCompetitorNewPages } from "@/lib/seo/competitors-pages";
import { checkResultMessage, PagesCheckRefusal } from "@/lib/seo/competitors-pages-logic";
import { CodedHttpError, jsonNoStore, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { HttpError, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ competitorId: z.string().trim().min(1, "Concurrent manquant.").max(100, "Identifiant de concurrent invalide.") });

/**
 * Veille gratuite des pages des concurrents (différence de sitemap) : par concurrent suivi, statut du dernier contrôle,
 * nombre de pages connues et nouvelles pages des 30 derniers jours. Lecture seule, aucun réseau. 404 si le site est inconnu.
 */
export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/pages">) => {
  const { siteId } = await ctx.params;
  await loadKeywordSite(siteId);
  const report = await loadCompetitorNewPages(siteId);
  // Le site a pu disparaître entre les deux lectures : même réponse qu'un site inconnu.
  if (!report) return jsonNoStore({ error: "Site introuvable." }, 404);
  return jsonNoStore(report);
});

/**
 * « Vérifier maintenant » : corps `{ competitorId }`. Lit le sitemap PUBLIC de ce concurrent (gratuit, robots.txt respecté) et
 * renvoie `{ result, message }`. Refus : 404 site ou concurrent inconnu, 409 site archivé (`site_archived`) ou contrôle déjà en
 * cours (`already_running`), 429 `too_soon` si le concurrent a été vérifié il y a moins de 10 minutes (anti-abus, délai dans
 * `Retry-After`). Un échec réseau du concurrent n'est pas une erreur de la route : 200 avec `result.status = "error"`.
 */
export const POST = keywordRoute(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/concurrents/pages">) => {
  const { siteId } = await ctx.params;
  await loadKeywordSite(siteId, { write: true });
  const { competitorId } = bodySchema.parse(await readJson(req));
  try {
    const result = await checkCompetitorSitemapOnDemand({ siteId, competitorId });
    return jsonNoStore({ result, message: checkResultMessage(result) });
  } catch (error) {
    if (!(error instanceof PagesCheckRefusal)) throw error;
    if (error.code === "not_found") throw new HttpError(404, error.message);
    if (error.code === "too_soon") {
      const res = jsonNoStore({ error: error.message, code: error.code }, 429);
      if (error.retryAfterSeconds) res.headers.set("Retry-After", String(error.retryAfterSeconds));
      return res;
    }
    throw new CodedHttpError(409, error.message, error.code);
  }
});
