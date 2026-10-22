import { apiHandler } from "@/lib/http";
import { createAlertRule, listAlertRules } from "@/lib/seo/alerts/rules-admin";
import { readBoundedJson } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const BODY_MAX_BYTES = 16 * 1024;

/** Règles personnalisées du site. Réponse : `{ rules }`. */
export const GET = apiHandler(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/regles">) => {
  const { siteId } = await ctx.params;
  return Response.json({ rules: await listAlertRules(siteId) }, { headers: NO_STORE });
});

/** Crée une règle (201, réponse `{ rule }`). 409 au-delà de 10 règles ; 400 si le mot-clé n'est pas celui du site. */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/alertes/regles">) => {
  const { siteId } = await ctx.params;
  const rule = await createAlertRule(siteId, await readBoundedJson(req, { maxBytes: BODY_MAX_BYTES }));
  return Response.json({ rule }, { status: 201, headers: NO_STORE });
});
