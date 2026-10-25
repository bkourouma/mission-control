import type { NextRequest } from "next/server";
import { originalityHandler } from "@/lib/seo/originality/route-kit";
import { produceOriginalityReportPdf } from "@/lib/seo/originality/report-pdf/service";
import { PDF_CHROMIUM_MISSING_MESSAGE, PDF_FAILED_MESSAGE, ReportPdfError } from "@/lib/seo/reports/pdf/launcher";
import { json } from "@/lib/seo/writing/route-kit";

export const dynamic = "force-dynamic";

/**
 * PDF « Rapport d'originalité » du dernier relevé du texte. Lecture seule : aucune dépense, aucun effet de bord.
 * 404 (site, texte ou relevé inconnu), 503 `pdf_unavailable` (Chromium introuvable), 500 (échec de production).
 */
export const GET = originalityHandler(async (_req: NextRequest, ctx: RouteContext<"/api/seo/[siteId]/redaction/documents/[docId]/originalite/rapport-pdf">) => {
  const { siteId, docId } = await ctx.params;
  try {
    const { pdf, fileName } = await produceOriginalityReportPdf(siteId, docId);
    return new Response(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Content-Length": String(pdf.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof ReportPdfError) {
      if (err.message === PDF_CHROMIUM_MISSING_MESSAGE) return json({ error: PDF_CHROMIUM_MISSING_MESSAGE, code: "pdf_unavailable" }, 503);
      return json({ error: err.message || PDF_FAILED_MESSAGE, code: "pdf_failed" }, 500);
    }
    throw err;
  }
});
