import { apiHandler, HttpError } from "@/lib/http";
import { previewReportHtml } from "@/lib/seo/reports/produce";
import { getReport } from "@/lib/seo/reports/service";
import { reportPeriodSchema, type ReportPeriod } from "@/lib/seo/reports/types";

export const dynamic = "force-dynamic";

/** Rien n'est exécutable dans l'aperçu : aucune ressource externe, aucun script, page isolée. */
const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

/** Période facultative : `?debut=AAAA-MM-JJ&fin=AAAA-MM-JJ` (les deux ensemble, ou aucune). */
function parsePeriod(sp: URLSearchParams): ReportPeriod | undefined {
  const start = sp.get("debut");
  const end = sp.get("fin");
  if (start === null && end === null) return undefined;
  if (start === null || end === null) throw new HttpError(400, "Indiquez le début et la fin de la période.");
  return reportPeriodSchema.parse({ start, end });
}

/** Aperçu HTML du rapport, sans résumé automatique ni coût. */
export const GET = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/rapports/[reportId]/apercu">) => {
  const { siteId, reportId } = await ctx.params;
  const period = parsePeriod(new URL(req.url).searchParams);
  await getReport(siteId, reportId); // 404 si le rapport n'est pas de ce site
  const html = await previewReportHtml(siteId, reportId, period);
  return new Response(html, { status: 200, headers: HEADERS });
});
