/**
 * Client d'API de l'analyse d'originalité des pages publiées : routes `/api/seo/{siteId}/originalite-pages/**`.
 * `fetch` est injectable (tests). Erreurs : corps JSON `{ error, code? }` → `PageOriginalityApiError`.
 */
import { PAGE_SCAN_MAX_PAGES } from "@/lib/seo/page-originality/types";
import type { PageDuplicate, PageOriginalityItem, PageOriginalityScan, PageScanStatus } from "@/lib/seo/page-originality/types";
import type { PageOriginalityResponse } from "@/lib/seo/page-originality/ports";
import { masked, plainMessage } from "@/components/seo/ai-visibility/masked-message";

export class PageOriginalityApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "PageOriginalityApiError";
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface PageOriginalityApi {
  /** Dernier scan du site (scan null s'il n'y en a pas). */
  latest(): Promise<PageOriginalityResponse>;
  /** Un scan précis (historique, suivi). */
  scan(scanId: string): Promise<PageOriginalityResponse>;
  start(): Promise<{ scan: PageOriginalityScan }>;
  cancel(scanId: string): Promise<{ scan: PageOriginalityScan }>;
}

export function pageOriginalityBasePath(siteId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/originalite-pages`;
}

const NO_PAGES_MESSAGE = "Aucune page publiée à analyser : lancez d'abord un audit du site.";

const CODE_MESSAGES: Record<string, string> = {
  site_archived: "Ce site est archivé : vous pouvez consulter les analyses existantes, mais plus en lancer.",
  scan_running: "Une analyse est déjà en cours pour ce site.",
  no_pages: NO_PAGES_MESSAGE,
  scan_finished: "Cette analyse est déjà terminée.",
};

function fallbackMessage(status: number, code?: string): string {
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];
  if (status === 404) return "Ce site ou cette analyse est introuvable.";
  if (status === 401 || status === 403) return "Votre session a expiré ou vous n'avez pas accès à ce site. Reconnectez-vous.";
  if (status >= 500) return "Le serveur a rencontré une erreur. Réessayez dans un instant.";
  if (status === 402 || status === 429) return "Le quota est atteint : patientez avant de recommencer.";
  return masked(`Erreur ${status}`, "La demande n'a pas été acceptée par le serveur.");
}

async function readError(res: Response): Promise<PageOriginalityApiError> {
  let message: string | undefined;
  let code: string | undefined;
  try {
    const body = (await res.json()) as { error?: unknown; code?: unknown };
    if (typeof body.error === "string" && body.error.trim()) message = plainMessage(body.error) ?? undefined;
    if (typeof body.code === "string" && body.code) code = body.code;
  } catch {
    /* réponse non JSON */
  }
  // Le message « aucune page » est fixé ici pour rester cohérent avec le lien vers l'audit affiché à côté.
  if (code === "no_pages") message = NO_PAGES_MESSAGE;
  return new PageOriginalityApiError(res.status, message ?? fallbackMessage(res.status, code), code);
}

const STATUSES: readonly PageScanStatus[] = ["RUNNING", "DONE", "FAILED", "CANCELED"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

export function parseScan(raw: unknown): PageOriginalityScan | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  const status = STATUSES.find((s) => s === raw.status);
  if (!id || !status) return null;
  return {
    id,
    status,
    origin: raw.origin === "sitemap" ? "sitemap" : "audit",
    pagesPlanned: num(raw.pagesPlanned),
    pagesRead: num(raw.pagesRead),
    pagesScored: num(raw.pagesScored),
    error: str(raw.error),
    startedAt: str(raw.startedAt) ?? "",
    finishedAt: str(raw.finishedAt),
  };
}

function parseDuplicate(raw: unknown): PageDuplicate | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind === "DOCUMENT" ? "DOCUMENT" : raw.kind === "PAGE" ? "PAGE" : null;
  if (!kind) return null;
  return {
    kind,
    url: str(raw.url),
    documentId: str(raw.documentId),
    label: str(raw.label) ?? str(raw.url) ?? "Source inconnue",
    sharedWordCount: num(raw.sharedWordCount),
    ratio: num(raw.ratio),
  };
}

function parseItem(raw: unknown): PageOriginalityItem | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  const url = str(raw.url);
  if (!id || !url) return null;
  const level = raw.level === "good" || raw.level === "watch" || raw.level === "low" ? raw.level : null;
  return {
    id,
    url,
    title: str(raw.title),
    wordCount: num(raw.wordCount),
    score: typeof raw.score === "number" && Number.isFinite(raw.score) ? raw.score : null,
    level,
    duplicates: Array.isArray(raw.duplicates) ? raw.duplicates.map(parseDuplicate).filter((d): d is PageDuplicate => d !== null) : [],
    readError: str(raw.readError),
  };
}

/** Lit une réponse `{ scan, items, total, history }` sans jamais lever sur un champ manquant ; rejette ce qui n'est pas un objet. */
export function parseResponse(raw: unknown): PageOriginalityResponse {
  if (!isRecord(raw)) throw new PageOriginalityApiError(200, "Réponse du serveur illisible. Réessayez dans un instant.", "bad_response");
  const items = Array.isArray(raw.items) ? raw.items.map(parseItem).filter((i): i is PageOriginalityItem => i !== null) : [];
  const history = Array.isArray(raw.history) ? raw.history.map(parseScan).filter((s): s is PageOriginalityScan => s !== null) : [];
  return { scan: parseScan(raw.scan), items, total: num(raw.total, items.length), history };
}

export function describePageOriginalityError(e: unknown): string {
  if (e instanceof PageOriginalityApiError) return e.message;
  return masked(e, "Une erreur inattendue est survenue. Réessayez dans un instant.");
}

export function createPageOriginalityApi(siteId: string, fetchImpl: FetchLike = (input, init) => fetch(input, init)): PageOriginalityApi {
  const base = pageOriginalityBasePath(siteId);
  const query = `?sort=score&order=asc&limit=${PAGE_SCAN_MAX_PAGES}`;

  async function call(path: string, init?: { method?: string }): Promise<unknown> {
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, { method: init?.method ?? "GET", cache: "no-store" });
    } catch {
      throw new PageOriginalityApiError(0, "Connexion impossible. Vérifiez votre réseau puis réessayez.", "network");
    }
    if (!res.ok) throw await readError(res);
    try {
      return await res.json();
    } catch {
      throw new PageOriginalityApiError(res.status, "Réponse du serveur illisible. Réessayez dans un instant.", "bad_response");
    }
  }

  async function scanOnly(path: string, init: { method: string }): Promise<{ scan: PageOriginalityScan }> {
    const raw = await call(path, init);
    const scan = isRecord(raw) ? parseScan(raw.scan) : null;
    if (!scan) throw new PageOriginalityApiError(200, "Réponse du serveur illisible. Réessayez dans un instant.", "bad_response");
    return { scan };
  }

  return {
    latest: async () => parseResponse(await call(query)),
    scan: async (scanId) => parseResponse(await call(`/${encodeURIComponent(scanId)}${query}`)),
    start: () => scanOnly("", { method: "POST" }),
    cancel: (scanId) => scanOnly(`/${encodeURIComponent(scanId)}/annuler`, { method: "POST" }),
  };
}
