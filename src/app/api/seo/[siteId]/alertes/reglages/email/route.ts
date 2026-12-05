import { apiHandler } from "@/lib/http";
import { getSiteEmailSettings, updateSiteEmailSettings } from "@/lib/seo/alerts/email-settings";
import { readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 4 * 1024;

/** Réglages des alertes par e-mail du site (désactivées par défaut). Réponse : `{ email: { enabled, to } }`. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/reglages/email">) => {
  const { siteId } = await ctx.params;
  return Response.json({ email: await getSiteEmailSettings(siteId) }, { headers: NO_STORE });
});

/**
 * Enregistre les réglages d'e-mail. Corps partiel `{ enabled?, to? }` (au moins un champ) ; `to` vide ou null efface l'adresse.
 * Adresse invalide, ou activation sans adresse valide : 400. Réponse : `{ email }` complet.
 */
export const PUT = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/reglages/email">) => {
  const { siteId } = await ctx.params;
  const email = await updateSiteEmailSettings(siteId, await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  return Response.json({ email }, { headers: NO_STORE });
});
