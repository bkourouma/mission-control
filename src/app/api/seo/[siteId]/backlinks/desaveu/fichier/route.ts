import { buildDisavowFile, disavowFilename } from "@/lib/seo/backlinks/disavow";
import { createDisavowStore } from "@/lib/seo/backlinks/disavow-store";
import { CodedHttpError, NO_STORE, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";

export const dynamic = "force-dynamic";

/**
 * Fichier de désaveu au format de l'outil de Google (texte UTF-8, en pièce jointe). Lecture seule : rien n'est envoyé à Google.
 * 409 `no_data` si la liste est vide.
 */
export const GET = keywordRoute(async (_req: Request, ctx: RouteContext<"/api/seo/[siteId]/backlinks/desaveu/fichier">) => {
  const { siteId } = await ctx.params;
  const site = await loadKeywordSite(siteId);
  const entries = await createDisavowStore().list(site.id);
  if (entries.length === 0) {
    throw new CodedHttpError(409, "La liste de désaveu est vide : ajoutez d'abord des domaines ou des pages.", "no_data");
  }
  const now = new Date();
  return new Response(buildDisavowFile({ siteDomain: site.domain, entries, generatedAt: now }), {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${disavowFilename(site.domain, now)}"`,
    },
  });
});
