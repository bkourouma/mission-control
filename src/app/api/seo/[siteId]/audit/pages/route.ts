import { apiHandler, HttpError } from "@/lib/http";
import { assertFilterSize, DEFAULT_PAGE_COLUMNS, PAGE_SIZE_DEFAULT, pageQueryInputSchema, queryAuditPages } from "@/lib/seo/audit/page-query";
import { intParam, jsonNoStore, readBoundedJson, resolveReadableAudit, textParam } from "@/lib/seo/audit/score-route";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/audit/pages">;

/** Exécute la requête (déjà lue) sur l'audit lisible ; réponse `{ audit, total, page, pageSize, columns, rows }`. */
async function run(siteId: string, auditId: string | undefined, raw: Record<string, unknown>): Promise<Response> {
  assertFilterSize(raw.filter);
  const input = pageQueryInputSchema.parse(raw);
  const audit = await resolveReadableAudit(siteId, auditId);
  if (!audit) {
    return jsonNoStore({ audit: null, total: 0, page: input.page ?? 1, pageSize: input.pageSize ?? PAGE_SIZE_DEFAULT, columns: input.columns ?? [...DEFAULT_PAGE_COLUMNS], rows: [], hasGscData: false, gscStaleLastDay: null });
  }
  const res = await queryAuditPages({ auditId: audit.id, ...input });
  return jsonNoStore({ audit: audit.id, ...res });
}

/**
 * Explorateur de pages : `?audit=&filtre=<JSON encodé>&colonnes=a,b,c&tri=champ:asc|desc&page=&taille=`.
 * Pour un gros filtre, utiliser POST.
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
  return run(siteId, textParam(sp, "audit"), {
    filter: textParam(sp, "filtre"),
    columns: colonnes ? colonnes.split(",").map((c) => c.trim()).filter(Boolean) : undefined,
    sort,
    page: intParam(sp, "page", { min: 1 }),
    pageSize: intParam(sp, "taille", { min: 1, max: 200 }),
  });
});

/** Même requête en corps JSON `{ audit?, filter?, columns?, sort?, page?, pageSize? }`. */
export const POST = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req);
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Le corps doit être un objet JSON.");
  const b = body as Record<string, unknown>;
  if (b.audit !== undefined && b.audit !== null && typeof b.audit !== "string") throw new HttpError(400, "« audit » doit être un identifiant (texte).");
  const auditId = typeof b.audit === "string" && b.audit.trim() ? b.audit.trim() : undefined;
  return run(siteId, auditId, { filter: b.filter, columns: b.columns ?? undefined, sort: b.sort ?? undefined, page: b.page ?? undefined, pageSize: b.pageSize ?? undefined });
});
