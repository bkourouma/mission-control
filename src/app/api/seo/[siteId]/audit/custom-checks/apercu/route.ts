import { apiHandler, HttpError } from "@/lib/http";
import { previewCustomCheck } from "@/lib/seo/audit/custom-checks";
import { assertFilterSize, filterToWhere } from "@/lib/seo/audit/page-query";
import { jsonNoStore, readBoundedJson, resolveReadableAudit, textParam } from "@/lib/seo/audit/score-route";
import { parsePageFilter } from "@/lib/seo/audit/types-filter";

export const dynamic = "force-dynamic";

/** Aperçu d'un filtre (`{ filter }`) : nombre de pages de l'audit lisible (`?audit=`) qui correspondent. Rien n'est enregistré. */
export const POST = apiHandler(async (req: Request, ctx: RouteContext<"/api/seo/[siteId]/audit/custom-checks/apercu">) => {
  const { siteId } = await ctx.params;
  const body = await readBoundedJson(req);
  const raw = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>).filter : undefined;
  if (raw === undefined || raw === null) throw new HttpError(400, "Le filtre est obligatoire.");
  assertFilterSize(raw);
  const parsed = parsePageFilter(raw);
  if (!parsed.ok) throw new HttpError(400, parsed.error);
  try {
    filterToWhere(parsed.filter);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : "Filtre non pris en charge.");
  }
  const audit = await resolveReadableAudit(siteId, textParam(new URL(req.url).searchParams, "audit"));
  if (!audit) return jsonNoStore({ audit: null, matchCount: 0 });
  const { matchCount } = await previewCustomCheck(audit.id, parsed.filter);
  return jsonNoStore({ audit: audit.id, matchCount });
});
