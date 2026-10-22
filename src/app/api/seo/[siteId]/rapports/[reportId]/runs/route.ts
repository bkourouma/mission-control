import { apiHandler, HttpError } from "@/lib/http";
import { jsonNoStore, readBoundedJson } from "@/lib/seo/audit/score-route";
import { produceReportRun } from "@/lib/seo/reports/produce";
import { getReport, listRuns, MAX_RUNS_LIMIT } from "@/lib/seo/reports/service";
import { reportPeriodSchema, type ReportPeriod } from "@/lib/seo/reports/types";
import { SMALL_BODY_MAX_BYTES } from "../../limits";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/rapports/[reportId]/runs">;

/** `?limite=` : entier de 1 à 200 (50 par défaut, valeur du service). */
function parseLimit(raw: string | null): number | undefined {
  if (raw === null) return undefined;
  const n = /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_RUNS_LIMIT) throw new HttpError(400, `La limite doit être un nombre entier de 1 à ${MAX_RUNS_LIMIT}.`);
  return n;
}

/** Rapports produits, du plus récent au plus ancien : `{ runs }`. */
export const GET = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId, reportId } = await ctx.params;
  const limit = parseLimit(new URL(req.url).searchParams.get("limite"));
  return jsonNoStore({ runs: await listRuns(siteId, reportId, limit === undefined ? {} : { limit }) });
});

/** Produit un rapport à la demande. Corps facultatif `{ debut, fin }` (AAAA-MM-JJ) ; sans corps, période du modèle de période. 201 avec `{ run }`. */
export const POST = apiHandler(async (req: Request, ctx: Ctx) => {
  const { siteId, reportId } = await ctx.params;
  const body = await readBoundedJson(req, { allowEmpty: true, maxBytes: SMALL_BODY_MAX_BYTES });
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Corps de requête JSON invalide.");
  const fields = body as Record<string, unknown>;
  const keys = Object.keys(fields);
  if (keys.some((k) => k !== "debut" && k !== "fin")) throw new HttpError(400, "Seuls « debut » et « fin » sont acceptés.");
  let period: ReportPeriod | undefined;
  if (keys.length > 0) {
    if (fields.debut === undefined || fields.fin === undefined) throw new HttpError(400, "Indiquez le début et la fin de la période.");
    period = reportPeriodSchema.parse({ start: fields.debut, end: fields.fin });
  }
  await getReport(siteId, reportId); // 404 avant tout travail si le rapport n'est pas de ce site
  const run = await produceReportRun(siteId, reportId, period ? { period } : {});
  return jsonNoStore({ run }, 201);
});
