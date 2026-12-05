import { apiHandler, HttpError } from "@/lib/http";
import { assertFilterSize, DEFAULT_PAGE_COLUMNS, pageQueryInputSchema, queryAuditPages } from "@/lib/seo/audit/page-query";
import { loadGscMetricsForAudit } from "@/lib/seo/audit/gsc-impact";
import { readBoundedJson, textParam } from "@/lib/seo/audit/score-route";
import { resolveExportContext } from "../context";
import { buildCsv, csvResponse, exportFilename } from "../csv";
import { collectPaged, pageHeaders, pagesToRows, truncationRow } from "../rows";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/audit/export/pages">;
type PageInput = ReturnType<typeof pageQueryInputSchema.parse>;

/** Construit le CSV (commun au GET et au POST) : toutes les pages de résultats, plafond de 50 000 lignes. */
async function exportPages(siteId: string, auditParams: URLSearchParams, input: PageInput): Promise<Response> {
  const { auditId, domain } = await resolveExportContext(siteId, auditParams);
  let columns: string[] = [...new Set(input.columns && input.columns.length > 0 ? input.columns : DEFAULT_PAGE_COLUMNS)];
  const rows: Record<string, unknown>[] = [];
  let truncated = false;
  let withGsc = false;
  if (auditId) {
    // Métriques Search Console chargées UNE fois pour tous les paquets de 200 lignes.
    const gscMetrics = await loadGscMetricsForAudit(siteId, auditId);
    const found = await collectPaged(async (page, pageSize) => {
      const res = await queryAuditPages({ auditId, filter: input.filter, columns, sort: input.sort, page, pageSize, gscMetrics });
      columns = res.columns;
      withGsc = res.hasGscData;
      return { rows: res.rows as Record<string, unknown>[], total: res.total };
    });
    rows.push(...found.rows);
    truncated = found.truncated;
  }
  const lines = pagesToRows(columns, rows, withGsc);
  if (truncated) lines.push(truncationRow());
  return csvResponse(buildCsv(pageHeaders(columns, withGsc), lines), exportFilename(domain, "pages"), truncated);
}

/**
 * CSV des pages filtrées de l'explorateur : `?audit=&filtre=<JSON>&colonnes=a,b&tri=champ:asc|desc`.
 * Mêmes paramètres et mêmes validations que la route JSON `pages` ; toutes les pages de résultats sont parcourues
 * (200 par appel), plafond de 50 000 lignes (mention en dernière ligne et en-tête `X-Export-Truncated: 1`).
 * Pour un filtre trop long pour une adresse, utiliser POST.
 */
export const GET = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const sp = new URL(req.url).searchParams;
  assertFilterSize(sp.get("filtre"));
  const colonnes = textParam(sp, "colonnes");
  const tri = textParam(sp, "tri");
  let sort: { field: string; dir: string } | undefined;
  if (tri) {
    const i = tri.lastIndexOf(":");
    sort = i < 0 ? { field: tri, dir: "asc" } : { field: tri.slice(0, i), dir: tri.slice(i + 1) };
  }
  const input = pageQueryInputSchema.parse({
    filter: textParam(sp, "filtre"),
    columns: colonnes ? colonnes.split(",").map((c) => c.trim()).filter(Boolean) : undefined,
    sort,
  });
  return exportPages(siteId, sp, input);
});

/** Même export en corps JSON `{ audit?, filter?, columns?, sort? }` (filtre au-delà de la taille d'une adresse). Réponse : le même CSV. */
export const POST = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req);
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Le corps doit être un objet JSON.");
  const b = body as Record<string, unknown>;
  if (b.audit !== undefined && b.audit !== null && typeof b.audit !== "string") throw new HttpError(400, "« audit » doit être un identifiant (texte).");
  assertFilterSize(b.filter);
  const input = pageQueryInputSchema.parse({ filter: b.filter, columns: b.columns ?? undefined, sort: b.sort ?? undefined });
  const auditParams = new URLSearchParams();
  if (typeof b.audit === "string" && b.audit.trim()) auditParams.set("audit", b.audit.trim());
  return exportPages(siteId, auditParams, input);
});
