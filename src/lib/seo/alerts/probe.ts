import { normalizeHost } from "@/lib/search";
import type { AlertCandidate, EvaluationResult, OpenAlertRef } from "./eval-types";
import { pageErrorKey } from "./types";

/**
 * Sonde des pages importantes : règles PURES (aucun accès aux données ni au réseau). La lecture des pages et l'écriture en
 * base sont faites par `probe-tick.ts`.
 */

/** Nombre de pages contrôlées au plus par site. */
export const MAX_PROBE_PAGES = 20;
/** Échecs consécutifs (réponses 4xx ou 5xx) à partir desquels l'alerte est levée. */
export const PROBE_FAILURES_BEFORE_ALERT = 2;
/**
 * Une alerte résolue à la main n'est réutilisée (donc ne revient pas) que si l'incident l'a encore rafraîchie récemment :
 * le moteur rafraîchit `lastSeenAt` à chaque passage tant que la panne dure. Au-delà, c'est un nouvel incident.
 */
export const MANUAL_RESOLVE_MEMORY_MS = 3 * 60 * 60 * 1000;

// ───────────── Choix des pages ─────────────

/** Forme comparable d'une adresse : hôte sans « www. », sans protocole ni ancre, sans « / » final, requête gardée. */
function comparableUrl(u: URL): string {
  const path = u.pathname.replace(/\/+$/, "") || "";
  return `${normalizeHost(u.hostname)}${u.port ? `:${u.port}` : ""}${path}${u.search}`.toLowerCase();
}

/** Adresse (sans ancre) d'une page du site, ou null si elle est illisible, hors site ou d'un autre protocole. */
function resolveSitePage(raw: string | null | undefined, base: URL, siteHost: string): URL | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  let u: URL;
  try {
    u = new URL(text, base);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  if (normalizeHost(u.hostname) !== siteHost) return null;
  u.hash = "";
  return u;
}

/**
 * Accueil du site puis pages cibles des mots-clés suivis : 20 au plus, accueil en premier, doublons retirés, adresses relatives
 * complétées avec le domaine du site, adresses d'un autre domaine ignorées. `baseUrl` : adresse de l'accueil (défaut
 * `https://<domaine>/`).
 */
export function selectProbePages(site: { domain: string }, keywordPages: readonly (string | null | undefined)[], o: { baseUrl?: string; max?: number } = {}): string[] {
  const siteHost = normalizeHost(site.domain);
  let base: URL;
  try {
    base = new URL(o.baseUrl ?? `https://${site.domain.trim()}/`);
  } catch {
    return [];
  }
  const max = Math.max(1, o.max ?? MAX_PROBE_PAGES);
  const seen = new Set<string>();
  const out: string[] = [];
  const home = new URL("/", base);
  for (const raw of [home.href, ...keywordPages]) {
    if (out.length >= max) break;
    const u = resolveSitePage(raw, base, siteHost);
    if (!u) continue;
    const key = comparableUrl(u);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u.href);
  }
  return out;
}

// ───────────── Résultat d'un contrôle ─────────────

export type ProbeOutcomeKind = "ok" | "error" | "network";

/** ok = 2xx ou 3xx (une redirection est une bonne réponse) ; error = 4xx ou 5xx ; network = aucune réponse. */
export function classifyProbe(status: number | null | undefined): ProbeOutcomeKind {
  if (status == null || !Number.isFinite(status)) return "network";
  if (status >= 200 && status < 400) return "ok";
  if (status >= 400 && status < 600) return "error";
  return "network"; // code hors norme (1xx, 0) : pas une vraie réponse de page
}

export interface ProbeState {
  failures: number;
  lastStatus: number | null;
  lastError: string | null;
}

/**
 * État après un contrôle.
 * DÉCISION : une panne réseau (délai dépassé, DNS, connexion refusée, refus de la garde SSRF) ne compte PAS comme un échec
 * 4xx/5xx : elle n'incrémente pas `failures`, et elle ne le remet pas à zéro non plus (l'état précédent est conservé). On note
 * seulement `lastStatus` null et un motif court. Raison : un incident du réseau ou de la sonde ne doit ni créer une fausse
 * alerte de page en erreur, ni effacer une vraie série d'échecs.
 */
export function nextProbeState(previous: { failures: number } | null | undefined, outcome: { status: number | null; error?: string | null }): ProbeState {
  const failures = Math.max(0, previous?.failures ?? 0);
  const kind = classifyProbe(outcome.status);
  if (kind === "ok") return { failures: 0, lastStatus: outcome.status, lastError: null };
  if (kind === "error") return { failures: failures + 1, lastStatus: outcome.status, lastError: null };
  return { failures, lastStatus: null, lastError: (outcome.error ?? "aucune réponse").slice(0, 120) };
}

// ───────────── Alertes ─────────────

export interface ProbeRow {
  url: string;
  lastStatus: number | null;
  failures: number;
  /** Dernier code 2xx/3xx connu juste avant la série d'échecs (facultatif). */
  previousOkStatus?: number | null;
}

/** Alerte page_error résolue à la main (sa clé est réutilisée si la panne continue). */
export interface ManualResolvedRef {
  subject: string;
  dedupKey: string;
  lastSeenAt: Date;
}

/** Jour AAAA-MM-JJ (UTC) d'un instant. */
export function dayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function pathLabel(url: string): string {
  try {
    const u = new URL(url);
    // Chemin seul : la query string peut porter un jeton ou un identifiant, et ce titre part sur WhatsApp.
    const text = u.pathname || "/";
    return text.length > 120 ? `${text.slice(0, 117)}...` : text;
  } catch {
    return url.slice(0, 120);
  }
}

function sameUrl(a: string, b: string): boolean {
  try {
    return comparableUrl(new URL(a)) === comparableUrl(new URL(b));
  } catch {
    return a === b;
  }
}

/**
 * Alertes « page en erreur » : une par page dont `failures` >= 2 avec une réponse 4xx ou 5xx.
 * Clé : celle de l'alerte déjà ouverte pour l'URL ; sinon celle d'une alerte résolue à la main pour la même panne (rafraîchie
 * il y a moins de 3 h : elle reste résolue, rien n'est recréé) ; sinon une nouvelle clé datée du jour de `now`.
 * Pendant une panne réseau (aucun code) d'une page déjà en série d'échecs, l'alerte ouverte est gardée telle quelle (keepKeys).
 */
export function buildPageErrorCandidates(o: {
  siteId: string;
  homeUrl: string;
  probes: readonly ProbeRow[];
  openAlerts: readonly OpenAlertRef[];
  manualResolved?: readonly ManualResolvedRef[];
  now: Date;
}): EvaluationResult {
  const candidates: AlertCandidate[] = [];
  const keepKeys: string[] = [];
  const today = dayOf(o.now);
  const pageAlerts = o.openAlerts.filter((a) => a.kind === "page_error");

  for (const p of o.probes) {
    if (p.failures < PROBE_FAILURES_BEFORE_ALERT) continue;
    const open = pageAlerts.find((a) => a.subject === p.url);
    const manual = (o.manualResolved ?? [])
      .filter((m) => m.subject === p.url && o.now.getTime() - m.lastSeenAt.getTime() <= MANUAL_RESOLVE_MEMORY_MS)
      .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())[0];
    // keyPart (contrat) met l'URL en minuscules : deux adresses qui ne diffèrent que par la casse partagent la même clé.
    const key = open?.dedupKey ?? manual?.dedupKey ?? pageErrorKey({ siteId: o.siteId, url: p.url, since: today });

    const status = p.lastStatus;
    if (status == null || classifyProbe(status) !== "error") {
      // Panne réseau en cours sur une page déjà en erreur : on ne résout pas, on ne modifie pas.
      if (open || manual) keepKeys.push(key);
      continue;
    }
    const before = open?.detail.before ?? p.previousOkStatus ?? null;
    candidates.push({
      dedupKey: key,
      kind: "page_error",
      subject: p.url,
      title: `Page en erreur : ${pathLabel(p.url)} (HTTP ${status})`,
      detail: {
        before: typeof before === "number" || typeof before === "string" ? before : null,
        after: status,
        unit: "HTTP",
        page: p.url,
        note: `${p.failures} contrôles consécutifs en erreur.`,
      },
      severity: sameUrl(p.url, o.homeUrl) ? "critical" : "warning",
    });
  }
  return { candidates, keepKeys };
}
