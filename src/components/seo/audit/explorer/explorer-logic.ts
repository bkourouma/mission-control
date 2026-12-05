import { AUDIT_PAGE_FIELD_KEYS, getPageField, type FilterGroup } from "@/lib/seo/audit/types-filter";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import { DEFAULT_EXPLORER_COLUMNS, EMPTY_CELL, formatCell, formatNumber, normalizeColumns, type ExplorerColumnKey } from "../columns-logic";
import { EXPLORER_PARAMS, buildExplorerSearch, readExplorerSearch, type ExplorerSortDirection } from "../filter-url";

/** Logique pure de l'écran « Explorateur de pages » : paramètres d'adresse, tri, pagination, libellés, export, lignes. */

export const PAGE_SIZE_OPTIONS = [25, 50, 100, 200] as const;
export const DEFAULT_PAGE_SIZE = 50;
export const PAGE_SIZE_PARAM = "taille";

/** État complet de l'affichage : ce qui détermine la requête (et donc l'adresse, hors filtre trop long). */
export type ExplorerView = {
  filter: FilterGroup | null;
  columns: ExplorerColumnKey[];
  sort: ExplorerColumnKey | null;
  dir: ExplorerSortDirection;
  page: number;
  pageSize: number;
};

export const DEFAULT_EXPLORER_VIEW: ExplorerView = {
  filter: null,
  columns: [...DEFAULT_EXPLORER_COLUMNS],
  sort: null,
  dir: "asc",
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
};

type SearchSource = URLSearchParams | Record<string, string | string[] | undefined>;

function premier(source: SearchSource, nom: string): string | undefined {
  if (source instanceof URLSearchParams) return source.get(nom) ?? undefined;
  const v = source[nom];
  return Array.isArray(v) ? v[0] : v;
}

/** Vrai si le champ peut servir de tri (les listes ne le peuvent pas). */
export function isSortableColumn(key: string): boolean {
  const f = getPageField(key);
  return !!f && f.type !== "list";
}

/** Clés de colonnes présentes dans le texte `colonnes` mais inconnues (ignorées à la lecture). */
export function unknownColumnKeys(raw: string | undefined): string[] {
  if (!raw) return [];
  const inconnues = raw
    .split(",")
    .map((k) => k.trim())
    .filter((k) => k !== "" && !getPageField(k));
  return [...new Set(inconnues)].map((k) => k.slice(0, 40));
}

/** Taille de page lue dans l'adresse : une des tailles permises, sinon 50. */
export function readPageSize(raw: string | undefined): number {
  const n = Number(raw);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_PAGE_SIZE;
}

export type ExplorerParams = ExplorerView & {
  /** Remarques en français sur les paramètres d'adresse ignorés (valeurs par défaut utilisées à la place). */
  notices: string[];
};

/** Lit l'état de l'explorateur dans l'adresse ; ne lève jamais d'exception, remplace toute valeur invalide par la valeur par défaut. */
export function readExplorerParams(source: SearchSource): ExplorerParams {
  const lu = readExplorerSearch(source);
  const notices: string[] = [];
  if (lu.filterError) notices.push(`${lu.filterError} Les pages s'affichent sans filtre.`);

  const inconnues = unknownColumnKeys(premier(source, EXPLORER_PARAMS.columns));
  if (inconnues.length > 0) {
    const pluriel = inconnues.length > 1;
    notices.push(`Colonne${pluriel ? "s" : ""} inconnue${pluriel ? "s" : ""} ignorée${pluriel ? "s" : ""} : ${inconnues.join(", ")}.`);
  }

  const brutTri = premier(source, EXPLORER_PARAMS.sort);
  let sort = lu.sort;
  if (brutTri && !sort) {
    notices.push("Le tri demandé n'existe pas : l'ordre par défaut est utilisé.");
  } else if (sort && !isSortableColumn(sort)) {
    notices.push("Le tri n'est pas possible sur une colonne de type liste : l'ordre par défaut est utilisé.");
    sort = null;
  }

  const brutTaille = premier(source, PAGE_SIZE_PARAM);
  const pageSize = readPageSize(brutTaille);
  if (brutTaille && String(pageSize) !== brutTaille.trim()) {
    notices.push(`La taille de page demandée n'est pas permise (${PAGE_SIZE_OPTIONS.join(", ")}) : ${DEFAULT_PAGE_SIZE} lignes par page.`);
  }

  return { filter: lu.filter, columns: [...lu.columns], sort, dir: sort ? lu.dir : "asc", page: lu.page, pageSize, notices };
}

/** Chaîne de requête de l'adresse (sans « ? ») : valeurs par défaut omises, filtre omis s'il est trop long pour l'adresse. */
export function buildViewSearch(view: ExplorerView): string {
  const p = new URLSearchParams(
    buildExplorerSearch({ filter: view.filter, columns: view.columns, page: view.page, sort: view.sort, dir: view.dir }),
  );
  if (view.pageSize !== DEFAULT_PAGE_SIZE && (PAGE_SIZE_OPTIONS as readonly number[]).includes(view.pageSize)) p.set(PAGE_SIZE_PARAM, String(view.pageSize));
  return p.toString();
}

/** Adresse de la page de l'explorateur pour cet état. */
export function buildViewHref(basePath: string, view: ExplorerView): string {
  const search = buildViewSearch(view);
  return search ? `${basePath}?${search}` : basePath;
}

/** Tri suivant au clic sur un en-tête : croissant, puis décroissant, puis ordre par défaut. */
export function nextSort(current: Pick<ExplorerView, "sort" | "dir">, key: ExplorerColumnKey): Pick<ExplorerView, "sort" | "dir"> {
  if (!isSortableColumn(key)) return { sort: current.sort, dir: current.dir };
  if (current.sort !== key) return { sort: key, dir: "asc" };
  if (current.dir === "asc") return { sort: key, dir: "desc" };
  return { sort: null, dir: "asc" };
}

export type AriaSort = "ascending" | "descending" | "none";

export function ariaSortOf(current: Pick<ExplorerView, "sort" | "dir">, key: ExplorerColumnKey): AriaSort {
  if (current.sort !== key) return "none";
  return current.dir === "desc" ? "descending" : "ascending";
}

/** Paramètre `tri` de l'API (« champ:asc ») ; undefined = ordre par défaut du serveur. */
export function sortApiParam(sort: ExplorerColumnKey | null, dir: ExplorerSortDirection): string | undefined {
  return sort ? `${sort}:${dir}` : undefined;
}

export type PaginationInfo = {
  page: number;
  pageCount: number;
  from: number;
  to: number;
  hasPrev: boolean;
  hasNext: boolean;
  /** « 1–50 sur 1 234 » ; « 0 sur 0 » sans résultat. */
  rangeLabel: string;
};

/** Pagination d'un résultat de `total` lignes : la page demandée est ramenée dans les bornes. */
export function paginate(total: number, page: number, pageSize: number): PaginationInfo {
  const t = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
  const size = Math.max(1, Math.floor(pageSize) || DEFAULT_PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(t / size));
  const p = Math.min(pageCount, Math.max(1, Math.floor(page) || 1));
  const from = t === 0 ? 0 : (p - 1) * size + 1;
  const to = Math.min(t, p * size);
  return {
    page: p,
    pageCount,
    from,
    to,
    hasPrev: p > 1,
    hasNext: p < pageCount,
    rangeLabel: t === 0 ? "0 sur 0" : `${formatNumber(from)}–${formatNumber(to)} sur ${formatNumber(t)}`,
  };
}

/** Résumé au-dessus du tableau : « 1 234 pages correspondent au filtre » (ou « pages explorées » sans filtre). */
export function summaryLabel(total: number, hasFilter: boolean): string {
  if (hasFilter) {
    if (total === 0) return "Aucune page ne correspond au filtre";
    return total === 1 ? "1 page correspond au filtre" : `${formatNumber(total)} pages correspondent au filtre`;
  }
  if (total === 0) return "Aucune page explorée";
  return total === 1 ? "1 page explorée" : `${formatNumber(total)} pages explorées`;
}

/** Longueur maximale de l'adresse d'export en GET ; au-delà, la requête passe en POST (corps JSON). */
export const EXPORT_URL_MAX = 4000;

/** Lien de l'export CSV : le filtre est transmis en JSON brut (encodé en paramètre d'adresse). */
export function buildExportHref(siteId: string, auditId: string, view: Pick<ExplorerView, "filter" | "columns" | "sort" | "dir">): string {
  const p = new URLSearchParams();
  p.set("audit", auditId);
  if (view.filter) p.set("filtre", JSON.stringify(view.filter));
  p.set("colonnes", normalizeColumns(view.columns).join(","));
  const tri = sortApiParam(view.sort, view.dir);
  if (tri) p.set("tri", tri);
  return `/api/seo/${encodeURIComponent(siteId)}/audit/export/pages?${p.toString()}`;
}

/** Requête d'export : GET si l'adresse reste courte, sinon POST JSON `{ audit, filter, columns, sort }`. */
export type ExportRequest = { method: "GET"; url: string } | { method: "POST"; url: string; body: Record<string, unknown> };

export function buildExportRequest(
  siteId: string,
  auditId: string,
  view: Pick<ExplorerView, "filter" | "columns" | "sort" | "dir">,
  maxUrl: number = EXPORT_URL_MAX,
): ExportRequest {
  const href = buildExportHref(siteId, auditId, view);
  if (href.length <= maxUrl) return { method: "GET", url: href };
  const body: Record<string, unknown> = { audit: auditId, columns: normalizeColumns(view.columns) };
  if (view.filter) body.filter = view.filter;
  if (view.sort) body.sort = { field: view.sort, dir: view.dir };
  return { method: "POST", url: `/api/seo/${encodeURIComponent(siteId)}/audit/export/pages`, body };
}

export const EXPORT_DEFAULT_FILENAME = "audit-pages.csv";
const EXPORT_MESSAGE_GENERIQUE = "L'export n'a pas pu être généré pour le moment. Réessayez dans un instant.";
const EXPORT_MESSAGE_RESEAU = "L'export n'a pas pu être téléchargé : vérifiez votre connexion, puis réessayez.";

/** Nom de fichier du en-tête `Content-Disposition`, nettoyé ; « audit-pages.csv » à défaut. */
export function exportFilenameFrom(header: string | null): string {
  const m = header ? /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header) : null;
  const brut = m?.[1]?.trim() ?? "";
  const propre = brut.replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").replace(/^\.+/, "");
  return propre !== "" && propre.length <= 150 ? propre : EXPORT_DEFAULT_FILENAME;
}

/** Message français d'une réponse d'erreur de l'export : message métier `{ error }` des erreurs 400, 404, 409 ; texte générique sinon. */
export async function readExportError(res: Pick<Response, "status" | "text">): Promise<string> {
  if (res.status === 400 || res.status === 404 || res.status === 409) {
    try {
      const data: unknown = JSON.parse(await res.text());
      if (data && typeof data === "object" && "error" in data) {
        const e = (data as { error: unknown }).error;
        if (typeof e === "string" && e.trim() !== "" && e.length <= 300) return e;
      }
    } catch {
      // corps illisible : texte générique
    }
  }
  return EXPORT_MESSAGE_GENERIQUE;
}

export type ExportOutcome = { ok: true; blob: Blob; filename: string; truncated: boolean } | { ok: false; message: string };

/** Exécute l'export avec le `fetch` fourni ; ne lève jamais d'exception. */
export async function runExport(request: ExportRequest, fetchFn: typeof fetch = fetch): Promise<ExportOutcome> {
  try {
    const res =
      request.method === "GET"
        ? await fetchFn(request.url, { method: "GET", credentials: "same-origin" })
        : await fetchFn(request.url, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(request.body),
          });
    if (!res.ok) return { ok: false, message: await readExportError(res) };
    const blob = await res.blob();
    return { ok: true, blob, filename: exportFilenameFrom(res.headers.get("Content-Disposition")), truncated: res.headers.get("X-Export-Truncated") === "1" };
  } catch {
    return { ok: false, message: EXPORT_MESSAGE_RESEAU };
  }
}

/** Brouillon du filtre et clé de l'adresse (filtre appliqué) pour laquelle il a été initialisé. */
export type DraftState = { key: string; draft: FilterGroup | null };

/** Clé du filtre appliqué : change quand l'adresse (retour arrière, correction serveur) change le filtre. */
export function filterKey(filter: FilterGroup | null): string {
  return filter ? JSON.stringify(filter) : "";
}

/** Resynchronise le brouillon quand la clé du filtre appliqué change ; même objet renvoyé sinon. */
export function resyncDraft(state: DraftState, key: string, applied: FilterGroup | null): DraftState {
  return state.key === key ? state : { key, draft: applied };
}

/** Corps de la requête POST (filtre trop long pour l'adresse). */
export function buildQueryBody(auditId: string, view: ExplorerView): Record<string, unknown> {
  const body: Record<string, unknown> = { audit: auditId, columns: normalizeColumns(view.columns), page: view.page, pageSize: view.pageSize };
  if (view.filter) body.filter = view.filter;
  if (view.sort) body.sort = { field: view.sort, dir: view.dir };
  return body;
}

/** Ligne du tableau, entièrement sérialisable (passe du serveur au client). */
export type ExplorerRowView = {
  id: number;
  values: Record<string, unknown>;
  /** Impressions Search Console (28 jours) ; absent ou null : inconnu (« — »). */
  gscImpressions?: number | null;
  /** Clics Search Console (28 jours) ; mêmes règles. */
  gscClicks?: number | null;
};

function plainValue(v: unknown): unknown {
  if (v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(plainValue);
  if (typeof v === "bigint") return Number(v);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, plainValue(x)]));
  return v;
}

/** Convertit une ligne de la requête en ligne sérialisable (dates en ISO, indéfini en nul) limitée aux colonnes demandées. */
export function toExplorerRow(row: { id: number } & Record<string, unknown>, columns: readonly string[]): ExplorerRowView {
  const values: Record<string, unknown> = {};
  for (const c of columns) values[c] = plainValue(row[c]);
  return { id: row.id, values, gscImpressions: gscNumber(row.gscImpressions), gscClicks: gscNumber(row.gscClicks) };
}

/** Nombre Search Console valide (entier ou décimal fini, positif ou nul), sinon null. */
function gscNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/**
 * Colonnes Search Console : ajoutées au tableau en plus des colonnes choisies. Elles ne sont ni triables (le tri se fait en base,
 * où ces chiffres n'existent pas), ni exportées, ni comptées dans la limite de 12 colonnes.
 */
export const GSC_COLUMNS = [
  { key: "gscImpressions", label: "Impressions (28 j)" },
  { key: "gscClicks", label: "Clics (28 j)" },
] as const;

export type GscColumnKey = (typeof GSC_COLUMNS)[number]["key"];

/** Texte de la case à cocher qui affiche ou masque les colonnes Search Console. */
export const GSC_TOGGLE_LABEL = "Impressions et clics (Search Console)";

/** Note discrète sous le tableau, quand les colonnes Search Console sont affichées. */
export const GSC_NOTE =
  "Impressions et clics : données de Search Console sur les 28 derniers jours disponibles, rattachées à l'adresse de chaque page. « — » : page absente de Search Console. Ces colonnes ne sont pas triables ; l'export les ajoute en fin de fichier.";

/** Valeur d'une cellule Search Console : nombre à la française, « — » si inconnue (jamais 0 à la place). */
export function gscCellText(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? EMPTY_CELL : formatNumber(value);
}

/** Colonnes Search Console à afficher : aucune sans données Search Console du site, ou si l'utilisateur les a masquées. */
export function visibleGscColumns(hasGscData: boolean, shown: boolean): readonly (typeof GSC_COLUMNS)[number][] {
  return hasGscData && shown ? GSC_COLUMNS : [];
}

/** Réponse de GET / POST `/api/seo/[siteId]/audit/pages`. */
export type PagesQueryResponse = {
  audit: string | null;
  total: number;
  page: number;
  pageSize: number;
  columns: string[];
  rows: ({ id: number } & Record<string, unknown>)[];
  /** Vrai si le site a des données Search Console ; absent (ancienne réponse) : faux. */
  hasGscData?: boolean;
  /** Dernier jour Search Console (AAAA-MM-JJ) si ses données sont trop anciennes pour l'audit ; absent ou null : rien à signaler. */
  gscStaleLastDay?: string | null;
};

/** Colonnes dont la valeur est une adresse web cliquable. */
export const LINK_COLUMNS: readonly string[] = ["url", "finalUrl", "canonical"];

export type CellView = { text: string; href: string | null; empty: boolean };

/** Texte d'une cellule et, pour une colonne d'adresse, son lien http(s) sûr (jamais javascript: ni data:). */
export function cellView(key: ExplorerColumnKey, value: unknown): CellView {
  const text = formatCell(key, value);
  const href = LINK_COLUMNS.includes(key) ? safeHttpUrl(value) : null;
  return { text, href, empty: text === EMPTY_CELL };
}

export function isColumnKey(key: string): key is ExplorerColumnKey {
  return (AUDIT_PAGE_FIELD_KEYS as string[]).includes(key);
}
