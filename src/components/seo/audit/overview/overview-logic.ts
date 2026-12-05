/**
 * Logique pure de la Vue d'ensemble de l'audit : planification, variations, choix de l'état d'écran, durée,
 * sérialisation d'un audit et lecture tolérante du JSON brut des faits du site. Aucun accès à la base.
 */
import { mostRecentTarget } from "@/lib/seo/audit/schedule";
import type { AuditRunSummary } from "@/lib/seo/audit/types";
import { AUDIT_TIMEZONE, type AuditFrequencyValue } from "@/lib/seo/audit/types-settings";
import { formatCount } from "@/components/seo/ui/format";
import type { AuditRunApi } from "../api";
import { RESPONSE_TIME_BUCKETS } from "../distributions-logic";
import type { DistributionView, IssueRowView, ReportSummaryView, ScorePointView, SeverityCountsView } from "../types";

const DAY_MS = 86_400_000;
const DASH = "—";
/** Borne du nombre de pages lues pour les répartitions (plafond du robot). */
export const DISTRIBUTION_PAGES_MAX = 10_000;

// ───────────── Planification ─────────────

export type ScheduleSettingsLike = { frequency: AuditFrequencyValue; hour: number; minute: number; weekday: number };

const WEEKDAY_NAMES = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;

const two = (n: number) => String(n).padStart(2, "0");

const DAY_FORMAT = new Intl.DateTimeFormat("fr-FR", { timeZone: AUDIT_TIMEZONE, weekday: "long", day: "numeric", month: "long" });
const DATE_FORMAT = new Intl.DateTimeFormat("fr-FR", { timeZone: AUDIT_TIMEZONE, day: "numeric", month: "long", year: "numeric" });
const TIME_FORMAT = new Intl.DateTimeFormat("fr-FR", { timeZone: AUDIT_TIMEZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** « 02 h 14 » (heure d'Abidjan). */
function clockText(date: Date): string {
  const parts = TIME_FORMAT.formatToParts(date);
  const h = parts.find((p) => p.type === "hour")?.value ?? "00";
  const m = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${h} h ${m}`;
}

/** « 12 octobre 2026 à 06 h 12 » (heure d'Abidjan) ; « — » si la date est illisible. */
export function formatAuditDateTime(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return DASH;
  return `${DATE_FORMAT.format(d)} à ${clockText(d)}`;
}

/**
 * Prochain lancement strictement après `now`, ou null (mode manuel). `mostRecentTarget` donne le dernier instant prévu
 * avant un instant : on part d'un instant lointain et on recule tant que l'instant prévu reste dans le futur.
 */
export function nextScheduledRun(settings: ScheduleSettingsLike, siteId: string, now: Date): Date | null {
  if (settings.frequency === "MANUAL") return null;
  const input = { ...settings, siteId };
  let candidate = mostRecentTarget(input, new Date(now.getTime() + 9 * DAY_MS));
  let next: Date | null = null;
  for (let i = 0; i < 12 && candidate && candidate.getTime() > now.getTime(); i++) {
    next = candidate;
    candidate = mostRecentTarget(input, new Date(candidate.getTime() - 1));
  }
  return next;
}

/**
 * Texte de planification : fréquence, heure (fuseau d'Abidjan, égal à UTC) et prochain passage. L'heure annoncée est celle
 * du prochain lancement réel (heure choisie + décalage propre au site, qui échelonne les sites), d'où « vers ».
 */
export function scheduleLabel(settings: ScheduleSettingsLike, siteId: string, now: Date): string {
  if (settings.frequency === "MANUAL") return "À la demande seulement";
  const next = nextScheduledRun(settings, siteId, now);
  const when = next ? ` Prochain audit : ${DAY_FORMAT.format(next)} à ${clockText(next)}.` : "";
  const clock = next ? clockText(next) : `${two(settings.hour)} h ${two(settings.minute)}`;
  const zone = "heure d'Abidjan, UTC";
  if (settings.frequency === "WEEKLY") {
    const day = WEEKDAY_NAMES[Math.min(6, Math.max(0, settings.weekday - 1))];
    return `Chaque ${day} vers ${clock} (${zone}).${when}`;
  }
  return `Tous les jours vers ${clock} (${zone}).${when}`;
}

// ───────────── Variations ─────────────

/** Variation d'une valeur par rapport à l'audit précédent ; null si l'une des deux est absente. */
export function variation(value: number | null | undefined, previous: number | null | undefined): number | null {
  if (typeof value !== "number" || typeof previous !== "number" || !Number.isFinite(value) || !Number.isFinite(previous)) return null;
  return Math.round((value - previous) * 10) / 10;
}

type Counts = { errorCount: number; warningCount: number; noticeCount: number };

/** Compteurs par niveau avec les valeurs de l'audit précédent (null sans audit précédent). */
export function buildSeverityCounts(current: Counts, previous: Counts | null): SeverityCountsView {
  return {
    ERROR: { value: current.errorCount, previous: previous ? previous.errorCount : null },
    WARNING: { value: current.warningCount, previous: previous ? previous.warningCount : null },
    NOTICE: { value: current.noticeCount, previous: previous ? previous.noticeCount : null },
  };
}

export const NULL_SCORE_EXPLANATION = "Aucune page n'a pu être explorée : le score ne peut pas être calculé.";

// ───────────── État d'écran ─────────────

export type OverviewState =
  | { kind: "none" }
  | { kind: "purged" }
  | { kind: "failed"; message: string | null }
  | { kind: "data"; run: AuditRunApi };

const instant = (iso: string | null): number => {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(t) ? 0 : t;
};

const byQueuedDesc = (a: AuditRunApi, b: AuditRunApi) => instant(b.queuedAt) - instant(a.queuedAt);

/** L'audit actif (en file ou en cours) le plus récent. */
export function pickActiveRun(runs: readonly AuditRunApi[]): AuditRunApi | null {
  return [...runs].filter((r) => r.status === "QUEUED" || r.status === "RUNNING").sort(byQueuedDesc)[0] ?? null;
}

/** Le plus récent audit terminé (réussi, en échec ou annulé). */
export function pickLastRun(runs: readonly AuditRunApi[]): AuditRunApi | null {
  return [...runs].filter((r) => r.status === "SUCCESS" || r.status === "FAILED" || r.status === "CANCELED").sort(byQueuedDesc)[0] ?? null;
}

/**
 * Quel contenu afficher sous le panneau d'audit :
 * - aucun audit réussi : « échec » si le dernier audit terminé a échoué, sinon « aucun audit » ;
 * - le dernier audit réussi est purgé : « purgé » ;
 * - sinon : les données de ce dernier audit réussi (un échec plus récent ne les masque pas : le panneau le signale).
 */
export function chooseOverviewState(runs: readonly AuditRunApi[]): OverviewState {
  const success = [...runs].filter((r) => r.status === "SUCCESS").sort(byQueuedDesc)[0];
  if (!success) {
    const last = pickLastRun(runs);
    if (last && last.status === "FAILED") return { kind: "failed", message: last.error };
    return { kind: "none" };
  }
  if (success.detailsPurged) return { kind: "purged" };
  return { kind: "data", run: success };
}

// ───────────── Durée et sérialisation ─────────────

/** « 45 s », « 4 min 12 s », « 1 h 05 min » ; null si les dates manquent, sont illisibles ou inversées. */
export function elapsedText(startedAt: string | null, finishedAt: string | null): string | null {
  if (!startedAt || !finishedAt) return null;
  const a = Date.parse(startedAt);
  const b = Date.parse(finishedAt);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  const total = Math.round((b - a) / 1000);
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds === 0 ? `${minutes} min` : `${minutes} min ${two(seconds)} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${two(minutes % 60)} min`;
}

type RunWithProgress = AuditRunSummary & { progress: { pagesDiscovered: number; pagesCrawled: number; maxPages: number | null; percent: number | null } };

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

/** Audit de la file (dates) → forme JSON attendue par les composants (dates en texte ISO). */
export function runToApi(run: RunWithProgress): AuditRunApi {
  return {
    id: run.id,
    status: run.status,
    trigger: run.trigger,
    queuedAt: run.queuedAt.toISOString(),
    startedAt: iso(run.startedAt),
    finishedAt: iso(run.finishedAt),
    pagesDiscovered: run.pagesDiscovered,
    pagesCrawled: run.pagesCrawled,
    errorCount: run.errorCount,
    warningCount: run.warningCount,
    noticeCount: run.noticeCount,
    healthScore: run.healthScore,
    error: run.error,
    detailsPurged: run.detailsPurged,
    progress: { ...run.progress },
  };
}

// ───────────── Faits du site (JSON brut) ─────────────

/**
 * Pages dont le HTML a été coupé (`crawl.truncatedPages` du JSON brut de `siteFacts`). Accepte un entier ou l'objet
 * `{ count, urls }` écrit par le robot ; tout le reste (JSON illisible, clé absente, valeur négative ou non entière) donne 0.
 */
export function extractTruncatedPages(rawJson: string | null | undefined): number {
  if (!rawJson) return 0;
  let root: unknown;
  try {
    root = JSON.parse(rawJson);
  } catch {
    return 0;
  }
  if (root === null || typeof root !== "object" || Array.isArray(root)) return 0;
  const crawl = (root as Record<string, unknown>).crawl;
  if (crawl === null || typeof crawl !== "object" || Array.isArray(crawl)) return 0;
  const raw = (crawl as Record<string, unknown>).truncatedPages;
  const value = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).count : raw;
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

/** Budget de temps de l'exploration, en heures (3 h : voir `CRAWL_TIME_BUDGET_MS` dans crawl.ts, non importé pour ne pas tirer le robot dans un composant). */
export const CRAWL_TIME_BUDGET_HOURS = 3;
/** Longueur maximale du message « Crawl-delay incompatible » affiché. */
export const CRAWL_DELAY_MESSAGE_MAX = 500;

/** Avertissement « audit partiel » (sérialisable : transmissible à un composant client). */
export type PartialAuditNotice = {
  stoppedByTimeBudget: boolean;
  pagesNotCrawled: number;
  crawlDelayIncompatible: string | null;
};

/**
 * Signes d'un audit partiel dans le JSON brut de `siteFacts` (`crawl.stoppedByTimeBudget`, `crawl.pagesNotCrawled`,
 * `crawl.crawlDelayIncompatible`). Renvoie null s'il n'y a rien à signaler ; ne lève jamais (JSON illisible, types inattendus).
 */
export function extractPartialAudit(rawJson: string | null | undefined): PartialAuditNotice | null {
  if (!rawJson) return null;
  let root: unknown;
  try {
    root = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (root === null || typeof root !== "object" || Array.isArray(root)) return null;
  const crawl = (root as Record<string, unknown>).crawl;
  if (crawl === null || typeof crawl !== "object" || Array.isArray(crawl)) return null;
  const c = crawl as Record<string, unknown>;
  const stoppedByTimeBudget = c.stoppedByTimeBudget === true;
  const rawCount = c.pagesNotCrawled;
  const pagesNotCrawled = typeof rawCount === "number" && Number.isInteger(rawCount) && rawCount > 0 ? rawCount : 0;
  const rawDelay = c.crawlDelayIncompatible;
  const delay = typeof rawDelay === "string" ? rawDelay.trim().slice(0, CRAWL_DELAY_MESSAGE_MAX).trim() : "";
  const crawlDelayIncompatible = delay === "" ? null : delay;
  if (!stoppedByTimeBudget && crawlDelayIncompatible === null) return null;
  return { stoppedByTimeBudget, pagesNotCrawled, crawlDelayIncompatible };
}

/** Phrases du bandeau « audit partiel » : l'arrêt par budget de temps, puis le message du Crawl-delay tel quel. */
export function partialAuditMessage(notice: PartialAuditNotice): string[] {
  const out: string[] = [];
  if (notice.stoppedByTimeBudget) {
    const head = `Audit partiel : exploration arrêtée après ${CRAWL_TIME_BUDGET_HOURS} h`;
    const n = notice.pagesNotCrawled;
    if (n <= 0) out.push(head);
    else out.push(n === 1 ? `${head} ; 1 page connue n'a pas été explorée` : `${head} ; ${formatCount(n)} pages connues n'ont pas été explorées`);
  }
  if (notice.crawlDelayIncompatible) out.push(notice.crawlDelayIncompatible);
  return out;
}

// ───────────── Répartitions ─────────────

/** Groupes (valeur, effectif) → liste de valeurs, bornée (la répartition ne compte que des effectifs). */
export function expandGroups(groups: readonly { value: number | null; count: number }[], max = DISTRIBUTION_PAGES_MAX): (number | null)[] {
  const out: (number | null)[] = [];
  for (const g of groups) {
    const n = Math.max(0, Math.floor(g.count));
    for (let i = 0; i < n && out.length < max; i++) out.push(g.value);
  }
  return out;
}

/** Tranches de temps de réponse du moteur → répartition affichée (couleurs de la tranche de même rang). */
export function responseTimeToView(rows: readonly { id: string; label: string; count: number }[]): DistributionView {
  const buckets = rows.map((r, i) => ({ id: r.id, label: r.label, count: r.count, tone: RESPONSE_TIME_BUCKETS[Math.min(i, RESPONSE_TIME_BUCKETS.length - 1)].tone }));
  return {
    id: "response-time",
    title: "Temps de réponse",
    description: "Délai de réponse du serveur pour la page HTML.",
    buckets,
    total: buckets.reduce((a, b) => a + b.count, 0),
  };
}

// ───────────── Liens ─────────────

export const issueHref = (siteId: string, checkId: string): string => `/seo/${encodeURIComponent(siteId)}/audit/problemes?controle=${encodeURIComponent(checkId)}`;
export const reportHref = (siteId: string, reportId: string): string => `/seo/${encodeURIComponent(siteId)}/audit/rapports?rapport=${encodeURIComponent(reportId)}`;

export const LINKS_TRUNCATED_NOTE =
  "Pour certaines pages, le robot n'a conservé qu'une partie des liens : les contrôles de liens (liens cassés, pages orphelines, liens entrants) sont à lire avec prudence.";

// ───────────── Contenu de l'écran (données sérialisables) ─────────────

/** Données du dernier audit réussi, prêtes à afficher (aucune date ni fonction : transmissible à un composant client). */
export type OverviewDataView = {
  auditId: string;
  score: number | null;
  previousScore: number | null;
  /** Score d'optimisation ; null : audit antérieur à ce score. */
  optimizationScore: number | null;
  previousOptimizationScore: number | null;
  hasPrevious: boolean;
  counts: SeverityCountsView;
  pagesCrawled: number;
  finishedAt: string | null;
  duration: string | null;
  issues: IssueRowView[];
  scorePoints: ScorePointView[];
  distributions: DistributionView[];
  reports: ReportSummaryView[];
  linksTruncated: boolean;
  /** Exploration arrêtée avant la fin (budget de temps) ou Crawl-delay incompatible ; null : audit complet. */
  partialAudit: PartialAuditNotice | null;
};

/** Ce qui s'affiche sous le panneau d'audit. */
export type OverviewBody =
  | { kind: "none" }
  | { kind: "purged" }
  | { kind: "failed"; message: string | null }
  | { kind: "error"; message: string }
  | { kind: "data"; data: OverviewDataView };
