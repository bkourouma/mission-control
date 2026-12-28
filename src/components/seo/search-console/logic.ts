/**
 * Logique pure de l'écran Search Console : libellés pays / appareils / pages, état de l'écran, bandeau de collecte,
 * points du graphique « CTR par position ». Aucun React ici : tout est testé dans logic.test.ts.
 */
import type { GscCtrPoint, GscDimension, GscMetricDelta, GscMetricKey, GscSyncState, GscTrendPoint } from "@/lib/seo/gsc-queries-types";
import type { BrandMode } from "@/lib/seo/gsc-brand";
import type { TrendPoint } from "@/lib/seo/types";
import { googleMessage } from "./google-message";

// ── Pays ─────────────────────────────────────────────────────

/** Code ISO 3166-1 alpha-3 → alpha-2 (Search Console renvoie l'alpha-3 en minuscules). */
const ALPHA3 =
  "afg:AF alb:AL dza:DZ and:AD ago:AO atg:AG arg:AR arm:AM aus:AU aut:AT aze:AZ bhs:BS bhr:BH bgd:BD brb:BB blr:BY bel:BE blz:BZ ben:BJ btn:BT bol:BO bih:BA bwa:BW bra:BR brn:BN bgr:BG bfa:BF bdi:BI khm:KH cmr:CM can:CA cpv:CV caf:CF tcd:TD chl:CL chn:CN col:CO com:KM cog:CG cod:CD cri:CR civ:CI hrv:HR cub:CU cyp:CY cze:CZ dnk:DK dji:DJ dma:DM dom:DO ecu:EC egy:EG slv:SV gnq:GQ eri:ER est:EE swz:SZ eth:ET fji:FJ fin:FI fra:FR gab:GA gmb:GM geo:GE deu:DE gha:GH grc:GR grd:GD gtm:GT gin:GN gnb:GW guy:GY hti:HT hnd:HN hkg:HK hun:HU isl:IS ind:IN idn:ID irn:IR irq:IQ irl:IE isr:IL ita:IT jam:JM jpn:JP jor:JO kaz:KZ ken:KE kor:KR kwt:KW kgz:KG lao:LA lva:LV lbn:LB lso:LS lbr:LR lby:LY lie:LI ltu:LT lux:LU mac:MO mdg:MG mwi:MW mys:MY mdv:MV mli:ML mlt:MT mrt:MR mus:MU mex:MX mda:MD mco:MC mng:MN mne:ME mar:MA moz:MZ mmr:MM nam:NA npl:NP nld:NL nzl:NZ nic:NI ner:NE nga:NG mkd:MK nor:NO omn:OM pak:PK pan:PA png:PG pry:PY per:PE phl:PH pol:PL prt:PT pri:PR qat:QA rou:RO rus:RU rwa:RW sau:SA sen:SN srb:RS syc:SC sle:SL sgp:SG svk:SK svn:SI som:SO zaf:ZA ssd:SS esp:ES lka:LK sdn:SD sur:SR swe:SE che:CH syr:SY twn:TW tjk:TJ tza:TZ tha:TH tls:TL tgo:TG tto:TT tun:TN tur:TR tkm:TM uga:UG ukr:UA are:AE gbr:GB usa:US ury:UY uzb:UZ ven:VE vnm:VN yem:YE zmb:ZM zwe:ZW pse:PS xkk:XK reu:RE glp:GP mtq:MQ guf:GF myt:YT ncl:NC pyf:PF"
    .split(" ");

const ALPHA3_TO_2: ReadonlyMap<string, string> = new Map(ALPHA3.map((p) => [p.slice(0, 3), p.slice(4)] as const));

let regionNames: Intl.DisplayNames | null | undefined;
function getRegionNames(): Intl.DisplayNames | null {
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(["fr"], { type: "region" });
    } catch {
      regionNames = null;
    }
  }
  return regionNames;
}

/** « civ » → « Côte d'Ivoire » ; code inconnu : le code en majuscules ; vide : « Inconnu ». */
export function countryName(code: string): string {
  const raw = code.trim();
  if (!raw) return "Inconnu";
  const alpha2 = ALPHA3_TO_2.get(raw.toLowerCase());
  if (!alpha2) return raw.toUpperCase();
  try {
    return getRegionNames()?.of(alpha2) ?? raw.toUpperCase();
  } catch {
    return raw.toUpperCase();
  }
}

// ── Appareils ────────────────────────────────────────────────

const DEVICES: Record<string, string> = { DESKTOP: "Ordinateur", MOBILE: "Mobile", TABLET: "Tablette" };

export function deviceLabel(key: string): string {
  return DEVICES[key.trim().toUpperCase()] ?? (key.trim() || "Inconnu");
}

// ── Pages ────────────────────────────────────────────────────

/** « https://exemple.com/blog/a?x=1 » → « /blog/a?x=1 » ; racine → « / » ; texte non reconnu rendu tel quel. */
export function pagePath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}

/** Lien externe affichable seulement pour http(s) (jamais javascript: ni data:). */
export function safeExternalUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

// ── État de l'écran ──────────────────────────────────────────

export type ScreenState = "no-property" | "no-data" | "empty-period" | "ready";

export function screenState(input: { gscProperty: string | null | undefined; hasAnyData: boolean; periodHasData: boolean }): ScreenState {
  if (!input.gscProperty?.trim()) return "no-property";
  if (!input.hasAnyData) return "no-data";
  if (!input.periodHasData) return "empty-period";
  return "ready";
}

// ── Séries du graphique ──────────────────────────────────────

/**
 * Le TrendChart du kit attend des points numériques ; un jour sans donnée (null) devient NaN, que le kit traite comme
 * un trou dans la courbe. À appeler côté navigateur (NaN ne se sérialise pas proprement depuis le serveur).
 */
export function toChartPoints(points: GscTrendPoint[] | undefined): TrendPoint[] | undefined {
  return points?.map((p) => ({ date: p.date, value: p.value === null ? Number.NaN : p.value }));
}

/** Valeurs d'une mini-courbe ; position : opposé, pour que « monter » veuille dire « mieux classé ». null → NaN (trou). */
export function sparkValues(points: GscTrendPoint[] | undefined, metric: GscMetricKey): number[] | undefined {
  return points?.map((p) => (p.value === null ? Number.NaN : metric === "position" ? -p.value : p.value));
}

// ── Dates relatives ──────────────────────────────────────────

const ABSOLUTE = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Date absolue lisible (fuseau de Paris, déterministe). */
export function formatDateTimeFr(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : ABSOLUTE.format(d);
}

/** « à l'instant », « il y a 5 min », « il y a 3 h », « hier », « il y a 4 j » ; au-delà de 30 jours la date absolue. */
export function formatRelativeFr(iso: string, nowIso: string): string {
  const then = new Date(iso).getTime();
  const now = new Date(nowIso).getTime();
  if (Number.isNaN(then) || Number.isNaN(now)) return "—";
  const sec = Math.round((now - then) / 1000);
  if (sec < 45) return "à l'instant";
  const min = Math.round(sec / 60);
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  const days = Math.round(h / 24);
  if (days === 1) return "hier";
  if (days <= 30) return `il y a ${days} j`;
  return formatDateTimeFr(iso);
}

// ── Bandeau de collecte ──────────────────────────────────────

export type SyncTone = "running" | "ok" | "error" | "idle";

export interface SyncBannerModel {
  tone: SyncTone;
  title: string;
  lines: string[];
  /** Vrai tant qu'une collecte est en cours : le bandeau interroge l'état de la collecte. */
  polling: boolean;
  /** Le bouton « Relancer la collecte » est proposé. */
  canRetry: boolean;
}

const MAX_ATTEMPTS = 3;

/**
 * Fraîcheur de la dernière collecte réussie : « Collecte à jour jusqu'au 3 déc. 2026 ». Volontairement sans la date de
 * début : « Données du … au … » laissait croire à des données récentes alors que Google peut ne plus rien renvoyer depuis
 * des semaines (voir la mention « Dernière impression enregistrée » de l'écran Search Console).
 */
function importedRange(from: string | null, to: string | null, fmt: (d: string) => string): string | null {
  if (!from || !to) return null;
  return `Collecte à jour jusqu'au ${fmt(to)}`;
}

export function describeSync(
  state: GscSyncState,
  opts: { archived: boolean; nowIso: string; formatDay: (iso: string) => string },
): SyncBannerModel {
  const { latest, lastSuccess, running, backfillDone } = state;
  const lines: string[] = [];
  const canRetry = !opts.archived;
  const successAt = lastSuccess ? (lastSuccess.finishedAt ?? lastSuccess.startedAt) : null;
  const successLine = successAt ? `Dernière collecte réussie ${formatRelativeFr(successAt, opts.nowIso)} (${formatDateTimeFr(successAt)})` : null;

  if (opts.archived) lines.push("Site archivé : l'historique est conservé, mais il n'y a plus de mise à jour.");

  if (running && !opts.archived) {
    if (!backfillDone) lines.push("Reprise de l'historique en cours… cela peut prendre quelques minutes.");
    if (latest?.status === "RETRYING") lines.push(`Nouvelle tentative (${Math.min(latest.attempts, MAX_ATTEMPTS)} sur ${MAX_ATTEMPTS}).`);
    if (successLine) lines.push(successLine);
    return { tone: "running", title: "Collecte en cours…", lines, polling: true, canRetry };
  }

  if (latest?.status === "FAILED") {
    const failure = latest.error?.trim();
    lines.push(failure ? googleMessage(failure) : "La collecte a échoué sans précision. Réessayez dans quelques instants.");
    if (successLine) lines.push(successLine);
    return { tone: "error", title: "La dernière collecte a échoué", lines, polling: false, canRetry };
  }

  if (lastSuccess) {
    const range = importedRange(lastSuccess.rangeFrom, lastSuccess.rangeTo, opts.formatDay);
    if (range) lines.push(range);
    if (!backfillDone && !opts.archived) lines.push("L'historique complet (16 mois) sera repris à la prochaine collecte.");
    return { tone: "ok", title: successLine ?? "Collecte réussie", lines, polling: false, canRetry };
  }

  if (!opts.archived) lines.push("La première collecte est prévue : elle a lieu automatiquement toutes les heures, ou tout de suite avec le bouton.");
  return { tone: "idle", title: "Aucune collecte pour l'instant", lines, polling: false, canRetry };
}

/** Message d'erreur affichable pour une réponse non réussie de la route de collecte. */
export function syncErrorMessage(status: number, body: unknown): string {
  if (body && typeof body === "object" && "error" in body) {
    const e = (body as { error: unknown }).error;
    if (typeof e === "string" && e.trim()) return googleMessage(e, status);
  }
  if (status === 409) return "Une collecte est déjà en cours.";
  if (status === 503) return "La collecte n'est pas disponible : la connexion à Search Console n'est pas configurée.";
  if (status === 404) return "Site introuvable.";
  return "Impossible de lancer la collecte pour le moment.";
}

// ── CTR par position ─────────────────────────────────────────

export const CTR_POSITIONS = 20;

/** 20 points denses (positions 1 à 20) ; les positions absentes valent 0. */
export function denseCtrPoints(points: GscCtrPoint[]): GscCtrPoint[] {
  const byPos = new Map(points.map((p) => [p.position, p] as const));
  return Array.from({ length: CTR_POSITIONS }, (_, i) => byPos.get(i + 1) ?? { position: i + 1, impressions: 0, clicks: 0, ctr: 0 });
}

export function positionLabel(position: number): string {
  return position >= CTR_POSITIONS ? `${CTR_POSITIONS} et plus` : String(position);
}

// ── Onglet du tableau de détail (paramètre d'URL `onglet`) ───

export const ONGLET_PARAM = "onglet";
export type Onglet = "requetes" | "pages" | "pays" | "appareils";
export const DEFAULT_ONGLET: Onglet = "requetes";
export const ONGLETS: readonly Onglet[] = ["requetes", "pages", "pays", "appareils"];

const ONGLET_TO_DIMENSION: Record<Onglet, GscDimension> = { requetes: "query", pages: "page", pays: "country", appareils: "device" };

/** Valeur brute du paramètre (texte, liste ou absent) → onglet ; toute valeur inconnue donne l'onglet par défaut. */
export function parseOnglet(raw: string | string[] | null | undefined): Onglet {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  return ONGLETS.find((o) => o === value) ?? DEFAULT_ONGLET;
}

export function ongletDimension(onglet: Onglet): GscDimension {
  return ONGLET_TO_DIMENSION[onglet];
}

/** Copie des paramètres avec `onglet` posé ; l'onglet par défaut est retiré de l'URL, les autres paramètres sont conservés. */
export function withOngletParam(base: URLSearchParams | string, onglet: Onglet): URLSearchParams {
  const params = new URLSearchParams(typeof base === "string" ? base : base.toString());
  if (onglet === DEFAULT_ONGLET) params.delete(ONGLET_PARAM);
  else params.set(ONGLET_PARAM, onglet);
  return params;
}

// ── Onglet « À traiter » (paramètre d'URL `action`) ─────────

export const ACTION_PARAM = "action";
export type ActionTab = "portee" | "cannibalisation" | "declin";
export const DEFAULT_ACTION_TAB: ActionTab = "portee";
export const ACTION_TABS: readonly ActionTab[] = ["portee", "cannibalisation", "declin"];
export const ACTION_TAB_LABELS: Record<ActionTab, string> = {
  portee: "À portée de main",
  cannibalisation: "Cannibalisation",
  declin: "Contenus en déclin",
};

/** Valeur brute du paramètre `action` → onglet « À traiter » ; toute valeur inconnue donne l'onglet par défaut. */
export function parseActionTab(raw: string | string[] | null | undefined): ActionTab {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  return ACTION_TABS.find((t) => t === value) ?? DEFAULT_ACTION_TAB;
}

/** Copie des paramètres avec `action` posé ; l'onglet par défaut est retiré de l'URL, les autres paramètres sont conservés. */
export function withActionTabParam(base: URLSearchParams | string, tab: ActionTab): URLSearchParams {
  const params = new URLSearchParams(typeof base === "string" ? base : base.toString());
  if (tab === DEFAULT_ACTION_TAB) params.delete(ACTION_PARAM);
  else params.set(ACTION_PARAM, tab);
  return params;
}

// ── Indicateurs clés ─────────────────────────────────────────

/**
 * Variation à afficher sur une carte : `undefined` (rien) sans comparaison ou sans période précédente exploitable ;
 * sinon la variation fournie par la lecture (peut être null : « — »). Jamais de « +0 % » inventé.
 */
export function kpiChange(delta: GscMetricDelta, comparing: boolean): number | null | undefined {
  if (!comparing || delta.previous === null || delta.current === null) return undefined;
  return delta.change;
}

// ── Sondage de l'état de collecte ────────────────────────────

/** Contrôle minimal d'une réponse JSON de la route d'état avant de l'afficher. */
export function isSyncState(value: unknown): value is GscSyncState {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.running === "boolean" && typeof v.backfillDone === "boolean" && "latest" in v && "lastSuccess" in v;
}

/** Le sondage tourne tant qu'une collecte est en cours ou vient d'être lancée, jamais sur un site archivé. */
export function shouldPoll(input: { archived: boolean; running: boolean; optimistic: boolean }): boolean {
  return !input.archived && (input.running || input.optimistic);
}

/**
 * La collecte vient de se terminer : elle était en cours au sondage précédent, ou une nouvelle collecte
 * (identifiant différent) est apparue et n'est déjà plus en cours. À déclencher UNE seule fois (un seul rafraîchissement).
 */
export function syncJustEnded(input: { wasRunning: boolean; initialLatestId: string | null; next: GscSyncState }): boolean {
  if (input.next.running) return false;
  return input.wasRunning || (input.next.latest !== null && input.next.latest.id !== input.initialLatestId);
}

// ── Marque ───────────────────────────────────────────────────

/** Note sous la période quand le filtre de marque est actif (null pour « Tout »). */
export function brandNoteText(mode: BrandMode): string | null {
  if (mode === "all") return null;
  return `Chiffres limités aux requêtes ${mode === "brand" ? "de marque" : "hors marque"} ; les recherches masquées par Google ne sont pas comptées.`;
}

/** Part de la marque (fraction 0..1) ; null sans clic. Bornée à 1. */
export function pageBrandShare(brandClicks: number | undefined, clicks: number): number | null {
  if (!(clicks > 0)) return null;
  return Math.min(1, Math.max(0, (brandClicks ?? 0) / clicks));
}

/** Écart de part de marque en points de pourcentage (courant - précédent) ; null si l'un des deux manque. */
export function brandShareChange(share: number | null, previousShare: number | null): number | null {
  if (share === null || previousShare === null) return null;
  return (share - previousShare) * 100;
}

export type TextFilterMode = "contains" | "excludes";
export const TEXT_FILTER_MODES: ReadonlyArray<{ value: TextFilterMode; label: string }> = [
  { value: "contains", label: "contient" },
  { value: "excludes", label: "ne contient pas" },
];

const foldFilter = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Filtre texte (sans accents ni casse). Champ vide : tout passe. */
export function matchesTextFilter(text: string, mode: TextFilterMode, needle: string): boolean {
  const n = foldFilter(needle);
  if (!n) return true;
  const has = foldFilter(text).includes(n);
  return mode === "contains" ? has : !has;
}

export function applyTextFilter<T>(rows: readonly T[], getText: (row: T) => string, mode: TextFilterMode, needle: string): T[] {
  return foldFilter(needle) ? rows.filter((r) => matchesTextFilter(getText(r), mode, needle)) : [...rows];
}
