import { searchDataEndNote, searchDataEndOf } from "@/lib/seo/autopilote/fin-donnees";
import { ATTENTION_REASON_LABELS, AUTOPILOT_EVENT_TYPE_LABELS } from "@/lib/seo/autopilote/types";
import { RECOMMENDATION_STATUSES, STATUS_LABELS } from "@/lib/seo/superviseur/types";
import { relativeChange } from "@/components/seo/ui/delta";
import { DASH, formatLongDate } from "@/components/seo/ui/format";
import { PUBLISH_STATES, type KeywordMoveView, type PublishState, type ReportView } from "./types";

/** Logique pure de l'état des lieux : relecture tolérante du JSON stocké, libellés et formatage. Aucune dépendance serveur. */

// ── Garde de type tolérante ──────────────────────────────────

const TEXT_MAX = 300;
const TITLE_MAX = 200;
const MAX_LIST = 100;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, MAX_LIST) : []);
const has = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);

/** Nettoyage d'un texte venu de la base : masquage des secrets (injecté par le serveur) puis borne de longueur. */
export type Sanitize = (text: string, max: number) => string;
export const clipOnly: Sanitize = (text, max) => (text.length > max ? text.slice(0, max) : text);

const SEVERITY_LABELS: Record<string, string> = { critical: "Critique", warning: "À surveiller", info: "Information" };
const AI_MODE_LABELS: Record<string, string> = { API: "Clé API", SUBSCRIPTION: "Abonnement (valeur au tarif API)", UNSPECIFIED: "Mode non précisé" };

/** Seules les adresses http(s) sont gardées (jamais `javascript:` ni autre). */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "" || value.length > 500) return null;
  try {
    const u = new URL(value.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function text(v: unknown, max: number, clean: Sanitize): string | null {
  return typeof v === "string" ? clean(v.replace(/\s+/g, " ").trim(), max) : null;
}

function isoOrNull(v: unknown): string | null {
  return typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null;
}

function moves(v: unknown, clean: Sanitize): KeywordMoveView[] {
  const out: KeywordMoveView[] = [];
  for (const item of arr(v)) {
    if (!isObject(item)) continue;
    const query = text(item.query, 120, clean);
    if (!query) continue;
    out.push({ query, from: num(item.from), to: num(item.to), delta: num(item.delta) });
  }
  return out;
}

/**
 * Relit le JSON `AutopilotStatusReport.data`. Ne lève jamais : un champ manquant ou d'un mauvais type devient `null` ou vide,
 * un JSON illisible donne un rapport entièrement vide. Les textes sont des données (affichées en texte, jamais en HTML).
 */
export function parseReportData(raw: unknown, clean: Sanitize = clipOnly): ReportView {
  let root: unknown = raw;
  if (typeof raw === "string") {
    try {
      root = JSON.parse(raw);
    } catch {
      root = null;
    }
  }
  const d: Json = isObject(root) ? root : {};

  const health = isObject(d.health) ? { score: num(d.health.score), previous: num(d.health.previous), errors: num(d.health.errors), warnings: num(d.health.warnings) } : null;
  const search = isObject(d.search)
    ? { clicks: num(d.search.clicks28d), clicksPrevious: num(d.search.clicksPrevious28d), impressions: num(d.search.impressions28d), averagePosition: num(d.search.averagePosition) }
    : null;
  const ga4Sessions = num(d.ga4Sessions28d);
  const ga4 = ga4Sessions === null ? null : { sessions: ga4Sessions, previous: num(d.ga4SessionsPrevious28d) };
  const positions = isObject(d.positions)
    ? { tracked: num(d.positions.tracked), top3: num(d.positions.top3), top10: num(d.positions.top10), top100: num(d.positions.top100), visibilityDelta: num(d.positions.visibilityDelta) }
    : null;
  const tk = isObject(d.trackedKeywordMoves) ? d.trackedKeywordMoves : null;
  const keywordMoves = tk ? { gains: moves(tk.gains, clean), losses: moves(tk.losses, clean) } : null;
  const period = isObject(d.period) && typeof d.period.from === "string" && typeof d.period.to === "string" ? { from: d.period.from.slice(0, 10), to: d.period.to.slice(0, 10) } : null;

  const recs = isObject(d.recommendations) ? d.recommendations : {};
  const recommendations = RECOMMENDATION_STATUSES.flatMap((status) => {
    const count = num(recs[status]) ?? 0;
    const manualCount = num(recs[`EXTERNAL_MANUAL:${status}`]) ?? 0;
    return count > 0 || manualCount > 0 ? [{ status, label: STATUS_LABELS[status], count, manualCount }] : [];
  });

  const actions = arr(d.actionsOfTheWeek).flatMap((a) => {
    if (!isObject(a)) return [];
    const type = typeof a.type === "string" ? a.type : "";
    const message = text(a.message, TEXT_MAX, clean);
    if (!type && !message) return [];
    return [{ at: isoOrNull(a.at), type, typeLabel: eventTypeLabel(type), message: message ?? "", prUrl: safeHttpUrl(a.prUrl) }];
  });

  const waiting = arr(d.waitingForYou).flatMap((w) => {
    if (!isObject(w)) return [];
    const title = text(w.title, TITLE_MAX, clean);
    return title ? [{ title, reasonLabel: attentionReasonLabel(w.reason), prUrl: safeHttpUrl(w.prUrl) }] : [];
  });

  const manual = arr(d.manualActions).flatMap((m) => {
    const title = isObject(m) ? text(m.title, TITLE_MAX, clean) : null;
    return title ? [{ title }] : [];
  });

  let alerts: ReportView["alerts"] = null;
  if (isObject(d.openAlerts)) {
    const items = arr(d.openAlerts.items).flatMap((a) => {
      if (!isObject(a)) return [];
      const title = text(a.title, TITLE_MAX, clean);
      if (!title) return [];
      const severity = typeof a.severity === "string" ? a.severity : "";
      return [{ title, severity, severityLabel: has(SEVERITY_LABELS, severity) ? SEVERITY_LABELS[severity] : "Information" }];
    });
    alerts = { count: num(d.openAlerts.count) ?? items.length, items };
  }

  let spend: ReportView["spend"] = null;
  if (isObject(d.spend) || isObject(d.spendDetail)) {
    const s = isObject(d.spend) ? d.spend : {};
    const detail = isObject(d.spendDetail) ? d.spendDetail : {};
    const byMode = isObject(detail.aiWeekByMode) ? detail.aiWeekByMode : {};
    spend = {
      aiUsd: num(s.aiUsd),
      aiMonthUsd: num(detail.aiMonthUsd),
      dataForSeoUsd: num(s.dataForSeoUsd),
      dataForSeoMonthUsd: num(detail.dataForSeoMonthUsd),
      aiByMode: Object.keys(byMode)
        .sort()
        .slice(0, 10)
        .flatMap((mode) => {
          const usd = num(byMode[mode]);
          return usd === null ? [] : [{ mode, label: has(AI_MODE_LABELS, mode) ? AI_MODE_LABELS[mode] : clean(mode, 40), usd }];
        }),
    };
  }

  return {
    siteName: text(d.siteName, 120, clean),
    domain: text(d.domain, 120, clean),
    weekKey: text(d.weekKey, 20, clean),
    generatedAt: isoOrNull(d.generatedAt),
    period,
    searchDataEnd: searchDataEndOf(d.searchDataEnd),
    health,
    search,
    ga4,
    positions,
    moves: keywordMoves,
    recommendations,
    actions,
    waiting,
    manual,
    alerts,
    spend,
  };
}

// ── Libellés ─────────────────────────────────────────────────

export function eventTypeLabel(type: string): string {
  return has(AUTOPILOT_EVENT_TYPE_LABELS, type) ? (AUTOPILOT_EVENT_TYPE_LABELS as Record<string, string>)[type] : "Action de l'autopilote";
}

export function attentionReasonLabel(reason: unknown): string {
  return typeof reason === "string" && has(ATTENTION_REASON_LABELS, reason) ? (ATTENTION_REASON_LABELS as Record<string, string>)[reason] : "Validation demandée";
}

export const PUBLISH_STATE_LABELS: Record<PublishState, string> = {
  NONE: "Pas encore versé",
  PR_OPEN: "Proposition de modification (PR) ouverte",
  MERGED: "Versé dans le dépôt",
  FAILED: "Échec du versement",
  SKIPPED: "Pas de dépôt relié",
};

/** Valeur inconnue en base : traitée comme « Pas encore versé » (cas le plus prudent). */
export function normalizePublishState(value: unknown): PublishState {
  return typeof value === "string" && (PUBLISH_STATES as readonly string[]).includes(value) ? (value as PublishState) : "NONE";
}

// ── Formatage ────────────────────────────────────────────────

const DATE_TIME = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** « 2026-10-31T14:05:00Z » → « 31 oct. 2026 à 14:05 UTC ». */
export function formatGeneratedAt(iso: string | null | undefined): string {
  if (!iso) return DASH;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  const parts = DATE_TIME.format(d).replace(/ | /g, " ");
  return `${parts.replace(/,? (?:à )?(\d{2}:\d{2})$/, " à $1")} UTC`;
}

export function formatUsd(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $` : DASH;
}

/** Évolution relative (fraction) entre deux valeurs ; null si l'une manque ou si la précédente est nulle. */
export function evolution(current: number | null | undefined, previous: number | null | undefined): number | null {
  return relativeChange(current, previous);
}

export const NOT_AVAILABLE = "Non disponible";

/**
 * Note de la rubrique « Search Console et GA4 » : la période, puis la phrase de fin des données Search Console (retard normal ou
 * collecte arrêtée). Ancien rapport sans `searchDataEnd`, ou données à jour : même texte qu'avant. Collecte arrêtée : la période n'est
 * plus dite « comparée aux 28 jours d'avant ». Undefined s'il n'y a rien à dire.
 */
export function trafficSectionNote(report: Pick<ReportView, "period" | "searchDataEnd">): string | undefined {
  const stale = report.searchDataEnd?.stale === true;
  const period = report.period
    ? `Période : du ${formatLongDate(report.period.from)} au ${formatLongDate(report.period.to)} (28 jours)${stale ? "." : ", comparée aux 28 jours d'avant."}`
    : null;
  const parts = [period, searchDataEndNote(report.searchDataEnd)].filter((p): p is string => p !== null);
  return parts.length ? parts.join(" ") : undefined;
}

/** Semaine ISO valide : « 2026-W44 ». */
export const WEEK_KEY_PATTERN = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
export const isWeekKey = (v: unknown): v is string => typeof v === "string" && WEEK_KEY_PATTERN.test(v);

/** Adresse de l'état des lieux d'une semaine (la dernière si `weekKey` est absent). */
export function reportHref(siteId: string, weekKey?: string | null): string {
  const base = `/seo/${encodeURIComponent(siteId)}/autopilote`;
  return weekKey ? `${base}?semaine=${encodeURIComponent(weekKey)}` : base;
}
export const journalHref = (siteId: string) => `/seo/autopilote?site=${encodeURIComponent(siteId)}`;
export const supervisorHref = (siteId: string) => `/seo/superviseur?site=${encodeURIComponent(siteId)}&etape=tout`;

export type EmptyReason = "ENV_DISABLED" | "SITE_INACTIVE" | "READY";

/** Texte de l'état vide selon que l'autopilote peut produire un état des lieux ou non. */
export function emptyStateMessage(reason: EmptyReason): { title: string; body: string } {
  const title = "Aucun état des lieux pour ce site";
  if (reason === "ENV_DISABLED") return { title, body: "L'autopilote est désactivé sur ce serveur : aucun état des lieux ne sera produit tant qu'il ne sera pas activé." };
  if (reason === "SITE_INACTIVE") return { title, body: "L'autopilote n'est pas actif pour ce site (désactivé ou sans dépôt relié) : l'état des lieux sera produit dès qu'il le sera." };
  return { title, body: "Le premier état des lieux sera produit lundi." };
}
