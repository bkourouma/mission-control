/**
 * Logique pure du panneau « Pages concernées » : construction des adresses, lecture tolérante de la réponse,
 * pagination, mise en forme du détail et chargement (avec un `fetch` injecté, donc testable sans réseau).
 */
import { AUDIT_SEVERITIES, type AuditSeverity } from "@/lib/seo/audit/types";
import { formatCount } from "@/components/seo/ui/format";
import { formatWindowDate, impactValueText } from "../issues-logic";

export const ISSUE_PAGES_PAGE_SIZE = 50;
const DETAIL_VALUE_MAX = 120;
const DETAIL_LIST_MAX = 5;
const DETAIL_ENTRIES_MAX = 12;

export type IssuePageRowView = {
  /** Occurrence (AuditIssue.id) ; null si la réponse ne la donne pas (audit ancien). */
  issueId: number | null;
  pageId: number | null;
  url: string | null;
  statusCode: number | null;
  title: string | null;
  severity: AuditSeverity;
  detail: Record<string, unknown> | null;
  /** Impressions et clics Search Console (28 jours) de la page ; null : page inconnue de Search Console, sans données ou problème de site. */
  impressions: number | null;
  clicks: number | null;
};

export type IssuePagesData = { total: number; page: number; pageSize: number; rows: IssuePageRowView[]; siteLevel: boolean; hasGscData: boolean };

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
      issueId: asInt(r.issueId),
      pageId: asInt(r.pageId),
      url: asText(r.url),
      statusCode: asInt(r.statusCode),
      title: asText(r.title),
      severity: asSeverity(r.severity),
      detail: isRecord(r.detail) ? r.detail : null,
      impressions: asInt(r.impressions),
      clicks: asInt(r.clicks),
    });
  }
  const pageSize = Math.max(1, asInt(src.pageSize) ?? ISSUE_PAGES_PAGE_SIZE);
  const total = Math.max(0, asInt(src.total) ?? rows.length);
  return { total, page: Math.max(1, asInt(src.page) ?? 1), pageSize, rows, siteLevel: src.siteLevel === true, hasGscData: src.hasGscData === true };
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

/** Libellés des clés de détail écrites par le moteur d'audit (lib/seo/audit/checks-logic-*, custom-checks). */
const KEY_LABELS: Record<string, string> = {
  agent: "Robot",
  agents: "Robots",
  canonical: "Adresse canonique",
  clicks: "Clics",
  cls: "Stabilité visuelle (CLS)",
  code: "Code HTTP",
  codeHttp: "Code HTTP",
  codes: "Codes de langue",
  count: "Nombre",
  distance: "Écart entre les deux textes",
  domaine: "Domaine",
  entries: "Versions linguistiques déclarées",
  erreur: "Erreur",
  erreurReseau: "Erreur réseau",
  error: "Erreur",
  example: "Exemple",
  exemples: "Exemples",
  expireLe: "Expire le",
  fetchError: "Erreur de lecture",
  htmlRenvoye: "Page web renvoyée à la place du fichier",
  impressions: "Impressions",
  inSitemap: "Présente dans le sitemap",
  inlinks: "Liens internes reçus",
  inpMs: "Réactivité (INP, ms)",
  items: "Éléments",
  joursRestants: "Jours restants",
  lang: "Langue déclarée",
  langues: "Langues",
  lcpMs: "Affichage principal (LCP, ms)",
  length: "Longueur (caractères)",
  ligne: "Ligne",
  lignesInvalides: "Lignes invalides",
  limit: "Seuil",
  linkRank: "Popularité interne",
  max: "Maximum conseillé",
  maxBytes: "Taille maximale (octets)",
  maxCls: "Maximum conseillé (CLS)",
  maxLength: "Longueur maximale conseillée",
  maxMs: "Maximum conseillé (ms)",
  measuredPages: "Pages mesurées",
  message: "Message",
  minLength: "Longueur minimale conseillée",
  minScore: "Note minimale conseillée",
  minWords: "Minimum de mots conseillé",
  motif: "Motif",
  name: "Contrôle",
  noms: "Noms couverts par le certificat",
  observed: "Valeur relevée",
  octets: "Taille (octets)",
  pages: "Pages",
  pagesExplorees: "Pages explorées",
  path: "Chemin",
  property: "Propriété",
  redirects: "Nombre de redirections",
  rejeteParLeVerificateur: "Rejeté par le vérificateur",
  robots: "Consigne aux robots",
  sampleUrls: "Exemples d'adresses",
  score: "Note",
  secondes: "Délai en secondes",
  similarPages: "Pages proches",
  sitemaps: "Sitemaps",
  status: "Code HTTP",
  statusCode: "Code HTTP",
  target: "Destination",
  targetCanonical: "Canonique de la cible",
  texte: "Texte",
  total: "Total",
  twinUrl: "Page jumelle",
  type: "Type",
  types: "Types",
  url: "Adresse",
  urls: "Adresses",
  valeur: "Valeur",
  windowEnd: "Fin de période",
  windowStart: "Début de période",
  withoutAlt: "Images sans texte de remplacement",
  words: "Nombre de mots",
};

/** Libellé français d'une clé de détail ; une clé inconnue reste visible, mise en clair (« metaValue » → « Meta value »). */
export function humanizeKey(key: string): string {
  // Traduction à l'écran seulement : les exports CSV sont produits par le serveur.
  if (Object.hasOwn(KEY_LABELS, key)) return KEY_LABELS[key];
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .toLowerCase();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : key;
}

/** Date ISO seule ou avec heure (et fuseau facultatif) : la valeur entière, pas une date noyée dans une phrase. */
const ISO_DATE = /^(\d{4}-\d{2}-\d{2})(T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):?[0-5]\d)?)?$/;

/** « 2027-03-12T23:59:59.000Z » devient « 12 mars 2027 » (lu en UTC) ; null si la valeur n'est pas une date ISO réelle. */
function isoDateText(value: string): string | null {
  const m = ISO_DATE.exec(value);
  if (!m) return null;
  // Aller-retour : « 2027-02-30 » serait sinon reporté sur mars.
  const day = new Date(`${m[1]}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || !day.toISOString().startsWith(m[1])) return null;
  // Avec fuseau, le jour est celui de l'instant en UTC ; sans fuseau, le jour écrit.
  return formatWindowDate(m[6] ? new Date(value).toISOString() : m[1]);
}

function formatScalar(v: unknown): string | null {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "oui" : "non";
  if (typeof v === "number") return Number.isFinite(v) ? formatCount(v) : "—";
  if (typeof v === "string") return isoDateText(v.trim()) ?? (truncate(v) || "—");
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

/** Texte d'un morceau de ligne ; avec `href`, il s'affiche comme un lien externe. */
export type DetailPart = { text: string; href?: string };
export type DetailLine = DetailPart[];
/** `lines` : phrases « Clé : valeur » ; `list` : éléments d'une liste (adresses connues de Google, etc.). */
export type DetailView = { lines: DetailLine[]; list: DetailLine[] };

const URL_LIMIT = 2048;

const plain = (text: string): DetailLine => [{ text }];

/** Adresse http(s) valide d'une valeur de détail, sinon null (le texte reste alors affiché sans lien). */
function linkOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t || t.length > URL_LIMIT) return null;
  try {
    const u = new URL(t);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function urlPart(v: unknown): DetailPart {
  const text = typeof v === "string" && v.trim() ? truncate(v, DETAIL_VALUE_MAX) : "—";
  const href = linkOf(v);
  return href ? { text, href } : { text };
}

const count = (n: number, one: string, many: string) => `${formatCount(n)} ${n > 1 ? many : one}`;

/** « 1 234 impressions, 12 clics » (« — impressions » sans donnée). */
export function impactPairText(impressions: number | null | undefined, clicks: number | null | undefined): string {
  const i = typeof impressions === "number" ? count(impressions, "impression", "impressions") : `${impactValueText(impressions)} impressions`;
  const c = typeof clicks === "number" ? count(clicks, "clic", "clics") : `${impactValueText(clicks)} clics`;
  return `${i}, ${c}`;
}

const GSC_URLS_MAX = 50;
const SAMPLE_URLS_MAX = 50;

/** Contrôles de site sur les en-têtes de sécurité (détail `{ pages, measuredPages, sampleUrls }`). */
export const SECURITY_SITE_CHECK_IDS: readonly string[] = [
  "security-hsts-missing",
  "security-csp-missing",
  "security-x-content-type-options-missing",
  "security-frame-protection-missing",
  "security-referrer-policy-missing",
];

/**
 * Détail d'un contrôle de site sur les en-têtes de sécurité : « Absent sur N pages explorées (sur M pages mesurées). »,
 * puis « Exemples : » et les adresses. Null si le détail n'a pas de nombre de pages lisible (lecture générique).
 */
export function describeSecuritySite(detail: Record<string, unknown>): DetailView | null {
  const pages = asInt(detail.pages);
  const measured = asInt(detail.measuredPages);
  if (pages === null || pages < 0 || measured === null || measured < 0) return null;
  const explored = `${formatCount(pages)} ${pages > 1 ? "pages explorées" : "page explorée"}`;
  const meas = `${formatCount(measured)} ${measured > 1 ? "pages mesurées" : "page mesurée"}`;
  const lines: DetailLine[] = [plain(`Absent sur ${explored} (sur ${meas}).`)];
  const samples = Array.isArray(detail.sampleUrls) ? detail.sampleUrls.filter((u): u is string => typeof u === "string" && u.trim() !== "") : [];
  if (samples.length === 0) return { lines, list: [] };
  lines.push(plain("Exemples :"));
  return { lines, list: samples.slice(0, SAMPLE_URLS_MAX).map((u) => [urlPart(u)]) };
}

function describeGscUnseen(detail: Record<string, unknown>): DetailView | null {
  if (!Array.isArray(detail.urls)) return null;
  const items: DetailLine[] = [];
  for (const u of detail.urls.slice(0, GSC_URLS_MAX)) {
    if (!isRecord(u)) continue;
    items.push([urlPart(u.url), { text: ` — ${impactPairText(asInt(u.impressions), asInt(u.clicks))}` }]);
  }
  if (items.length === 0) return null;
  const total = Math.max(asInt(detail.count) ?? items.length, items.length);
  const start = formatWindowDate(asText(detail.windowStart));
  const end = formatWindowDate(asText(detail.windowEnd));
  const when = start && end ? `, du ${start} au ${end}` : "";
  const lines: DetailLine[] = [plain(`${count(total, "adresse connue de Google mais introuvable par l'exploration", "adresses connues de Google mais introuvables par l'exploration")}${when}`)];
  if (total > items.length) lines.push(plain(`Les ${formatCount(items.length)} premières sont listées (${formatCount(total - items.length)} de plus).`));
  return { lines, list: items };
}

/**
 * Lecture du détail d'une occurrence selon son contrôle. Les nouveaux contrôles ont une phrase dédiée (page jumelle, chaîne
 * de canoniques, nombre d'images, adresses connues de Google) ; les autres retombent sur `formatDetail` (« Clé : valeur »).
 * Un détail inattendu pour un contrôle connu retombe aussi sur la lecture générique. Ne lève jamais.
 */
export function describeDetail(checkId: string | null | undefined, detail: Record<string, unknown> | null): DetailView {
  const generic = (): DetailView => ({ lines: formatDetail(detail).map(plain), list: [] });
  if (!detail || !checkId) return generic();
  if (checkId === "content-near-duplicate" && typeof detail.twinUrl === "string") {
    const lines: DetailLine[] = [[{ text: "Page jumelle : " }, urlPart(detail.twinUrl)]];
    const similar = asInt(detail.similarPages);
    if (similar !== null && similar > 0) lines.push(plain(similar > 1 ? `${formatCount(similar)} pages proches au total (jumelle comprise)` : "Une seule page proche : la jumelle"));
    return { lines, list: [] };
  }
  if (checkId === "canonical-chain" && typeof detail.canonical === "string" && typeof detail.targetCanonical === "string") {
    return { lines: [[{ text: "Canonique : " }, urlPart(detail.canonical), { text: " puis " }, urlPart(detail.targetCanonical)]], list: [] };
  }
  if (checkId === "images-legacy-format" || checkId === "images-without-size") {
    const n = asInt(detail.count);
    if (n !== null && n >= 0) return { lines: [plain(count(n, "image", "images"))], list: [] };
  }
  if (SECURITY_SITE_CHECK_IDS.includes(checkId)) return describeSecuritySite(detail) ?? generic();
  if (checkId === "gsc-known-not-crawled") return describeGscUnseen(detail) ?? generic();
  return generic();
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
