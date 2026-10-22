/**
 * Logique pure du panneau « Pages concernées » : construction des adresses, lecture tolérante de la réponse,
 * pagination, mise en forme du détail et chargement (avec un `fetch` injecté, donc testable sans réseau).
 */
import { AUDIT_SEVERITIES, type AuditSeverity } from "@/lib/seo/audit/types";
import { formatCount } from "@/components/seo/ui/format";

export const ISSUE_PAGES_PAGE_SIZE = 50;
const DETAIL_VALUE_MAX = 120;
const DETAIL_LIST_MAX = 5;
const DETAIL_ENTRIES_MAX = 12;

export type IssuePageRowView = {
  pageId: number | null;
  url: string | null;
  statusCode: number | null;
  title: string | null;
  severity: AuditSeverity;
  detail: Record<string, unknown> | null;
};

export type IssuePagesData = { total: number; page: number; pageSize: number; rows: IssuePageRowView[]; siteLevel: boolean };

export type IssuePagesParams = { siteId: string; checkId: string; auditId: string | null; page: number; pageSize?: number };

export type IssuePagesOutcome =
  | { kind: "ok"; data: IssuePagesData }
  | { kind: "purged"; message: string }
  | { kind: "error"; message: string }
  | { kind: "aborted" };

/** Adresse de la route de lecture des pages d'un contrôle (paramètres encodés). */
export function buildIssuePagesUrl(p: IssuePagesParams): string {
  const q = new URLSearchParams();
  q.set("controle", p.checkId);
  if (p.auditId) q.set("audit", p.auditId);
  q.set("page", String(Math.max(1, Math.floor(p.page) || 1)));
  q.set("taille", String(p.pageSize ?? ISSUE_PAGES_PAGE_SIZE));
  return `/api/seo/${encodeURIComponent(p.siteId)}/audit/issues/pages?${q.toString()}`;
}

/** Adresse de l'export CSV des pages d'un contrôle. */
export function buildIssuePagesCsvUrl(siteId: string, checkId: string, auditId: string | null): string {
  const q = new URLSearchParams({ controle: checkId });
  if (auditId) q.set("audit", auditId);
  return `/api/seo/${encodeURIComponent(siteId)}/audit/export/pages-controle?${q.toString()}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
const asInt = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);
const asText = (v: unknown): string | null => (typeof v === "string" ? v : null);
const asSeverity = (v: unknown): AuditSeverity => AUDIT_SEVERITIES.find((s) => s === v) ?? "NOTICE";

/** Lecture tolérante de la réponse : jamais d'exception, valeurs manquantes ramenées à des défauts sûrs. */
export function parseIssuePagesResponse(json: unknown): IssuePagesData {
  const src = isRecord(json) ? json : {};
  const rawRows = Array.isArray(src.rows) ? src.rows : [];
  const rows: IssuePageRowView[] = [];
  for (const r of rawRows) {
    if (!isRecord(r)) continue;
    rows.push({
      pageId: asInt(r.pageId),
      url: asText(r.url),
      statusCode: asInt(r.statusCode),
      title: asText(r.title),
      severity: asSeverity(r.severity),
      detail: isRecord(r.detail) ? r.detail : null,
    });
  }
  const pageSize = Math.max(1, asInt(src.pageSize) ?? ISSUE_PAGES_PAGE_SIZE);
  const total = Math.max(0, asInt(src.total) ?? rows.length);
  return { total, page: Math.max(1, asInt(src.page) ?? 1), pageSize, rows, siteLevel: src.siteLevel === true };
}

/** Nombre de pages de résultats (au moins 1). */
export function totalPageCount(total: number, pageSize: number): number {
  if (!(total > 0) || !(pageSize > 0)) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}

/** Ramène un numéro de page dans [1, max]. */
export function clampPage(page: number, max: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.floor(page)), Math.max(1, max));
}

export function pageIndicator(page: number, pages: number): string {
  return `Page ${formatCount(page)} sur ${formatCount(pages)}`;
}

export function totalLabel(total: number): string {
  return total <= 1 ? `${formatCount(total)} page concernée` : `${formatCount(total)} pages concernées`;
}

/** Libellé du code HTTP (le code est toujours écrit : la couleur n'est jamais seule). */
export function statusLabel(code: number | null): string {
  if (code === null) return "Code inconnu";
  const family = code >= 500 ? "erreur serveur" : code >= 400 ? "erreur client" : code >= 300 ? "redirection" : code >= 200 ? "succès" : "information";
  return `${code} (${family})`;
}

export type StatusTone = "good" | "neutral" | "warn" | "bad";

export function statusTone(code: number | null): StatusTone {
  if (code === null) return "neutral";
  if (code >= 400) return "bad";
  if (code >= 300) return "warn";
  if (code >= 200) return "good";
  return "neutral";
}

/** Chemin court d'une adresse (chemin + paramètres, sans domaine) ; l'adresse entière reste dans le title. */
export function shortPath(url: string): string {
  try {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`;
    return path && path !== "/" ? path : u.host;
  } catch {
    return url;
  }
}

function truncate(text: string, max = DETAIL_VALUE_MAX): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** « metaDescription_length » devient « Meta description length ». */
export function humanizeKey(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .toLowerCase();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : key;
}

function formatScalar(v: unknown): string | null {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (typeof v === "number") return Number.isFinite(v) ? formatCount(v) : "—";
  if (typeof v === "string") return truncate(v) || "—";
  return null;
}

/** Valeur lisible : scalaire, liste (5 éléments puis « … + N »), objet (clé valeur), toujours tronquée. */
export function formatDetailValue(v: unknown): string {
  const scalar = formatScalar(v);
  if (scalar !== null) return scalar;
  if (Array.isArray(v)) {
    if (v.length === 0) return "aucun";
    const shown = v.slice(0, DETAIL_LIST_MAX).map((x) => formatDetailValue(x));
    const more = v.length > DETAIL_LIST_MAX ? ` … + ${formatCount(v.length - DETAIL_LIST_MAX)}` : "";
    return truncate(`${shown.join(", ")}${more}`, DETAIL_VALUE_MAX * 2);
  }
  if (isRecord(v)) {
    const parts = Object.entries(v)
      .slice(0, DETAIL_LIST_MAX)
      .map(([k, x]) => `${humanizeKey(k).toLowerCase()} ${formatDetailValue(x)}`);
    return truncate(parts.join(", "), DETAIL_VALUE_MAX * 2) || "—";
  }
  return "—";
}

/** Phrases courtes « Clé : valeur » pour le détail d'un problème (vide si rien à dire). */
export function formatDetail(detail: Record<string, unknown> | null): string[] {
  if (!detail) return [];
  return Object.entries(detail)
    .slice(0, DETAIL_ENTRIES_MAX)
    .map(([k, v]) => `${humanizeKey(k)} : ${formatDetailValue(v)}`);
}

export type FetchLike = (
  input: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

const GENERIC_ERROR = "Impossible de charger les pages concernées. Veuillez réessayer.";

function errorMessage(body: unknown): string {
  return isRecord(body) && typeof body.error === "string" && body.error.trim() ? body.error : GENERIC_ERROR;
}

/** Charge une page de résultats. Les erreurs sont renvoyées (jamais levées) ; une annulation donne `aborted`. */
export async function loadIssuePages(fetchImpl: FetchLike, params: IssuePagesParams, signal?: AbortSignal): Promise<IssuePagesOutcome> {
  try {
    const res = await fetchImpl(buildIssuePagesUrl(params), { signal });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (signal?.aborted) return { kind: "aborted" };
    if (res.status === 409) return { kind: "purged", message: errorMessage(body) };
    if (!res.ok) return { kind: "error", message: errorMessage(body) };
    return { kind: "ok", data: parseIssuePagesResponse(body) };
  } catch (e) {
    if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) return { kind: "aborted" };
    return { kind: "error", message: GENERIC_ERROR };
  }
}
