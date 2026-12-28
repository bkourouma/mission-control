/**
 * Logique pure de l'écran « Comparaison » : sélection des deux audits (adresse), lignes par contrôle, adresses des
 * routes de lecture, lecture tolérante des réponses et chargement paginé avec un `fetch` injecté (testable sans réseau).
 * Aucune dépendance à Prisma ni à React.
 */
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import type { AuditSeverity, AuditTriggerValue } from "@/lib/seo/audit/types";
import { formatCount } from "@/components/seo/ui/format";
import type { FetchLike } from "../problems/issue-pages-logic";
import type { AuditChoiceView, ScorePointView } from "../types";

// --- Textes ---

export const SINGLE_AUDIT_MESSAGE = "Lancez au moins deux audits pour comparer.";
export const NOT_ENOUGH_DETAILS_MESSAGE =
  "Moins de deux audits ont conservé leur détail : lancez un nouvel audit pour pouvoir comparer. Vous pouvez néanmoins choisir deux audits dans la liste pour voir l'écart de leurs scores.";
export const SAME_AUDIT_NOTICE = "Les deux audits choisis étaient identiques : la comparaison par défaut est affichée.";
export const SITE_NOT_FOUND_MESSAGE = "Ce site est introuvable.";
export const LOAD_FAILED_MESSAGE = "La comparaison n'a pas pu être lue pour le moment. Réessayez dans un instant.";
export const LIST_ERROR_MESSAGE = "Impossible de charger la liste. Veuillez réessayer.";

// --- Chargement de l'écran (sérialisable : produit par le chargeur serveur) ---

export type ComparisonSelection = { fromId: string; toId: string };

/** Une ligne du tableau des contrôles : comptes de pages (un contrôle de site compte pour 1). */
export type CheckComparisonRowView = {
  checkId: string;
  label: string;
  severity: AuditSeverity;
  isCustom: boolean;
  scope: "page" | "site";
  newCount: number;
  fixedCount: number;
  unchangedCount: number;
};

export type ComparisonData = {
  from: AuditChoiceView;
  to: AuditChoiceView;
  checks: CheckComparisonRowView[];
  pagesAdded: number;
  pagesRemoved: number;
};

export type ComparisonBody =
  | { kind: "ready"; data: ComparisonData }
  | { kind: "single" } // moins de deux audits terminés
  | { kind: "unavailable"; message: string }; // purgé, introuvable, impossible : message du serveur tel quel

export type ComparisonLoad =
  | { kind: "no-audit" }
  | { kind: "not-found" }
  | { kind: "failed" }
  | {
      kind: "loaded";
      siteId: string;
      history: AuditChoiceView[];
      scores: ScorePointView[];
      selection: ComparisonSelection | null;
      notice: string | null;
      body: ComparisonBody;
    };

// --- Sélection ---

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

type SearchParams = Record<string, string | string[] | undefined>;

function firstId(v: string | string[] | undefined): string | null {
  const raw = Array.isArray(v) ? v[0] : v;
  const t = typeof raw === "string" ? raw.trim() : "";
  return ID_RE.test(t) ? t : null;
}

/** `?vers=<audit récent>&depuis=<audit de référence>` : valeurs absentes ou mal formées = null. */
export function parseCompareSearch(sp: SearchParams): { vers: string | null; depuis: string | null } {
  return { vers: firstId(sp.vers), depuis: firstId(sp.depuis) };
}

const time = (iso: string): number => {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? 0 : t;
};

/** Du plus récent au plus ancien (copie). */
export function sortByRecent(audits: readonly AuditChoiceView[]): AuditChoiceView[] {
  return audits.slice().sort((a, b) => time(b.date) - time(a.date));
}

/** Range deux identifiants (ancien, récent) d'après les dates connues de l'historique ; sinon garde l'ordre reçu (a = ancien). */
export function orderPair(history: readonly AuditChoiceView[], a: string, b: string): ComparisonSelection {
  const da = history.find((x) => x.id === a);
  const db = history.find((x) => x.id === b);
  if (da && db && time(da.date) > time(db.date)) return { fromId: b, toId: a };
  return { fromId: a, toId: b };
}

/**
 * Audits comparés. Par défaut : les deux derniers audits terminés dont le détail est conservé. `vers` et `depuis`
 * explicites sont respectés (rangés du plus ancien au plus récent) ; un seul fourni = l'autre est déduit ; deux fois
 * le même audit est refusé (retour à la sélection par défaut, avec un avis). Null : pas assez d'audits comparables.
 */
export function resolveSelection(
  history: readonly AuditChoiceView[],
  vers: string | null,
  depuis: string | null,
): { selection: ComparisonSelection | null; notice: string | null } {
  const recent = sortByRecent(history);
  const usable = recent.filter((a) => !a.detailsPurged);
  const defaults = (): ComparisonSelection | null => (usable.length >= 2 ? { fromId: usable[1].id, toId: usable[0].id } : null);

  if (vers && depuis) {
    if (vers === depuis) return { selection: defaults(), notice: SAME_AUDIT_NOTICE };
    return { selection: orderPair(history, depuis, vers), notice: null };
  }
  if (vers) {
    const known = recent.find((a) => a.id === vers);
    const before = usable.find((a) => a.id !== vers && (!known || time(a.date) <= time(known.date)));
    return { selection: before ? { fromId: before.id, toId: vers } : null, notice: null };
  }
  if (depuis) {
    const known = recent.find((a) => a.id === depuis);
    // L'audit utilisable le plus proche après le départ (liste du plus récent au plus ancien : le dernier qui convient) ; départ inconnu : le plus récent.
    const newer = usable.filter((a) => a.id !== depuis && (!known || time(a.date) >= time(known.date)));
    const after = known ? newer[newer.length - 1] : newer[0];
    return { selection: after ? { fromId: depuis, toId: after.id } : null, notice: null };
  }
  return { selection: defaults(), notice: null };
}

/**
 * Clic sur un audit de l'historique : il devient l'audit comparé s'il est plus récent que l'audit de départ, sinon
 * l'audit de départ. Cliquer un audit déjà sélectionné ne change rien.
 */
export function selectFromHistory(history: readonly AuditChoiceView[], clickedId: string, current: ComparisonSelection): ComparisonSelection {
  if (clickedId === current.fromId || clickedId === current.toId) return current;
  const clicked = history.find((a) => a.id === clickedId);
  const from = history.find((a) => a.id === current.fromId);
  if (!clicked) return current;
  if (from && time(clicked.date) < time(from.date)) return { fromId: clickedId, toId: current.toId };
  return { fromId: current.fromId, toId: clickedId };
}

/** Adresse de l'écran pour une sélection (identifiants encodés). */
export function comparisonHref(siteId: string, sel: ComparisonSelection): string {
  const q = new URLSearchParams({ vers: sel.toId, depuis: sel.fromId });
  return `/seo/${encodeURIComponent(siteId)}/audit/comparaison?${q.toString()}`;
}

// --- Libellés ---

export function triggerLabel(t: AuditTriggerValue | null): string {
  return t === "SCHEDULED" ? "Planifié" : t === "MANUAL" ? "Manuel" : "—";
}

/** Libellé du catalogue ; contrôle personnalisé : son nom, sinon « Contrôle personnalisé » ; sinon l'identifiant. */
export function checkLabelOf(checkId: string, customNames: Readonly<Record<string, string>> = {}): string {
  const def = getCheck(checkId);
  if (def) return def.label;
  if (checkId.startsWith("custom:")) return customNames[checkId]?.trim() || "Contrôle personnalisé";
  return checkId;
}

const SEV_RANK: Record<AuditSeverity, number> = { ERROR: 0, WARNING: 1, NOTICE: 2 };

/** Ligne de tableau d'un contrôle comparé. Tri : nouveaux décroissants, corrigés décroissants, niveau, libellé. */
export function toCheckRows(
  checks: readonly { checkId: string; severity: AuditSeverity; newCount: number; fixedCount: number; unchangedCount: number }[],
  customNames: Readonly<Record<string, string>> = {},
): CheckComparisonRowView[] {
  return checks
    .map(
      (c): CheckComparisonRowView => ({
        checkId: c.checkId,
        label: checkLabelOf(c.checkId, customNames),
        severity: c.severity,
        isCustom: c.checkId.startsWith("custom:"),
        scope: getCheck(c.checkId)?.scope ?? "page",
        newCount: c.newCount,
        fixedCount: c.fixedCount,
        unchangedCount: c.unchangedCount,
      }),
    )
    .sort(
      (a, b) =>
        b.newCount - a.newCount || b.fixedCount - a.fixedCount || SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.label.localeCompare(b.label, "fr"),
    );
}

export function checkTotals(rows: readonly CheckComparisonRowView[]): { newCount: number; fixedCount: number; unchangedCount: number } {
  const t = { newCount: 0, fixedCount: 0, unchangedCount: 0 };
  for (const r of rows) {
    t.newCount += r.newCount;
    t.fixedCount += r.fixedCount;
    t.unchangedCount += r.unchangedCount;
  }
  return t;
}

export function newCountText(n: number): string {
  return `${formatCount(n)} ${n > 1 ? "nouveaux" : "nouveau"}`;
}
export function fixedCountText(n: number): string {
  return `${formatCount(n)} ${n > 1 ? "corrigés" : "corrigé"}`;
}
export function pagesAddedText(n: number): string {
  return `${formatCount(n)} ${n > 1 ? "pages ajoutées" : "page ajoutée"}`;
}
export function pagesRemovedText(n: number): string {
  return `${formatCount(n)} ${n > 1 ? "pages disparues" : "page disparue"}`;
}

// --- Listes paginées à la demande ---

export const COMPARED_PAGE_SIZE = 50;

export type ComparedListQuery =
  | { source: "issues"; siteId: string; fromId: string; toId: string; checkId: string; type: "nouveaux" | "corriges" }
  | { source: "pages"; siteId: string; fromId: string; toId: string; type: "ajoutees" | "disparues" };

/** Adresse de la route de lecture (`compare/problemes` ou `compare/pages`), paramètres encodés. */
export function buildComparedListUrl(q: ComparedListQuery, page: number, pageSize: number = COMPARED_PAGE_SIZE): string {
  const sp = new URLSearchParams();
  if (q.source === "issues") sp.set("controle", q.checkId);
  sp.set("type", q.type);
  sp.set("vers", q.toId);
  sp.set("depuis", q.fromId);
  sp.set("page", String(Math.max(1, Math.floor(page) || 1)));
  sp.set("taille", String(pageSize));
  const route = q.source === "issues" ? "problemes" : "pages";
  return `/api/seo/${encodeURIComponent(q.siteId)}/audit/compare/${route}?${sp.toString()}`;
}

/** Clé stable d'une requête (change quand la liste demandée change). */
export function comparedListKey(q: ComparedListQuery): string {
  return q.source === "issues" ? `i|${q.siteId}|${q.fromId}|${q.toId}|${q.checkId}|${q.type}` : `p|${q.siteId}|${q.fromId}|${q.toId}|${q.type}`;
}

export type ComparedUrlsData = { total: number; page: number; pageSize: number; urls: string[] };

export type ComparedUrlsOutcome =
  | { kind: "ok"; data: ComparedUrlsData }
  | { kind: "purged"; message: string }
  | { kind: "error"; message: string }
  | { kind: "aborted" };

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
const asInt = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);

/** Lecture tolérante de `{ total, page, pageSize, urls }` : jamais d'exception. */
export function parseComparedUrls(json: unknown): ComparedUrlsData {
  const src = isRecord(json) ? json : {};
  const urls = Array.isArray(src.urls) ? src.urls.filter((u): u is string => typeof u === "string") : [];
  return {
    total: Math.max(0, asInt(src.total) ?? urls.length),
    page: Math.max(1, asInt(src.page) ?? 1),
    pageSize: Math.max(1, asInt(src.pageSize) ?? COMPARED_PAGE_SIZE),
    urls,
  };
}

function serverMessage(body: unknown): string {
  return isRecord(body) && typeof body.error === "string" && body.error.trim() ? body.error : LIST_ERROR_MESSAGE;
}

/** Charge une page de la liste. Les erreurs sont renvoyées (jamais levées) ; 409 = détail purgé (message du serveur tel quel). */
export async function loadComparedUrls(fetchImpl: FetchLike, url: string, signal?: AbortSignal): Promise<ComparedUrlsOutcome> {
  try {
    const res = await fetchImpl(url, { signal });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (signal?.aborted) return { kind: "aborted" };
    if (res.status === 409) return { kind: "purged", message: serverMessage(body) };
    if (!res.ok) return { kind: "error", message: serverMessage(body) };
    return { kind: "ok", data: parseComparedUrls(body) };
  } catch (e) {
    if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) return { kind: "aborted" };
    return { kind: "error", message: LIST_ERROR_MESSAGE };
  }
}

/**
 * Les écarts entre les deux audits en une phrase chacun, avec le sens écrit en toutes lettres (la couleur et la flèche
 * ne suffisent pas). `scoreDelta` null : score indisponible, aucune phrase sur le score.
 */
export function comparisonSummary(scoreDelta: number | null, counts: { ERROR: number; WARNING: number; NOTICE: number }): string[] {
  const out: string[] = [];
  const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
  if (scoreDelta !== null) {
    const n = Math.abs(scoreDelta);
    out.push(
      scoreDelta === 0
        ? "Le score de santé n'a pas changé."
        : `Le score de santé a ${scoreDelta > 0 ? "monté" : "baissé"} de ${nf.format(n)} point${n >= 2 ? "s" : ""}.`,
    );
  }
  const words = [
    { key: "ERROR", one: "erreur", many: "erreurs" },
    { key: "WARNING", one: "avertissement", many: "avertissements" },
    { key: "NOTICE", one: "remarque", many: "remarques" },
  ] as const;
  const parts = words
    .filter((w) => counts[w.key] !== 0)
    .map((w) => {
      const n = Math.abs(counts[w.key]);
      return `${nf.format(n)} ${n > 1 ? w.many : w.one} de ${counts[w.key] > 0 ? "plus" : "moins"}`;
    });
  out.push(parts.length ? `${parts.join(", ")}.` : "Autant d'erreurs, d'avertissements et de remarques qu'avant.");
  return out;
}
