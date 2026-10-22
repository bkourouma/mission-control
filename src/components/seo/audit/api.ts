/**
 * Appels réseau de l'écran Audit : réglages et audits (lancer, lister, lire, annuler).
 *
 * Forme réelle des routes de réglages et d'audits : GET et PATCH `/api/seo/${siteId}/audit/settings` répondent `{ settings }` ; le DTO nu
 * est encore toléré par prudence. Le PATCH reçoit une mise à jour partielle (auditSettingsUpdateSchema) ; les identifiants
 * HTTP n'y figurent que s'ils sont remplacés (objet) ou effacés (null) et ne reviennent jamais dans la réponse.
 * Audits : GET `/audit/runs?limite=` → `{ runs }` ; POST `/audit/runs` → 201 `{ run }` ; GET `/audit/runs/:id` → `{ run }` ;
 * POST `/audit/runs/:id/cancel` → `{ run }`. Les erreurs sont `{ error: "message français" }`.
 */
import { api } from "@/lib/api-client";
import { AUDIT_STATUSES } from "@/lib/seo/audit/types";
import type { AuditStatusValue, AuditTriggerValue } from "@/lib/seo/audit/types";
import { AUDIT_BOTS, AUDIT_FREQUENCIES } from "@/lib/seo/audit/types-settings";
import type { AuditSettingsDto, AuditSettingsUpdate } from "@/lib/seo/audit/types-settings";

const MESSAGE_REPONSE = "Réponse inattendue du serveur pour les réglages de l'audit.";

const estObjet = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const estListe = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === "string");

function estDto(v: unknown): v is AuditSettingsDto {
  if (!estObjet(v)) return false;
  return (
    (AUDIT_FREQUENCIES as readonly unknown[]).includes(v.frequency) &&
    (AUDIT_BOTS as readonly unknown[]).includes(v.bot) &&
    ["hour", "minute", "weekday", "requestsPerSecond", "maxPages"].every((k) => typeof v[k] === "number") &&
    ["renderJs", "sourceSite", "sourceSitemap", "sourceUrlList", "hasCredentials", "respectRobots"].every((k) => typeof v[k] === "boolean") &&
    ["urlList", "includeRules", "excludeRules", "stripParams", "speedPages"].every((k) => estListe(v[k]))
  );
}

/** Extrait le DTO d'une réponse brute (`{ settings }`, ou DTO nu par prudence) ; lève une erreur française sinon (sans citer la réponse). */
export function unwrapSettings(raw: unknown): AuditSettingsDto {
  if (estObjet(raw) && estDto(raw.settings)) return raw.settings;
  if (estDto(raw)) return raw;
  throw new Error(MESSAGE_REPONSE);
}

export function auditSettingsUrl(siteId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/audit/settings`;
}

export async function getAuditSettings(siteId: string): Promise<AuditSettingsDto> {
  return unwrapSettings(await api<unknown>(auditSettingsUrl(siteId)));
}

export async function saveAuditSettings(siteId: string, update: AuditSettingsUpdate): Promise<AuditSettingsDto> {
  return unwrapSettings(await api<unknown>(auditSettingsUrl(siteId), { method: "PATCH", body: update }));
}

// ───────────── Audits ─────────────

/** Progression d'un audit telle que renvoyée en JSON. */
export type AuditRunProgressApi = {
  pagesDiscovered: number;
  pagesCrawled: number;
  /** Plafond de pages de cet audit, null si inconnu. */
  maxPages: number | null;
  /** 0-100 ; null en file ; plafonné à 99 en cours ; 100 en succès. */
  percent: number | null;
};

/** Résumé d'un audit tel que renvoyé par les routes (dates en texte ISO). */
export type AuditRunApi = {
  id: string;
  status: AuditStatusValue;
  trigger: AuditTriggerValue;
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  pagesDiscovered: number;
  pagesCrawled: number;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
  healthScore: number | null;
  error: string | null;
  detailsPurged: boolean;
  progress: AuditRunProgressApi;
};

export type StartRunOutcome =
  | { kind: "started"; run: AuditRunApi }
  | { kind: "already-running"; message: string }
  | { kind: "archived"; message: string }
  | { kind: "refused"; message: string };

const MESSAGE_AUDIT = "Réponse inattendue du serveur pour les audits.";
const MESSAGE_RESEAU = "Le lancement de l'audit a échoué. Vérifiez votre connexion puis réessayez.";
const nullableNumber = (v: unknown) => v === null || typeof v === "number";
const nullableString = (v: unknown) => v === null || typeof v === "string";

function estRun(v: unknown): v is AuditRunApi {
  if (!estObjet(v) || !estObjet(v.progress)) return false;
  const p = v.progress;
  return (
    typeof v.id === "string" &&
    (AUDIT_STATUSES as readonly unknown[]).includes(v.status) &&
    typeof v.trigger === "string" &&
    typeof v.queuedAt === "string" &&
    nullableString(v.startedAt) &&
    nullableString(v.finishedAt) &&
    ["pagesDiscovered", "pagesCrawled", "errorCount", "warningCount", "noticeCount"].every((k) => typeof v[k] === "number") &&
    nullableNumber(v.healthScore) &&
    nullableString(v.error) &&
    typeof v.detailsPurged === "boolean" &&
    typeof p.pagesDiscovered === "number" &&
    typeof p.pagesCrawled === "number" &&
    nullableNumber(p.maxPages) &&
    nullableNumber(p.percent)
  );
}

/** Extrait `run` d'une réponse brute ; lève une erreur française sinon. */
export function unwrapRun(raw: unknown): AuditRunApi {
  if (estObjet(raw) && estRun(raw.run)) return raw.run;
  throw new Error(MESSAGE_AUDIT);
}

export function auditRunsUrl(siteId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/audit/runs`;
}

/** Audits du site, du plus récent au plus ancien (limite de 1 à 200 côté serveur). */
export async function listAuditRuns(siteId: string, limit?: number): Promise<AuditRunApi[]> {
  const query = limit !== undefined ? `?limite=${encodeURIComponent(String(limit))}` : "";
  const raw = await api<unknown>(`${auditRunsUrl(siteId)}${query}`);
  if (!estObjet(raw) || !Array.isArray(raw.runs) || !raw.runs.every(estRun)) throw new Error(MESSAGE_AUDIT);
  return raw.runs;
}

export async function getAuditRun(siteId: string, runId: string): Promise<AuditRunApi> {
  return unwrapRun(await api<unknown>(`${auditRunsUrl(siteId)}/${encodeURIComponent(runId)}`));
}

export async function cancelAuditRun(siteId: string, runId: string): Promise<AuditRunApi> {
  return unwrapRun(await api<unknown>(`${auditRunsUrl(siteId)}/${encodeURIComponent(runId)}/cancel`, { method: "POST" }));
}

/** Vrai si le message de refus 409 signale un audit déjà en file ou en cours (repli quand le serveur n'envoie pas de `code`). */
export function isAlreadyRunningMessage(message: string): boolean {
  return /d[ée]j[àa] (en cours|en file|actif)/i.test(message);
}

const MESSAGE_ARCHIVE = "Ce site est archivé : aucun audit ne peut être lancé.";
const MESSAGE_SESSION = "Votre session a expiré. Reconnectez-vous puis réessayez.";
const MESSAGE_GENERAL = "L'audit n'a pas pu être lancé. Réessayez dans un instant.";

/**
 * Lance un audit manuel. Ne lève jamais : tout échec devient un résultat avec un message français.
 * Utilise `fetch` directement (et non `api`) pour lire le `code` des 409 : AUDIT_ALREADY_RUNNING ou SITE_ARCHIVED.
 */
export async function startAuditRun(siteId: string): Promise<StartRunOutcome> {
  let res: Response;
  try {
    res = await fetch(auditRunsUrl(siteId), { method: "POST", cache: "no-store" });
  } catch {
    return { kind: "refused", message: MESSAGE_RESEAU };
  }
  let corps: unknown = null;
  try {
    corps = await res.json();
  } catch {
    /* réponse non JSON */
  }
  const objet = estObjet(corps) ? corps : null;
  if (res.ok) {
    if (!objet || !estRun(objet.run)) return { kind: "refused", message: MESSAGE_AUDIT };
    return { kind: "started", run: objet.run };
  }
  const message = objet && typeof objet.error === "string" && objet.error.trim() ? objet.error : "";
  const code = objet && typeof objet.code === "string" ? objet.code : null;
  if (res.status === 409) {
    if (code === "AUDIT_ALREADY_RUNNING" || (code === null && isAlreadyRunningMessage(message))) {
      return { kind: "already-running", message: message || "Un audit est déjà en cours ou en attente pour ce site." };
    }
    if (code === "SITE_ARCHIVED") return { kind: "archived", message: message || MESSAGE_ARCHIVE };
    return { kind: "refused", message: message || MESSAGE_GENERAL };
  }
  if (res.status === 401) return { kind: "refused", message: MESSAGE_SESSION };
  // 400 (ex. Chromium absent) et 404 : message du serveur tel quel ; erreurs serveur : message général.
  if (res.status >= 500) return { kind: "refused", message: MESSAGE_GENERAL };
  return { kind: "refused", message: message || MESSAGE_GENERAL };
}

/** Vrai tant que le serveur recalcule les chiffres de l'audit (route légère `audit/recalcul`). */
export async function fetchRecalculating(siteId: string, auditId?: string): Promise<boolean> {
  const raw = await api<unknown>(`/api/seo/${encodeURIComponent(siteId)}/audit/recalcul${auditId ? `?audit=${encodeURIComponent(auditId)}` : ""}`);
  if (!estObjet(raw) || typeof raw.recalculating !== "boolean") throw new Error(MESSAGE_AUDIT);
  return raw.recalculating;
}
