import { AUDIT_PAGE_FIELD_KEYS, parsePageFilter, type FilterGroup, type ParsePageFilterResult } from "@/lib/seo/audit/types-filter";
import { DEFAULT_EXPLORER_COLUMNS, columnsEqual, normalizeColumns, type ExplorerColumnKey } from "./columns-logic";

/**
 * Sérialisation de l'état de l'explorateur de pages dans l'URL : paramètres `filtre` (JSON compact en base64url
 * sans remplissage), `colonnes` (clés séparées par des virgules), `page`, `tri`, `sens`.
 */

/** Taille maximale du paramètre `filtre`, en caractères. */
export const FILTER_PARAM_MAX_LENGTH = 2000;

const MSG_TROP_GROS = `Le filtre de l'adresse est trop long (${FILTER_PARAM_MAX_LENGTH} caractères au plus).`;
const MSG_ILLISIBLE = "Le filtre de l'adresse est illisible ou incomplet.";

function toBase64Url(texte: string): string {
  const octets = new TextEncoder().encode(texte);
  let binaire = "";
  for (const o of octets) binaire += String.fromCharCode(o);
  return btoa(binaire).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(brut: string): string {
  const b64 = brut.replace(/-/g, "+").replace(/_/g, "/");
  const binaire = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const octets = Uint8Array.from(binaire, (c) => c.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(octets);
}

/** Encode un filtre en paramètre d'URL (JSON compact, base64url sans remplissage). Peut dépasser la taille permise : voir filterFitsInUrl. */
export function encodeFilterParam(filter: FilterGroup): string {
  return toBase64Url(JSON.stringify(filter));
}

/** Vrai si le filtre, une fois encodé, tient dans la taille permise du paramètre. */
export function filterFitsInUrl(filter: FilterGroup): boolean {
  return encodeFilterParam(filter).length <= FILTER_PARAM_MAX_LENGTH;
}

/** Message d'erreur français si le filtre est trop gros pour l'adresse, sinon null. */
export function filterUrlError(filter: FilterGroup): string | null {
  return filterFitsInUrl(filter) ? null : MSG_TROP_GROS;
}

/** Décode un paramètre `filtre` ; ne lève jamais d'exception et repasse par parsePageFilter. */
export function decodeFilterParam(raw: string): ParsePageFilterResult {
  try {
    if (typeof raw !== "string" || raw === "") return { ok: false, error: MSG_ILLISIBLE };
    if (raw.length > FILTER_PARAM_MAX_LENGTH) return { ok: false, error: MSG_TROP_GROS };
    if (!/^[A-Za-z0-9_-]+$/.test(raw)) return { ok: false, error: MSG_ILLISIBLE };
    return parsePageFilter(fromBase64Url(raw));
  } catch {
    return { ok: false, error: MSG_ILLISIBLE };
  }
}

export const EXPLORER_PARAMS = { filter: "filtre", columns: "colonnes", page: "page", sort: "tri", dir: "sens" } as const;

export type ExplorerSortDirection = "asc" | "desc";

export type ExplorerState = {
  filter: FilterGroup | null;
  columns: readonly ExplorerColumnKey[];
  page: number;
  sort: ExplorerColumnKey | null;
  dir: ExplorerSortDirection;
};

export type ExplorerReadResult = ExplorerState & { filterError: string | null };

export const DEFAULT_EXPLORER_STATE: ExplorerState = {
  filter: null,
  columns: DEFAULT_EXPLORER_COLUMNS,
  page: 1,
  sort: null,
  dir: "asc",
};

/**
 * Construit la chaîne de requête (sans « ? ») ; les valeurs par défaut sont omises. Un filtre trop gros pour
 * l'adresse est omis : vérifier avant avec filterFitsInUrl.
 */
export function buildExplorerSearch(state: Partial<ExplorerState>): string {
  const p = new URLSearchParams();
  if (state.filter && filterFitsInUrl(state.filter)) p.set(EXPLORER_PARAMS.filter, encodeFilterParam(state.filter));
  if (state.columns) {
    const cols = normalizeColumns(state.columns);
    if (!columnsEqual(cols, DEFAULT_EXPLORER_COLUMNS)) p.set(EXPLORER_PARAMS.columns, cols.join(","));
  }
  if (state.page && Number.isInteger(state.page) && state.page > 1) p.set(EXPLORER_PARAMS.page, String(state.page));
  if (state.sort && AUDIT_PAGE_FIELD_KEYS.includes(state.sort)) {
    p.set(EXPLORER_PARAMS.sort, state.sort);
    if (state.dir === "desc") p.set(EXPLORER_PARAMS.dir, "desc");
  }
  return p.toString();
}

type SearchSource = URLSearchParams | Record<string, string | string[] | undefined>;

function premier(source: SearchSource, nom: string): string | undefined {
  if (source instanceof URLSearchParams) return source.get(nom) ?? undefined;
  const v = source[nom];
  return Array.isArray(v) ? v[0] : v;
}

/** Relit l'état de l'explorateur depuis l'URL (URLSearchParams ou `searchParams` de Next) ; jamais d'exception. */
export function readExplorerSearch(source: SearchSource): ExplorerReadResult {
  const brutFiltre = premier(source, EXPLORER_PARAMS.filter);
  let filter: FilterGroup | null = null;
  let filterError: string | null = null;
  if (brutFiltre) {
    const r = decodeFilterParam(brutFiltre);
    if (r.ok) filter = r.filter;
    else filterError = r.error;
  }
  const brutColonnes = premier(source, EXPLORER_PARAMS.columns);
  const columns = brutColonnes ? normalizeColumns(brutColonnes) : DEFAULT_EXPLORER_COLUMNS;
  const nPage = Number(premier(source, EXPLORER_PARAMS.page));
  const page = Number.isInteger(nPage) && nPage >= 1 && nPage <= 100_000 ? nPage : 1;
  const brutTri = premier(source, EXPLORER_PARAMS.sort);
  const sort = brutTri && (AUDIT_PAGE_FIELD_KEYS as string[]).includes(brutTri) ? (brutTri as ExplorerColumnKey) : null;
  const dir: ExplorerSortDirection = premier(source, EXPLORER_PARAMS.dir) === "desc" ? "desc" : "asc";
  return { filter, filterError, columns, page, sort, dir };
}
