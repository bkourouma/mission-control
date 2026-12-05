import type { NextRequest } from "next/server";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { SMALL_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { json, wordpressHandler } from "@/lib/seo/wordpress/route-kit";
import { prisma } from "@/lib/db";
import { wpErrorUserMessage } from "@/lib/seo/wordpress/errors";
import { getPublishState, loadWordPressPublicationClient, publishDocument } from "@/lib/seo/wordpress/service";
import { WordPressError } from "@/lib/seo/wordpress/types";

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
  try {
    return json(await publishDocument(siteId, docId, body, { writeSeoPluginFields: true }));
  } catch (err) {
    if (err instanceof WordPressError && err.code === "ALREADY_LIVE") {
      // Même statut (409) et même code qu'avant ; on ajoute l'adresse publique de l'article si WordPress la donne.
      const liveUrl = await liveUrlOf(siteId, docId);
      return json({ error: wpErrorUserMessage(err), code: err.code, ...(liveUrl ? { liveUrl } : {}) }, 409);
    }
    throw err;
  }
});

/** Adresse publique (http/https) de l'article déjà en ligne, relue en lecture seule ; `null` si inconnue. Ne lève jamais. */
async function liveUrlOf(siteId: string, docId: string): Promise<string | null> {
  try {
    const doc = await prisma.seoWritingDocument.findFirst({ where: { siteId, id: docId }, select: { wpPostId: true } });
    if (!doc?.wpPostId) return null;
    const { client } = await loadWordPressPublicationClient(siteId);
    const { link } = await client.getPublicationPost(doc.wpPostId);
    return /^https?:\/\//i.test(link) ? link : null;
  } catch {
    return null;
  }
}
