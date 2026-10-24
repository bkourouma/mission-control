import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { SMALL_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { json, wordpressHandler } from "@/lib/seo/wordpress/route-kit";
import { deleteConnection, getConnection, saveConnection } from "@/lib/seo/wordpress/service";

export const dynamic = "force-dynamic";

/** Connexion WordPress du site : jamais d'identifiant dans la réponse, seulement « configuré ». */
export const GET = wordpressHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/wordpress">) => {
  return json(await getConnection((await ctx.params).siteId));
});

/** Enregistre l'adresse et les identifiants (chiffrés). */
export const PUT = wordpressHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/wordpress">) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req, { maxBytes: SMALL_BODY_MAX_BYTES });
  return json(await saveConnection(siteId, body));
});

export const DELETE = wordpressHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/wordpress">) => {
  await deleteConnection((await ctx.params).siteId);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
});
