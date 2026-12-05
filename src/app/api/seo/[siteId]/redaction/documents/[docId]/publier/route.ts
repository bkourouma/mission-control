import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { SMALL_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { json, wordpressHandler } from "@/lib/seo/wordpress/route-kit";
import { getPublishState, publishDocument } from "@/lib/seo/wordpress/service";

export const dynamic = "force-dynamic";

/** Ce que l'écran doit savoir pour proposer l'envoi (connexion, statut du texte, envoi précédent). */
export const GET = wordpressHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/publier">) => {
  const { siteId, docId } = await ctx.params;
  return json(await getPublishState(siteId, docId));
});

/** Envoie le texte VALIDÉ vers WordPress, TOUJOURS en brouillon (un second envoi met à jour le même article). */
export const POST = wordpressHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/publier">) => {
  const { siteId, docId } = await ctx.params;
  const body = await readBoundedJson(req, { maxBytes: SMALL_BODY_MAX_BYTES });
  return json(await publishDocument(siteId, docId, body, { writeSeoPluginFields: true }));
});
