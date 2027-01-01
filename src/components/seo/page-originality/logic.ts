/**
 * Logique pure de l'écran « Originalité des pages publiées » (sans React ni DOM) : niveaux, libellés, progression,
 * filtrage, tri, formats d'affichage et interrogation périodique d'un scan en cours.
 */
import type { OriginalityLevel } from "@/lib/seo/originality/types";
import { SCORE_THRESHOLDS } from "@/lib/seo/originality/types";
import type { PageOriginalityItem, PageOriginalityScan, PageScanStatus } from "@/lib/seo/page-originality/types";
import { plainMessage } from "@/components/seo/ai-visibility/masked-message";

export const POLL_INTERVAL_MS = 2000;

export const LEVEL_LABELS: Record<OriginalityLevel, string> = {
  good: "Original",
  watch: "À surveiller",
  low: "Trop repris",
};

export const STATUS_LABELS: Record<PageScanStatus, string> = {
  RUNNING: "En cours",
  DONE: "Terminée",
  FAILED: "Échec",
  CANCELED: "Annulée",
};

export const ORIGIN_LABELS: Record<PageOriginalityScan["origin"], string> = {
  audit: "dernier audit",
  sitemap: "sitemap",
};

const LEVEL_CLASSES: Record<OriginalityLevel, string> = {
  good: "border-ok/40 bg-ok/10 text-ok",
  watch: "border-warning/40 bg-warning/10 text-warning",
  low: "border-destructive/40 bg-destructive/10 text-destructive",
};

export function levelBadgeClasses(level: OriginalityLevel): string {
  return LEVEL_CLASSES[level];
}

/** Niveau d'une note ; une valeur hors 0-100 est bornée, une valeur illisible compte pour 0. */
export function levelOfScore(score: number): OriginalityLevel {
  const s = Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : 0;
  if (s >= SCORE_THRESHOLDS.good) return "good";
  if (s >= SCORE_THRESHOLDS.watch) return "watch";
  return "low";
}

/** Niveau d'une page : celui fourni, sinon déduit de la note ; null pour une page illisible (sans note). */
export function itemLevel(item: Pick<PageOriginalityItem, "score" | "level">): OriginalityLevel | null {
  if (item.level) return item.level;
  return item.score === null ? null : levelOfScore(item.score);
}

export function isRunning(scan: Pick<PageOriginalityScan, "status"> | null | undefined): boolean {
  return scan?.status === "RUNNING";
}

/** Une analyse peut être lancée s'il n'y en a pas une en cours et que le site n'est pas archivé. */
export function canStartScan(scan: Pick<PageOriginalityScan, "status"> | null | undefined, archived: boolean): boolean {
  return !archived && !isRunning(scan);
}

function clampInt(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

/** Progression 0-100 : la lecture et la notation comptent chacune pour la moitié. Une analyse terminée vaut 100. */
export function scanProgressPercent(scan: Pick<PageOriginalityScan, "status" | "pagesPlanned" | "pagesRead" | "pagesScored">): number {
  if (scan.status === "DONE") return 100;
  const planned = clampInt(scan.pagesPlanned);
  if (planned === 0) return 0;
  const read = Math.min(clampInt(scan.pagesRead), planned);
  const scored = Math.min(clampInt(scan.pagesScored), planned);
  return Math.min(100, Math.round(((read + scored) / (2 * planned)) * 100));
}

function plural(n: number, one: string, many: string): string {
  return n > 1 ? many : one;
}

/** « 12 pages lues sur 40 », puis « 35 pages notées sur 40 » une fois toutes les pages lues. */
export function progressText(scan: Pick<PageOriginalityScan, "pagesPlanned" | "pagesRead" | "pagesScored">): string {
  const planned = clampInt(scan.pagesPlanned);
  const read = Math.min(clampInt(scan.pagesRead), planned);
  if (planned > 0 && read >= planned) {
    const scored = Math.min(clampInt(scan.pagesScored), planned);
    return `${scored} ${plural(scored, "page notée", "pages notées")} sur ${planned}`;
  }
  return `${read} ${plural(read, "page lue", "pages lues")} sur ${planned}`;
}

/** Part en pourcentage d'un ratio 0-1 : « 42 % ». */
export function formatRatio(ratio: number): string {
  const r = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  return `${Math.round(r * 100)} %`;
}

/** « 42 s », « 3 min », « 3 min 05 s », « 1 h 02 min ». Valeur illisible ou négative → « moins d'une seconde ». */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 1000) return "moins d'une seconde";
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} s`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  return s === 0 ? `${m} min` : `${m} min ${String(s).padStart(2, "0")} s`;
}

/** Durée d'une analyse terminée (null si en cours ou dates illisibles). */
export function scanDuration(scan: Pick<PageOriginalityScan, "startedAt" | "finishedAt">): string | null {
  if (!scan.finishedAt) return null;
  const ms = Date.parse(scan.finishedAt) - Date.parse(scan.startedAt);
  return Number.isFinite(ms) && ms >= 0 ? formatDuration(ms) : null;
}

/** « 24 oct. 2026, 14:05 » ; date illisible → « date inconnue ». */
export function formatDateTime(iso: string | null): string {
  if (!iso) return "date inconnue";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "date inconnue";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(t));
}

export function formatCount(n: number): string {
  return new Intl.NumberFormat("fr-FR").format(Number.isFinite(n) ? n : 0);
}

/** Nombre de doublons : « Aucun doublon », « 1 doublon », « 3 doublons ». */
export function duplicatesLabel(n: number): string {
  if (n <= 0) return "Aucun doublon";
  return `${n} ${plural(n, "doublon", "doublons")}`;
}

/** « 37 pages analysées, 5 avec des doublons importants » (+ « , 2 illisibles »). Doublons importants = niveau « Trop repris ». */
export function summarySentence(items: readonly PageOriginalityItem[]): string {
  const scored = items.filter((i) => i.score !== null && !i.readError);
  const heavy = scored.filter((i) => itemLevel(i) === "low").length;
  const unreadable = items.filter((i) => i.readError).length;
  let text = `${scored.length} ${plural(scored.length, "page analysée", "pages analysées")}`;
  text += heavy === 0 ? ", aucune avec des doublons importants" : `, ${heavy} avec des doublons importants`;
  if (unreadable > 0) text += `, ${unreadable} ${plural(unreadable, "illisible", "illisibles")}`;
  return text;
}

export type LevelFilter = "all" | OriginalityLevel | "error";
export type SortKey = "score" | "words" | "url";
export type SortOrder = "asc" | "desc";

export interface ViewOptions {
  level: LevelFilter;
  query: string;
  sort: SortKey;
  order: SortOrder;
}

export const DEFAULT_VIEW: ViewOptions = { level: "all", query: "", sort: "score", order: "asc" };

export const LEVEL_FILTER_OPTIONS: { value: LevelFilter; label: string }[] = [
  { value: "all", label: "Tous les niveaux" },
  { value: "low", label: LEVEL_LABELS.low },
  { value: "watch", label: LEVEL_LABELS.watch },
  { value: "good", label: LEVEL_LABELS.good },
  { value: "error", label: "Pages illisibles" },
];

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "score", label: "Note" },
  { value: "words", label: "Nombre de mots" },
  { value: "url", label: "Adresse" },
];

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function filterItems(items: readonly PageOriginalityItem[], opts: Pick<ViewOptions, "level" | "query">): PageOriginalityItem[] {
  const q = normalize(opts.query.trim());
  return items.filter((item) => {
    if (opts.level === "error") {
      if (!item.readError) return false;
    } else if (opts.level !== "all") {
      if (item.readError || itemLevel(item) !== opts.level) return false;
    }
    if (q && !normalize(`${item.url} ${item.title ?? ""}`).includes(q)) return false;
    return true;
  });
}

/** Tri stable ; les pages sans note passent toujours en dernier quand on trie par note. */
export function sortItems(items: readonly PageOriginalityItem[], sort: SortKey, order: SortOrder): PageOriginalityItem[] {
  const dir = order === "asc" ? 1 : -1;
  const byUrl = (a: PageOriginalityItem, b: PageOriginalityItem) => a.url.localeCompare(b.url, "fr");
  return [...items].sort((a, b) => {
    if (sort === "score") {
      if (a.score === null && b.score === null) return byUrl(a, b);
      if (a.score === null) return 1;
      if (b.score === null) return -1;
      return (a.score - b.score) * dir || byUrl(a, b);
    }
    if (sort === "words") return (a.wordCount - b.wordCount) * dir || byUrl(a, b);
    return byUrl(a, b) * dir;
  });
}

export function applyView(items: readonly PageOriginalityItem[], opts: ViewOptions): PageOriginalityItem[] {
  return sortItems(filterItems(items, opts), opts.sort, opts.order);
}

/** Lien d'un doublon : page publiée → son URL ; texte de l'éditeur → son document ; sinon aucun lien. */
export function duplicateHref(siteId: string, d: { kind: "PAGE" | "DOCUMENT"; url: string | null; documentId: string | null }): { href: string; external: boolean } | null {
  if (d.kind === "PAGE") return d.url ? { href: d.url, external: true } : null;
  return d.documentId ? { href: `/seo/${encodeURIComponent(siteId)}/redaction/${encodeURIComponent(d.documentId)}`, external: false } : null;
}

/** Message affiché pour une analyse échouée ou annulée (null sinon). */
export function scanStatusMessage(scan: Pick<PageOriginalityScan, "status" | "error"> | null): string | null {
  if (!scan) return null;
  if (scan.status === "FAILED") {
    const reason = plainMessage(scan.error);
    if (!reason) return "L'analyse a échoué.";
    return reason.startsWith("L'analyse a échoué") ? reason : `L'analyse a échoué : ${reason}`;
  }
  if (scan.status === "CANCELED") return "L'analyse a été annulée. Les pages déjà notées sont conservées ci-dessous.";
  return null;
}

/**
 * Interroge un scan toutes les `intervalMs` tant qu'il est « En cours ». S'arrête dès qu'il ne l'est plus, sur erreur,
 * ou quand `isCancelled()` devient vrai (démontage) ; dans ce dernier cas aucune mise à jour n'est plus émise.
 */
export async function pollScan<T extends { scan: Pick<PageOriginalityScan, "status"> | null }>(opts: {
  fetchScan: () => Promise<T>;
  isCancelled: () => boolean;
  onUpdate: (response: T) => void;
  onError: (error: unknown) => void;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<void> {
  const interval = opts.intervalMs ?? POLL_INTERVAL_MS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (;;) {
    await sleep(interval);
    if (opts.isCancelled()) return;
    let response: T;
    try {
      response = await opts.fetchScan();
    } catch (e) {
      if (!opts.isCancelled()) opts.onError(e);
      return;
    }
    if (opts.isCancelled()) return;
    opts.onUpdate(response);
    if (!isRunning(response.scan)) return;
  }
}
