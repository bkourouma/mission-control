import type { NextRequest } from "next/server";
import { z } from "zod";
import { getDocument } from "@/lib/seo/writing/documents";
import { planInternalLinks } from "@/lib/seo/writing/internal-links";
import { loadSiteLinkIndex } from "@/lib/seo/writing/internal-links-service";
import { json, loadSite, readBody, writingHandler, WRITING_BODY_MAX_BYTES } from "@/lib/seo/writing/route-kit";
import { MAX_CONTENT_LENGTH, MAX_TITLE_LENGTH } from "@/lib/seo/writing/types";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  html: z
    .string({ error: "Le contenu doit être un texte." })
    .max(MAX_CONTENT_LENGTH, `Le contenu ne peut pas dépasser ${MAX_CONTENT_LENGTH} caractères.`)
    .optional(),
  title: z
    .string({ error: "Le titre doit être un texte." })
    .max(MAX_TITLE_LENGTH, `Le titre ne peut pas dépasser ${MAX_TITLE_LENGTH} caractères.`)
    .optional(),
});

/**
 * Maillage interne calculé (sans IA, sans appel externe, aucune écriture) : liens à ajouter dans le texte (`outgoing`),
 * pages du site qui devraient pointer vers l'article (`incoming`) et adresses connues pour le contrôle SEO (`knownUrls`).
 *
 * Corps facultatif `{ html?, title? }` : le texte courant de l'éditeur (2 Mio au plus) ; sans corps, ou pour un champ absent,
 * le contenu et le titre enregistrés du document sont utilisés. Document d'un autre site : 404.
 *
 * Réponse : `{ status: "no_audit" | "ok", auditFinishedAt, pageCount, truncated, outgoing, incoming, knownUrls, alreadyLinkedUrls }`.
 * Sans audit réussi (ou détail purgé) : `status: "no_audit"`, `auditFinishedAt: null`, `pageCount: 0` et listes vides.
 */
export const POST = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/liens-internes">) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  const doc = await getDocument(site.id, docId);
  const input = await readBody(req, bodySchema, { maxBytes: WRITING_BODY_MAX_BYTES, allowEmpty: true });

  const index = await loadSiteLinkIndex(site.id);
  if (index.status === "no_audit") {
    return json({
      status: "no_audit",
      auditFinishedAt: null,
      pageCount: 0,
      truncated: false,
      outgoing: [],
      incoming: [],
      knownUrls: [],
      alreadyLinkedUrls: [],
    });
  }
  const plan = planInternalLinks(index.pages, {
    html: input.html ?? doc.content,
    title: input.title ?? doc.title,
    keyword: doc.keyword,
    sourceUrl: doc.sourceUrl,
    slug: doc.slug ?? null,
    siteDomain: site.domain,
  });
  return json({
    status: "ok",
    auditFinishedAt: index.auditFinishedAt,
    pageCount: index.pages.length,
    truncated: index.truncated,
    ...plan,
  });
});
