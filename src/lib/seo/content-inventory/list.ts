/** Filtres, tri et pagination de l'inventaire (côté serveur ou navigateur). PUR. */
import { INVENTORY_STATUSES, type InventoryRow, type InventoryStatus } from "./types";

export const INVENTORY_SORT_KEYS = [
  "path", "status", "clicks28", "impressions28", "position28", "clicks90", "impressions90", "position90",
  "trend", "sessions90", "conversions90", "wordCount", "depth", "inlinks",
] as const;
export type InventorySortKey = (typeof INVENTORY_SORT_KEYS)[number];

export const INVENTORY_PAGE_SIZE_DEFAULT = 50;
export const INVENTORY_PAGE_SIZE_MAX = 200;
export const INVENTORY_SEARCH_MAX_CHARS = 200;

export interface InventoryQuery {
  status: InventoryStatus | null;
  q: string;
  sort: InventorySortKey;
  dir: "asc" | "desc";
  page: number;
  pageSize: number;
}

const DEFAULT_SORT: InventorySortKey = "clicks90";
const DEFAULT_DIR = "desc" as const;
const TEXT_SORTS: readonly InventorySortKey[] = ["path", "status"];

function pick(search: Record<string, string | string[] | undefined> | URLSearchParams, name: string): string | undefined {
  if (search instanceof URLSearchParams) return search.get(name) ?? undefined;
  const v = search[name];
  return Array.isArray(v) ? v[0] : v;
}

function positiveInt(v: string | undefined): number | null {
  if (v === undefined || !/^\d{1,9}$/.test(v.trim())) return null;
  const n = Number(v.trim());
  return n >= 1 ? n : null;
}

export function parseInventoryQuery(search: Record<string, string | string[] | undefined> | URLSearchParams): InventoryQuery {
  const statutRaw = pick(search, "statut")?.trim();
  const status = INVENTORY_STATUSES.find((s) => s === statutRaw) ?? null;
  const q = (pick(search, "q") ?? "").trim().slice(0, INVENTORY_SEARCH_MAX_CHARS);

  let sort: InventorySortKey = DEFAULT_SORT;
  let dir: "asc" | "desc" = DEFAULT_DIR;
  const [field, direction, ...extra] = (pick(search, "tri") ?? "").trim().split(":");
  const known = INVENTORY_SORT_KEYS.find((k) => k === field);
  if (known && extra.length === 0 && (direction === undefined || direction === "asc" || direction === "desc")) {
    sort = known;
    dir = direction ?? (TEXT_SORTS.includes(known) ? "asc" : "desc");
  }

  const page = positiveInt(pick(search, "page")) ?? 1;
  const size = positiveInt(pick(search, "taille"));
  const pageSize = size === null ? INVENTORY_PAGE_SIZE_DEFAULT : Math.min(size, INVENTORY_PAGE_SIZE_MAX);
  return { status, q, sort, dir, page, pageSize };
}

/** Paramètres d'URL de la requête, valeurs par défaut omises. */
export function inventoryQueryParams(query: InventoryQuery): URLSearchParams {
  const p = new URLSearchParams();
  if (query.status) p.set("statut", query.status);
  if (query.q.trim()) p.set("q", query.q.trim());
  if (query.sort !== DEFAULT_SORT || query.dir !== DEFAULT_DIR) p.set("tri", `${query.sort}:${query.dir}`);
  if (query.page > 1) p.set("page", String(query.page));
  if (query.pageSize !== INVENTORY_PAGE_SIZE_DEFAULT) p.set("taille", String(query.pageSize));
  return p;
}

/** Minuscules sans accents, pour la recherche. */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function sortValue(row: InventoryRow, key: InventorySortKey): string | number | null {
  switch (key) {
    case "path": return row.path;
    case "status": return INVENTORY_STATUSES.indexOf(row.status);
    case "clicks28": return row.gsc?.clicks28 ?? null;
    case "impressions28": return row.gsc?.impressions28 ?? null;
    case "position28": return row.gsc?.position28 ?? null;
    case "clicks90": return row.gsc?.clicks90 ?? null;
    case "impressions90": return row.gsc?.impressions90 ?? null;
    case "position90": return row.gsc?.position90 ?? null;
    case "trend": return row.gsc?.trend ?? null;
    case "sessions90": return row.ga4?.sessions90 ?? null;
    case "conversions90": return row.ga4?.conversions90 ?? null;
    case "wordCount": return row.audit?.wordCount ?? null;
    case "depth": return row.audit?.depth ?? null;
    case "inlinks": return row.audit?.inlinks ?? null;
  }
}

const collator = new Intl.Collator("fr", { sensitivity: "base" });

/** Recherche, comptage par statut (après recherche, avant filtre de statut), filtre de statut et tri : TOUTES les lignes, sans pagination. */
export function selectInventoryRows(rows: readonly InventoryRow[], q: InventoryQuery): { rows: InventoryRow[]; counts: Record<InventoryStatus, number> } {
  const needle = foldText(q.q.trim());
  const searched = needle
    ? rows.filter((r) => foldText(`${r.path} ${r.audit?.title ?? ""}`).includes(needle))
    : [...rows];

  const counts = Object.fromEntries(INVENTORY_STATUSES.map((s) => [s, 0])) as Record<InventoryStatus, number>;
  for (const r of searched) counts[r.status] += 1;

  const filtered = q.status ? searched.filter((r) => r.status === q.status) : searched;
  const sign = q.dir === "asc" ? 1 : -1;
  filtered.sort((a, b) => {
    const va = sortValue(a, q.sort);
    const vb = sortValue(b, q.sort);
    if (va === null && vb !== null) return 1;
    if (vb === null && va !== null) return -1;
    if (va !== null && vb !== null && va !== vb) {
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : collator.compare(String(va), String(vb));
      if (c !== 0) return c * sign;
    }
    return collator.compare(a.path, b.path) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  });
  return { rows: filtered, counts };
}

export function paginateInventory(
  selection: { rows: InventoryRow[]; counts: Record<InventoryStatus, number> },
  q: InventoryQuery,
): { rows: InventoryRow[]; total: number; page: number; pageCount: number; counts: Record<InventoryStatus, number> } {
  const { rows: sorted, counts } = selection;
  const pageSize = Math.min(INVENTORY_PAGE_SIZE_MAX, Math.max(1, Math.floor(q.pageSize) || INVENTORY_PAGE_SIZE_DEFAULT));
  const total = sorted.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageCount, Math.max(1, Math.floor(q.page) || 1));
  return { rows: sorted.slice((page - 1) * pageSize, page * pageSize), total, page, pageCount, counts };
}

export function applyInventoryQuery(rows: readonly InventoryRow[], q: InventoryQuery): ReturnType<typeof paginateInventory> {
  return paginateInventory(selectInventoryRows(rows, q), q);
}
