import { apiHandler, readJson } from "@/lib/http";
import { getAuditSettings, updateAuditSettings } from "@/lib/seo/audit/schedule-settings";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** Réglages d'audit du site (valeurs par défaut sans ligne). Réponse : `{ settings }` ; `hasCredentials` seulement, jamais d'identifiants. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/settings">) => {
  const { siteId } = await ctx.params;
  const settings = await getAuditSettings(siteId);
  return Response.json({ settings }, { headers: NO_STORE });
});

/**
 * Mise à jour partielle des réglages. `credentials` : objet = remplace (chiffré), null = efface, absent = intact.
 * Validation par la bibliothèque (400 avec le premier message français), site inconnu = 404.
 */
export const PATCH = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/settings">) => {
  const { siteId } = await ctx.params;
  const settings = await updateAuditSettings(siteId, await readJson(req));
  return Response.json({ settings }, { headers: NO_STORE });
});
