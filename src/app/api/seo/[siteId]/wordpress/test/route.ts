import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { SMALL_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { json, wordpressHandler } from "@/lib/seo/wordpress/route-kit";
import { testConnection } from "@/lib/seo/wordpress/service";

export const dynamic = "force-dynamic";

/** Teste la connexion enregistrée (corps vide) ou des valeurs saisies. Toujours 200 : l'échec est dans `ok: false`. */
export const POST = wordpressHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/wordpress/test">) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req, { maxBytes: SMALL_BODY_MAX_BYTES, allowEmpty: true });
  return json(await testConnection(siteId, body));
});
