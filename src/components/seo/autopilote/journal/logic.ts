import {
  AUTOPILOT_EVENT_TYPES,
  AUTOPILOT_EVENT_TYPE_LABELS,
  AUTOPILOT_RULE_LABELS,
  EVENT_ACTORS,
  EVENT_SEVERITIES,
  type AutopilotRule,
  type EventActor,
} from "@/lib/seo/autopilote/types";
import type { JournalFilters, PeriodId } from "./types";

/** Logique pure de l'écran « Journal des actions » : filtres ↔ adresse, requête d'API, libellés et formats. */

export const PAGE_SIZE = 50;
export const DASH = "—";
export const JOURNAL_PATH = "/seo/autopilote";
export const DEFAULT_FILTERS: JournalFilters = { site: "", type: "", gravite: "", periode: "tout", du: "", au: "" };

export const PERIOD_LABELS: Record<PeriodId, string> = { tout: "Tout l'historique", "7j": "7 derniers jours", "30j": "30 derniers jours", perso: "Dates personnalisées" };
export const PERIOD_IDS: readonly PeriodId[] = ["tout", "7j", "30j", "perso"];

export const ACTOR_LABELS: Record<EventActor, string> = { AUTOPILOT: "Autopilote", USER: "Vous", SYSTEM: "Système" };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const oneOf = <T extends string>(list: readonly T[], v: string | null | undefined): T | "" => (v && (list as readonly string[]).includes(v) ? (v as T) : "");

/** Jour AAAA-MM-JJ réel, sinon chaîne vide. */
export function validDay(v: string | null | undefined): string {
  const s = v?.trim() ?? "";
  if (!DAY_RE.test(s)) return "";
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : "";
}

/**
 * Filtres lus dans l'adresse (`?site=&type=&gravite=&periode=7j|30j&du=&au=`). Une valeur inconnue est ignorée ;
 * `du`/`au` valides sans `periode` donnent la période personnalisée. Pour `type` et `gravite`, seule la première valeur valide est retenue.
 */
export function filtersFromSearch(search: URLSearchParams | string): JournalFilters {
  const sp = typeof search === "string" ? new URLSearchParams(search) : search;
  const first = (name: string) => sp.getAll(name).flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
  const type = first("type").map((v) => oneOf(AUTOPILOT_EVENT_TYPES, v)).find(Boolean) ?? "";
  const gravite = first("gravite").map((v) => oneOf(EVENT_SEVERITIES, v)).find(Boolean) ?? "";
  const periode = sp.get("periode");
  const du = validDay(sp.get("du"));
  const au = validDay(sp.get("au"));
  const base = { site: sp.get("site")?.trim() ?? "", type, gravite };
  if (periode === "7j" || periode === "30j") return { ...base, periode, du: "", au: "" };
  if (du || au) return { ...base, periode: "perso", du, au };
  return { ...base, periode: "tout", du: "", au: "" };
}

/** Requête d'adresse de la page (sans « ? ») ; vide pour les filtres par défaut. Aller-retour avec `filtersFromSearch`. */
export function filtersToSearch(f: JournalFilters): string {
  const p = new URLSearchParams();
  if (f.site) p.set("site", f.site);
  if (f.type) p.set("type", f.type);
  if (f.gravite) p.set("gravite", f.gravite);
  if (f.periode === "7j" || f.periode === "30j") p.set("periode", f.periode);
  else if (f.periode === "perso") {
    if (validDay(f.du)) p.set("du", f.du);
    if (validDay(f.au)) p.set("au", f.au);
  }
  return p.toString();
}

export const hasActiveFilters = (f: JournalFilters): boolean => filtersToSearch(f) !== "";

const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

/** Bornes de dates envoyées à l'API : 7 et 30 jours = jour courant compris (UTC), « tout » = aucune borne. */
export function periodRange(f: JournalFilters, now: Date): { du: string; au: string } {
  if (f.periode === "7j" || f.periode === "30j") {
    const days = f.periode === "7j" ? 7 : 30;
    return { du: dayOf(new Date(now.getTime() - (days - 1) * 86_400_000)), au: "" };
  }
  if (f.periode === "perso") {
    const du = validDay(f.du);
    const au = validDay(f.au);
    // Dates inversées : on les remet dans l'ordre plutôt que d'afficher une erreur.
    return du && au && du > au ? { du: au, au: du } : { du, au };
  }
  return { du: "", au: "" };
}

/** Paramètres d'URL de `GET /api/seo/autopilote/evenements` (filtres vides omis). */
export function listQuery(f: JournalFilters, opts: { before?: string | null; limit?: number; now?: Date } = {}): string {
  const p = new URLSearchParams();
  if (f.site) p.set("site", f.site);
  if (f.type) p.set("type", f.type);
  if (f.gravite) p.set("gravite", f.gravite);
  const { du, au } = periodRange(f, opts.now ?? new Date());
  if (du) p.set("du", du);
  if (au) p.set("au", au);
  if (opts.before) p.set("before", opts.before);
  p.set("limit", String(opts.limit ?? PAGE_SIZE));
  return p.toString();
}

export const typeLabel = (type: string): string => (AUTOPILOT_EVENT_TYPE_LABELS as Record<string, string>)[type] ?? type;
export const ruleLabel = (rule: AutopilotRule | null): string | null => (rule ? (AUTOPILOT_RULE_LABELS[rule] ?? rule) : null);
export const actorLabel = (actor: string): string => (EVENT_ACTORS as readonly string[]).includes(actor) ? ACTOR_LABELS[actor as EventActor] : actor;

const DATE_FMT = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const TIME_FMT = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** « 2026-10-31T14:05:00Z » → « 31 oct. 2026 à 14:05 » (heure UTC, qui est l'heure d'Abidjan). */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? DASH : `${DATE_FMT.format(d)} à ${TIME_FMT.format(d)}`;
}

const COST_FMT = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NBSP = " ";

/** Coût en dollars : « 0,42 $ » ; « — » si nul, absent ou invalide ; « < 0,01 $ » en dessous du centime. */
export function formatCostUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return DASH;
  return value < 0.005 ? `< 0,01${NBSP}$` : `${COST_FMT.format(value)}${NBSP}$`;
}

/** Total du mois : « 0,00 $ » quand rien n'a été dépensé (un total à zéro est une information, pas une absence). */
export const formatMonthCost = (value: number): string => (Number.isFinite(value) && value > 0 ? formatCostUsd(value) : `0,00${NBSP}$`);

/** Adresse externe sûre (http ou https uniquement), sinon null. */
export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Texte du « Détail » : JSON remis en forme si possible, sinon le texte tel quel. Toujours du texte simple (React l'échappe). */
export function detailText(detail: string | null | undefined): string | null {
  const raw = detail?.trim();
  if (!raw) return null;
  try {
    return JSON.stringify(JSON.parse(raw), null, 2) ?? raw;
  } catch {
    return raw;
  }
}

/** Lien vers le superviseur filtré sur le site de la recommandation (le superviseur n'accepte pas d'identifiant de recommandation). */
export const supervisorLink = (siteId: string): string => `/seo/superviseur?site=${encodeURIComponent(siteId)}&etape=tout`;

export const siteLink = (siteId: string): string => `/seo/${encodeURIComponent(siteId)}`;

/** « 1 action » / « 12 actions » (espace insécable entre le nombre et le mot). */
export function countLabel(n: number): string {
  return `${new Intl.NumberFormat("fr-FR").format(n)}${NBSP}${n > 1 ? "actions" : "action"}`;
}

const DAY_TITLE_FMT = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** Regroupe des événements (déjà triés) par jour UTC, sans changer leur ordre. */
export function groupByDay<T extends { createdAt: string }>(items: readonly T[]): { day: string; title: string; items: T[] }[] {
  const groups: { day: string; title: string; items: T[] }[] = [];
  for (const item of items) {
    const d = new Date(item.createdAt);
    const valid = !Number.isNaN(d.getTime());
    const day = valid ? dayOf(d) : "";
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(item);
    else {
      const title = valid ? DAY_TITLE_FMT.format(d) : "Date inconnue";
      groups.push({ day, title: title.charAt(0).toUpperCase() + title.slice(1), items: [item] });
    }
  }
  return groups;
}
