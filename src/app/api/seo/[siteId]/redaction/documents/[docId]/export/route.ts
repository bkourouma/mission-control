import type { NextRequest } from "next/server";
import { HttpError } from "@/lib/http";
import { getDocument, getVersion } from "@/lib/seo/writing/documents";
import { exportDocx, exportFileName, exportHtml } from "@/lib/seo/writing/export";
import { loadSite, NO_STORE_HEADERS, writingHandler } from "@/lib/seo/writing/route-kit";
import { buildStructuredData } from "@/lib/seo/writing/structured-data";

export const dynamic = "force-dynamic";

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Encodage de la forme `filename*` (RFC 5987) : tout ce qui n'est pas un caractère sûr est codé en pourcentage. */
const encodeRfc5987 = (value: string): string => encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Télécharge le contenu enregistré (ou celui d'une version avec `?version=`) en .docx ou en .html. */
export const GET = writingHandler(async (req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/export">) => {
  const { siteId, docId } = await ctx.params;
  const site = await loadSite(siteId);
  const format = req.nextUrl.searchParams.get("format");
  if (format !== "docx" && format !== "html") throw new HttpError(400, "Choisissez un format d'export : docx ou html.");
  const document = await getDocument(site.id, docId);
  const versionId = req.nextUrl.searchParams.get("version");
  const source = versionId ? await getVersion(site.id, docId, versionId) : document;
  const title = source.title.trim() || document.title.trim() || document.keyword;
  const name = exportFileName(title, format);

  // La fiche de publication (titre SEO, méta, slug, auteur, sources, JSON-LD) est celle du document, même avec `?version=` ;
  // un document antérieur (champs nuls) s'exporte sans ces éléments.
  const publication = {
    seoTitle: document.seoTitle,
    metaDescription: document.metaDescription,
    slug: document.slug,
    authorName: document.authorName,
    authorBio: document.authorBio,
    sources: document.sources,
    // Pas encore enregistré depuis ce lot (document neuf ou antérieur) : JSON-LD calculé à la volée, sans écriture en base.
    structuredData:
      document.structuredData ??
      JSON.stringify(
        buildStructuredData({
          title: document.title,
          seoTitle: document.seoTitle,
          metaDescription: document.metaDescription,
          authorName: document.authorName,
          authorBio: document.authorBio,
          sources: document.sources,
          html: document.content,
          createdAt: document.createdAt,
          updatedAt: document.updatedAt,
          languageCode: document.languageCode,
          site: { name: site.name || site.domain, domain: site.domain },
        }),
      ),
  };
  const body = format === "docx" ? new Uint8Array(await exportDocx(title, source.content, publication)) : exportHtml(title, source.content, publication);
  return new Response(body, {
    status: 200,
    headers: {
      ...NO_STORE_HEADERS,
      "Content-Type": format === "docx" ? DOCX_TYPE : "text/html; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name.ascii}"; filename*=UTF-8''${encodeRfc5987(name.utf8)}`,
    },
  });
});
