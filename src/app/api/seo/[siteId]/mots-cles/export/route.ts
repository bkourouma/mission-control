/**
 * Export CSV / XLSX des mots-clés : idées d'une recherche déjà faite, ou éléments d'une liste du site.
 *
 * GET : paramètres d'adresse ; POST : corps JSON avec les mêmes champs (filtre trop long pour une adresse) — voir export-params.ts.
 * L'export ne facture JAMAIS : les idées sont relues dans le cache (`execute: false`) ; sans recherche en cache, 409 `search_not_cached`.
 * Les idées ou éléments exportés sont ceux de la sélection éventuelle (POST), du filtre et du tri, toutes pages confondues, coupés à `EXPORT_MAX_ROWS`.
 */
import { CodedHttpError, keywordRoute, loadKeywordSite } from "@/lib/seo/keywords-research/route-helpers";
import { readBoundedJson } from "@/lib/seo/audit/score-route";
import { getKeywordEngine } from "@/lib/seo/keywords-research/service-default";
import { getKeywordList } from "@/lib/seo/keywords-research/lists";
import { listItemToRow, sortRows } from "@/lib/seo/keywords-research/filters";
import { applyKeywordFilter, normalizeKeyword } from "@/lib/seo/keywords-research/types";
import {
  buildKeywordCsv,
  buildKeywordXlsx,
  csvResponse,
  exportFilename,
  ideaToExportRow,
  limitExportRows,
  listItemToExportRow,
  resolveExportColumns,
  xlsxResponse,
  type ExportRow,
} from "@/lib/seo/keywords-research/export";
import { EXPORT_BODY_MAX_BYTES, exportParamsFromBody, exportParamsFromSearchParams, type ExportParams } from "./export-params";

export const dynamic = "force-dynamic";

type Ctx = RouteContext<"/api/seo/[siteId]/mots-cles/export">;

const NOT_CACHED = "Cette recherche n'a pas encore été faite : lancez-la d'abord dans l'onglet Idées.";

interface Source {
  label: string;
  sheetName: string;
  rows: ExportRow[];
}

async function ideasSource(params: ExportParams): Promise<Source> {
  const search = params.search;
  if (!search) throw new CodedHttpError(400, "La recherche à exporter est incomplète.", "invalid_param");
  const envelope = await getKeywordEngine().ideas({
    query: search.query,
    locationCode: search.locationCode,
    languageCode: search.languageCode,
    mode: search.mode,
    limit: search.limit,
    execute: false,
    refresh: false,
  });
  const data = envelope.data;
  if (!data || envelope.status !== "ready") throw new CodedHttpError(409, NOT_CACHED, "search_not_cached");
  const place = { locationCode: search.locationCode, languageCode: search.languageCode };
  const selection = params.keywords ? new Set(params.keywords) : null;
  const filtered = applyKeywordFilter(data.ideas, params.filter);
  const chosen = selection ? filtered.filter((idea) => selection.has(normalizeKeyword(idea.keyword))) : filtered;
  const kept = sortRows(chosen, params.sort);
  return {
    label: search.query,
    sheetName: `Idées - ${search.query}`,
    rows: kept.map((idea) => ideaToExportRow(idea, place, { collectedAt: data.collectedAt })),
  };
}

async function listSource(siteId: string, params: ExportParams): Promise<Source> {
  if (!params.listId) throw new CodedHttpError(400, "La liste à exporter est incomplète.", "invalid_param");
  const { list, items } = await getKeywordList(siteId, params.listId);
  const filterable = items.map((item) => ({ item, ...listItemToRow(item) }));
  const selection = params.keywords ? new Set(params.keywords) : null;
  const filtered = applyKeywordFilter(filterable, params.filter);
  const chosen = selection ? filtered.filter((row) => selection.has(normalizeKeyword(row.item.keyword))) : filtered;
  const kept = sortRows(chosen, params.sort);
  return { label: list.name, sheetName: list.name, rows: kept.map((row) => listItemToExportRow(row.item)) };
}

async function exportKeywords(siteId: string, params: ExportParams): Promise<Response> {
  const site = await loadKeywordSite(siteId);
  const columns = resolveExportColumns(params.columns);
  const source = params.source === "idees" ? await ideasSource(params) : await listSource(site.id, params);
  const { rows, truncated } = limitExportRows(source.rows);
  const filename = exportFilename(params.source, source.label, params.format, new Date());
  if (params.format === "xlsx") return xlsxResponse(await buildKeywordXlsx(columns, rows, source.sheetName), filename, truncated);
  return csvResponse(buildKeywordCsv(columns, rows), filename, truncated);
}

/**
 * `?source=idees&q=&lieu=&langue=&mode=&limite=` ou `?source=liste&liste=<id>`, puis `format=csv|xlsx`, `colonnes=a,b`,
 * `tri=volume:desc` et les paramètres de filtre (`volMin`, `kdMax`, `intentions`, `inclure`, `exclure`...).
 */
export const GET = keywordRoute(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  return exportKeywords(siteId, exportParamsFromSearchParams(new URL(req.url).searchParams));
});

/**
 * Même export en corps JSON (mêmes champs ; `colonnes` en tableau ; filtre dans l'objet `filtre`).
 * `keywords` (facultatif, 1 à 5 000 mots-clés) restreint l'export à cette sélection, après le filtre ; les mots-clés absents de la source
 * sont ignorés.
 */
export const POST = keywordRoute(async (req: Request, ctx: Ctx) => {
  const { siteId } = await ctx.params;
  return exportKeywords(siteId, exportParamsFromBody(await readBoundedJson(req, { maxBytes: EXPORT_BODY_MAX_BYTES })));
});
