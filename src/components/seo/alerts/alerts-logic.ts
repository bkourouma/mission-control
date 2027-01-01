/**
 * Logique pure de la liste des alertes : filtres de l'écran, liens vers l'objet concerné, libellés de dates relatives,
 * compteurs, actions possibles selon le statut et mise en forme des valeurs « avant → après ».
 */
import {
  ALERT_KINDS,
  ALERT_KIND_LABELS,
  ALERT_SEVERITIES,
  ALERT_SEVERITY_LABELS,
  ALERT_STATUSES,
  isAlertKindDisabled,
  type AlertDetailValue,
  type AlertRuleDevice,
  type AlertSeverity,
  type AlertStatus,
  type AlertSwitchKey,
  type SeoAlertDto,
  type SeoAlertKind,
  type SiteAlertSettings,
} from "@/lib/seo/alerts/types";
import { weekLabel } from "@/lib/seo/alerts/week-label";
import { indexationDetailHref } from "@/lib/seo/indexation/labels";
import { RANK_DEVICE_PARAM_VALUES, RANK_PARAMS } from "@/lib/seo/rank-metrics-types";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import type { AlertsFilter } from "./api-types";

// ─────────────────────────────────────────────────────────────
// Filtres de l'écran
// ─────────────────────────────────────────────────────────────

export type StatusChoice = AlertStatus | "all";
export type KindChoice = SeoAlertKind | "all";
export type SeverityChoice = AlertSeverity | "all";
export type PeriodChoice = "7" | "30" | "90" | "all";

/** État des quatre listes déroulantes (« all » = pas de filtre) et de l'option d'affichage des types désactivés. */
export interface AlertsFilterState {
  status: StatusChoice;
  kind: KindChoice;
  severity: SeverityChoice;
  period: PeriodChoice;
  includeDisabled?: boolean;
}

export const DEFAULT_FILTER_STATE: AlertsFilterState = { status: "OPEN", kind: "all", severity: "all", period: "30" };

export const STATUS_FILTER_OPTIONS: { value: StatusChoice; label: string }[] = [
  { value: "all", label: "Toutes" },
  { value: "OPEN", label: "Ouvertes" },
  { value: "SEEN", label: "Vues" },
  { value: "RESOLVED", label: "Résolues" },
];

export const KIND_FILTER_OPTIONS: { value: KindChoice; label: string }[] = [
  { value: "all", label: "Tous" },
  ...ALERT_KINDS.map((k) => ({ value: k as KindChoice, label: ALERT_KIND_LABELS[k] })),
];

/** Options du filtre « Type », enrichies de la mention « (désactivée) » pour les types coupés dans les réglages du site. */
export function kindFilterOptions(settings?: Pick<SiteAlertSettings, "enabled" | AlertSwitchKey> | null): { value: KindChoice; label: string }[] {
  if (!settings) return KIND_FILTER_OPTIONS;
  return [
    { value: "all", label: "Tous" },
    ...ALERT_KINDS.map((k) => ({
      value: k as KindChoice,
      label: isAlertKindDisabled(k, settings) ? `${ALERT_KIND_LABELS[k]} (désactivée)` : ALERT_KIND_LABELS[k],
    })),
  ];
}

export const SEVERITY_FILTER_OPTIONS: { value: SeverityChoice; label: string }[] = [
  { value: "all", label: "Toutes" },
  ...ALERT_SEVERITIES.map((s) => ({ value: s as SeverityChoice, label: ALERT_SEVERITY_LABELS[s] })),
];

export const PERIOD_FILTER_OPTIONS: { value: PeriodChoice; label: string }[] = [
  { value: "7", label: "7 jours" },
  { value: "30", label: "30 jours" },
  { value: "90", label: "90 jours" },
  { value: "all", label: "Toute la période" },
];

/** Valeur d'une liste déroulante retenue seulement si elle fait partie des choix (sinon la valeur par défaut). */
export function pickChoice<T extends string>(value: string, options: readonly { value: T }[], fallback: T): T {
  return options.find((o) => o.value === value)?.value ?? fallback;
}

/** Filtre transmis à l'accès aux données : « all » ne filtre pas ; toute la période = `sinceDays` nul. */
export function toAlertsFilter(state: AlertsFilterState): AlertsFilter {
  const filter: AlertsFilter = { sinceDays: state.period === "all" ? null : Number(state.period) };
  if (state.status !== "all") filter.status = state.status;
  if (state.kind !== "all") filter.kind = state.kind;
  if (state.severity !== "all") filter.severity = state.severity;
  if (state.includeDisabled) filter.includeDisabled = true;
  return filter;
}

/** Une alerte qui vient de changer de statut reste-t-elle dans la liste affichée ? */
export function matchesStatusFilter(alert: Pick<SeoAlertDto, "status">, status: StatusChoice): boolean {
  return status === "all" || alert.status === status;
}

/** Message d'une liste vide, adapté au filtre : « Tout va bien » seulement pour les alertes ouvertes. */
export function emptyMessage(state: AlertsFilterState): string {
  const others = state.kind !== "all" || state.severity !== "all" || state.period !== "30";
  if (state.status === "OPEN" && !others) return "Aucune alerte ouverte. Tout va bien.";
  if (state.status === "OPEN") return "Aucune alerte ouverte ne correspond à ces filtres. Tout va bien de ce côté.";
  return "Aucune alerte ne correspond à ces filtres. Élargissez la période ou changez de statut.";
}

// ─────────────────────────────────────────────────────────────
// Compteurs
// ─────────────────────────────────────────────────────────────

export function countByStatus(alerts: readonly Pick<SeoAlertDto, "status">[]): Record<AlertStatus, number> {
  const counts: Record<AlertStatus, number> = { OPEN: 0, SEEN: 0, RESOLVED: 0 };
  for (const a of alerts) counts[a.status] += 1;
  return counts;
}

const COUNT_WORDS: Record<AlertStatus, string> = { OPEN: "ouverte", SEEN: "vue", RESOLVED: "résolue" };

/** « 3 ouvertes · 2 vues · 5 résolues » (accords au singulier) ; « Aucune alerte » si la liste est vide. */
export function countsLabel(alerts: readonly Pick<SeoAlertDto, "status">[]): string {
  if (alerts.length === 0) return "Aucune alerte";
  const c = countByStatus(alerts);
  return ALERT_STATUSES.map((s) => `${c[s]} ${COUNT_WORDS[s]}${c[s] > 1 ? "s" : ""}`).join(" · ");
}

// ─────────────────────────────────────────────────────────────
// Actions selon le statut
// ─────────────────────────────────────────────────────────────

export interface AlertAction {
  label: string;
  target: AlertStatus;
  /** Action principale (mise en avant) ou secondaire. */
  primary: boolean;
}

/** Ouverte : marquer comme vue ou résoudre ; vue : résoudre ou rouvrir ; résolue : rouvrir. */
export function alertActions(status: AlertStatus): AlertAction[] {
  if (status === "OPEN") return [{ label: "Marquer comme vue", target: "SEEN", primary: false }, { label: "Résoudre", target: "RESOLVED", primary: true }];
  if (status === "SEEN") return [{ label: "Résoudre", target: "RESOLVED", primary: true }, { label: "Rouvrir", target: "OPEN", primary: false }];
  return [{ label: "Rouvrir", target: "OPEN", primary: false }];
}

// ─────────────────────────────────────────────────────────────
// Lien vers l'objet concerné
// ─────────────────────────────────────────────────────────────

export interface AlertLink {
  href: string;
  label: string;
  /** Lien vers un autre site : ouvert dans un nouvel onglet. */
  external: boolean;
}

/** Vrai si l'adresse est celle d'une page d'accueil (chemin « / »). Adresse absente ou illisible : faux. */
function isHomeAddress(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    return new URL(raw).pathname.replace(/\/+$/, "") === "";
  } catch {
    return false;
  }
}

/** Ajoute `?appareil=mobile|ordinateur` aux liens vers les écrans Positions (aligné sur `parseRankSettingsInput`). */
function withPositionDevice(href: string, device: AlertRuleDevice | undefined): string {
  if (!device) return href;
  return `${href}?${RANK_PARAMS.device}=${RANK_DEVICE_PARAM_VALUES[device]}`;
}

/** Où aller pour traiter l'alerte. Une page en erreur pointe vers la page elle-même si son adresse est un lien sûr. */
export function alertObjectLink(alert: Pick<SeoAlertDto, "kind" | "detail">, siteId: string): AlertLink {
  const base = `/seo/${encodeURIComponent(siteId)}`;
  switch (alert.kind) {
    case "new_keywords":
      return { href: `${base}/search-console`, label: "Voir la Search Console", external: false };
    case "traffic_drop":
    case "traffic_anomaly":
      return { href: `${base}/trafic`, label: "Voir le trafic", external: false };
    case "cannibalisation":
      // Écran des pages qui se disputent un même mot-clé : même sujet, le plus utile pour vérifier l'hypothèse.
      return { href: withPositionDevice(`${base}/positions/cannibalisation`, alert.detail.device), label: "Voir la cannibalisation", external: false };
    case "new_blocking_issue":
      return { href: `${base}/audit/problemes`, label: "Voir les problèmes", external: false };
    case "page_not_indexed":
      // Accueil : bandeau de la vue d'ensemble (ancre présente tant que l'accueil est exclu). Autre page : détail de
      // l'indexation de l'écran Opérations, dont l'ancre existe toujours.
      return isHomeAddress(alert.detail.page)
        ? { href: `${base}#indexation`, label: "Voir pourquoi et que faire", external: false }
        : { href: indexationDetailHref(siteId), label: "Voir pourquoi et que faire", external: false };
    case "page_error": {
      const page = safeHttpUrl(alert.detail.page);
      if (page) return { href: page, label: "Ouvrir la page", external: true };
      return { href: `${base}/audit`, label: "Ouvrir l'audit", external: false };
    }
    default:
      return { href: withPositionDevice(`${base}/positions/vue-ensemble`, alert.detail.device), label: "Voir les positions", external: false };
  }
}

/** Lien vers l'onglet des tâches du plan d'actions. */
export function tasksLink(siteId: string): string {
  return `/seo/${siteId}/actions?onglet=taches`;
}

// ─────────────────────────────────────────────────────────────
// Dates
// ─────────────────────────────────────────────────────────────

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** « il y a 3 jours », « hier », « à l'instant ». `now` est injecté pour que le résultat soit reproductible. */
export function relativeDateLabel(iso: string, now: Date): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "date inconnue";
  const diff = now.getTime() - t;
  if (diff < MINUTE) return "à l'instant";
  if (diff < HOUR) return `il y a ${plural(Math.floor(diff / MINUTE), "minute", "minutes")}`;
  if (diff < DAY) return `il y a ${plural(Math.floor(diff / HOUR), "heure", "heures")}`;
  const days = Math.floor(diff / DAY);
  if (days === 1) return "hier";
  if (days < 14) return `il y a ${days} jours`;
  if (days < 60) return `il y a ${Math.floor(days / 7)} semaines`;
  return `il y a ${Math.floor(days / 30)} mois`;
}

const ABSOLUTE = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

/** « 12 octobre 2026 » (jour UTC de l'instant). */
export function absoluteDateLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : ABSOLUTE.format(d);
}

/** Date lisible d'une semaine ISO (AAAA-MM-JJ), ex. « 12 octobre 2026 ». */
export const weekDateLabel = weekLabel;

/** Anciens textes enregistrés (« semaine du 2026-12-21 ») : date mise en français à l'affichage, la donnée n'est pas modifiée. */
export function readableWeeks(text: string): string {
  return text.replace(/(semaine du )(\d{4}-\d{2}-\d{2})/gi, (_, prefix: string, iso: string) => prefix + weekLabel(iso));
}

// ─────────────────────────────────────────────────────────────
// Avant / après
// ─────────────────────────────────────────────────────────────

const NUMBER = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });

/**
 * Valeur lisible : nombre à la française, texte tel quel, oui/non, « — » si absente ; unité collée par une espace insécable. Une position
 * (unité « place ») est un rang, pas une quantité : « 1re place », « 8e place ».
 */
export function formatDetailValue(value: AlertDetailValue | undefined, unit?: string): string {
  if (value === undefined || value === null) return "—";
  if (typeof value === "boolean") return value ? "oui" : "non";
  const text = typeof value === "number" ? NUMBER.format(value) : value;
  if (!unit) return text;
  if (unit === "%") return `${text} %`;
  if (unit === "place" && typeof value === "number") return `${text}${value === 1 ? "re" : "e"} place`;
  // Accord de l'unité : « 1 clic », « 5 clics » (inchangée si elle finit déjà par s ou x).
  const many = typeof value === "number" && Math.abs(value) >= 2 && !/[sx]$/.test(unit);
  return `${text} ${many ? `${unit}s` : unit}`;
}

export interface BeforeAfter {
  before: string;
  after: string;
}

/** Texte des deux côtés d'un « avant → après » ; null s'il n'y a ni avant ni après à montrer. */
export function beforeAfterText(d: { before?: AlertDetailValue; after?: AlertDetailValue; unit?: string }): BeforeAfter | null {
  if (d.before === undefined && d.after === undefined) return null;
  const text = (v: AlertDetailValue | undefined) => (v === null && d.unit === "place" ? "Hors top 100" : formatDetailValue(v, d.unit));
  return { before: text(d.before), after: text(d.after) };
}

/** Texte de la dernière position observée (`detail.current`) lorsqu'elle diffère de `detail.after` ; null sinon. */
export function currentDetailText(d: { after?: AlertDetailValue; current?: AlertDetailValue; unit?: string }): string | null {
  if (d.current === undefined || d.current === d.after) return null;
  if (d.current === null && d.unit === "place") return "Hors top 100";
  return formatDetailValue(d.current, d.unit);
}

/** Aperçu compact des premiers mots-clés d'une alerte groupée (`position_drop_batch`), ou null s'il n'y en a aucun. */
export function batchKeywordsPreview(items: SeoAlertDto["detail"]["items"], max = 5): string | null {
  if (!items || items.length === 0) return null;
  const shown = items.slice(0, max).map((i) => i.query ?? i.label);
  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} +${rest} autre${rest > 1 ? "s" : ""}` : shown.join(", ");
}

/** Y a-t-il quelque chose à déplier pour cette alerte ? */
export function hasDetail(alert: Pick<SeoAlertDto, "detail">): boolean {
  const d = alert.detail;
  return (
    beforeAfterText(d) !== null ||
    d.current !== undefined ||
    !!d.device ||
    !!d.page ||
    !!d.targetPage ||
    !!d.url ||
    !!d.keyword ||
    !!d.note ||
    (d.items?.length ?? 0) > 0
  );
}

export const DEVICE_LABELS = { desktop: "Ordinateur", mobile: "Mobile" } as const;

// ─────────────────────────────────────────────────────────────
// Liste locale (mises à jour optimistes)
// ─────────────────────────────────────────────────────────────

const STATUS_RANK: Record<string, number> = { OPEN: 0, SEEN: 1, RESOLVED: 2 };
const SEVERITY_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2 };

/** Remplace l'alerte de même identifiant, ou l'insère à sa place (même ordre que le serveur : statut, gravité, date) si elle n'est plus dans la liste. */
export function upsertAlert(list: readonly SeoAlertDto[], alert: SeoAlertDto): SeoAlertDto[] {
  if (list.some((a) => a.id === alert.id)) return list.map((a) => (a.id === alert.id ? alert : a));
  const next = [...list, alert];
  return next.sort(
    (x, y) =>
      (STATUS_RANK[x.status] ?? 9) - (STATUS_RANK[y.status] ?? 9) ||
      (SEVERITY_RANK[x.severity] ?? 9) - (SEVERITY_RANK[y.severity] ?? 9) ||
      Date.parse(y.lastSeenAt) - Date.parse(x.lastSeenAt) ||
      (x.id < y.id ? -1 : 1),
  );
}

/** Alerte après un changement de statut annoncé avant la réponse du serveur (même règle que le serveur pour `resolvedAt`). */
export function withOptimisticStatus(alert: SeoAlertDto, status: AlertStatus, now: Date): SeoAlertDto {
  return { ...alert, status, autoResolved: false, resolvedAt: status === "RESOLVED" ? now.toISOString() : null };
}

/** Phrase annoncée aux lecteurs d'écran après un changement de statut réussi. */
export function statusChangeNotice(status: AlertStatus): string {
  return status === "SEEN" ? "Alerte marquée comme vue." : status === "RESOLVED" ? "Alerte résolue." : "Alerte rouverte.";
}
