import { JWT } from "google-auth-library";
import { getEnv } from "@/lib/env";
import { explainGoogleError, parseCredentials, type GscCredentials } from "@/lib/gsc";
import { HttpError } from "@/lib/http";
import { isIsoDate } from "@/lib/seo/period";
import type { DateRange, IsoDate } from "@/lib/seo/types";

/**
 * Client Google Analytics 4 (Data API, REST v1beta) — lecture seule, côté serveur, avec le MÊME compte de service
 * que Search Console (GSC_CREDENTIALS). Seul changement côté Google : ajouter son adresse comme « Lecteur » de la
 * propriété GA4 et activer l'API « Google Analytics Data API » dans le projet Google Cloud.
 */

const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const BASE = "https://analyticsdata.googleapis.com/v1beta/properties";
const TIMEOUT_MS = 30_000;
/** Maximum accepté par l'API pour une page de résultats. */
const PAGE_SIZE = 100_000;
/** Garde-fou : jamais plus de 100 pages (10 millions de lignes) pour une même demande. */
const MAX_PAGES = 100;

export type Ga4OrganicDefinition = "GOOGLE_ORGANIC" | "ORGANIC_SEARCH_CHANNEL";

/**
 * DÉCISION DE L'UTILISATEUR : le trafic organique GA4 compte TOUS les moteurs de recherche.
 *  - "ORGANIC_SEARCH_CHANNEL" (défaut) : canal par défaut GA4 « Organic Search » (filtre sessionDefaultChannelGroup) :
 *    Google, Bing, DuckDuckGo, Ecosia… sont comptés. Search Console, elle, ne couvre que Google : les sessions GA4
 *    et les clics Search Console ne sont donc pas strictement comparables.
 *  - "GOOGLE_ORGANIC" : sessions dont la source est « google » ET le support « organic » (Google uniquement) ;
 *    reste disponible, il suffit de changer cette constante.
 * Changer la constante ne recalcule pas l'historique : les données déjà importées gardent l'ancienne définition
 * (réimporter l'historique si on la change).
 */
export const GA4_ORGANIC_DEFINITION: Ga4OrganicDefinition = "ORGANIC_SEARCH_CHANNEL";

const exact = (fieldName: string, value: string) => ({ filter: { fieldName, stringFilter: { matchType: "EXACT", value, caseSensitive: false } } });

/** Filtre de dimension de l'API GA4 qui ne garde que les sessions organiques selon la définition choisie. */
export function organicDimensionFilter(definition: Ga4OrganicDefinition = GA4_ORGANIC_DEFINITION): Record<string, unknown> {
  if (definition === "ORGANIC_SEARCH_CHANNEL") return exact("sessionDefaultChannelGroup", "Organic Search");
  return { andGroup: { expressions: [exact("sessionSource", "google"), exact("sessionMedium", "organic")] } };
}

/** Ce que Google a répondu, en français et avec la marche à suivre GA4. Jamais la clé ni la réponse brute. */
export function explainGa4Error(err: unknown, serviceAccount: string): string {
  const e = err as { code?: number | string; status?: number; message?: string; response?: { status?: number; data?: { error?: { message?: string; status?: string; errors?: { reason?: string }[] } | string } } };
  const status = Number(e?.response?.status ?? e?.status ?? e?.code);
  const data = e?.response?.data;
  const detail = typeof data === "object" && data ? data.error : undefined;
  const reason = typeof detail === "object" && detail ? `${detail.errors?.[0]?.reason ?? ""} ${detail.status ?? ""} ${detail.message ?? ""}` : "";

  if (status === 403 && /accessnotconfigured|service_disabled|has not been used|is disabled|api.*not.*enabled/i.test(reason)) {
    return "L'API « Google Analytics Data API » n'est pas activée dans le projet Google Cloud du compte de service : APIs et services → Bibliothèque → Google Analytics Data API → Activer.";
  }
  if (status === 403) {
    return `Google refuse l'accès à cette propriété GA4 : dans Google Analytics, Admin → Gestion des accès à la propriété, ajoutez ${serviceAccount} avec le rôle « Lecteur ».`;
  }
  if (status === 400 || status === 404) {
    return `GA4 n'a pas accepté la demande (HTTP ${status}) : vérifiez l'identifiant de propriété GA4 du site (numérique, sans « G- »).`;
  }
  return explainGoogleError(err, serviceAccount);
}

export type Ga4Transport = (method: "POST", url: string, body: unknown) => Promise<unknown>;

export interface Ga4Client {
  serviceAccount: string;
  request<T>(url: string, body: unknown): Promise<T>;
}

export function createGa4Client(creds: GscCredentials, transport?: Ga4Transport): Ga4Client {
  const send: Ga4Transport =
    transport ??
    (() => {
      const jwt = new JWT({ email: creds.clientEmail, key: creds.privateKey, scopes: [SCOPE] });
      return async (method, url, body) => (await jwt.request({ url, method, data: body, timeout: TIMEOUT_MS })).data;
    })();

  return {
    serviceAccount: creds.clientEmail,
    async request<T>(url: string, body: unknown): Promise<T> {
      try {
        return (await send("POST", url, body)) as T;
      } catch (err) {
        const message = explainGa4Error(err, creds.clientEmail);
        const status = Number((err as { response?: { status?: number } })?.response?.status);
        console.error("[ga4]", message, Number.isFinite(status) ? `(HTTP ${status})` : ""); // jamais la réponse brute
        throw new HttpError(502, message);
      }
    },
  };
}

let shared: { key: string; client: Ga4Client } | null = null;

/** Client partagé ; null si GSC_CREDENTIALS n'est pas renseigné. Lève une erreur claire si la clé est illisible. */
export function sharedGa4Client(): Ga4Client | null {
  const raw = getEnv().GSC_CREDENTIALS ?? "";
  const creds = parseCredentials(raw);
  if (!creds) return null;
  if (shared?.key !== raw) shared = { key: raw, client: createGa4Client(creds) };
  return shared.client;
}

// ─────────────────────────────────────────────────────────────
// Lecture : sessions et conversions organiques par page d'arrivée et par jour
// ─────────────────────────────────────────────────────────────

export interface Ga4PageDay {
  date: IsoDate;
  landingPage: string;
  sessions: number;
  conversions: number;
}

interface ReportResponse {
  rows?: { dimensionValues?: { value?: unknown }[]; metricValues?: { value?: unknown }[] }[];
  rowCount?: number | string;
}

/** Nombre lu avec tolérance (GA4 renvoie des chaînes) ; null si illisible ou négatif. */
function readNumber(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** « 20261012 » → « 2026-10-12 » ; null si ce n'est pas une vraie date. */
function readDate(value: unknown): IsoDate | null {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return null;
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  return isIsoDate(iso) ? iso : null;
}

/**
 * Sessions organiques et conversions (événements clés) de la propriété sur la plage, par jour et par page d'arrivée.
 * Les lignes invalides sont ignorées, les doublons (même jour et même page) additionnés. Le chemin de la page est
 * gardé tel que GA4 le renvoie (« (not set) » compris).
 */
export async function fetchOrganicLandingPages(
  client: Ga4Client,
  propertyId: string,
  range: DateRange,
  options: { pageSize?: number; definition?: Ga4OrganicDefinition } = {},
): Promise<Ga4PageDay[]> {
  if (!/^\d{1,20}$/.test(propertyId.trim())) {
    throw new HttpError(400, "Identifiant de propriété GA4 invalide : il doit être numérique (Admin → Détails de la propriété), sans « G- ».");
  }
  const url = `${BASE}/${propertyId.trim()}:runReport`;
  const limit = options.pageSize ?? PAGE_SIZE;
  const merged = new Map<string, Ga4PageDay>();

  for (let page = 0, offset = 0; page < MAX_PAGES; page++) {
    const res = await client.request<ReportResponse>(url, {
      dateRanges: [{ startDate: range.from, endDate: range.to }],
      dimensions: [{ name: "date" }, { name: "landingPage" }],
      metrics: [{ name: "sessions" }, { name: "keyEvents" }],
      dimensionFilter: organicDimensionFilter(options.definition ?? GA4_ORGANIC_DEFINITION),
      limit,
      offset,
    });
    const rows = res.rows ?? [];
    for (const row of rows) {
      const date = readDate(row.dimensionValues?.[0]?.value);
      const landingPage = row.dimensionValues?.[1]?.value;
      const sessions = readNumber(row.metricValues?.[0]?.value);
      const conversions = readNumber(row.metricValues?.[1]?.value);
      if (!date || typeof landingPage !== "string" || landingPage === "" || sessions === null || conversions === null) continue;
      const key = `${date}|${landingPage}`;
      const known = merged.get(key);
      if (known) {
        known.sessions += Math.round(sessions);
        known.conversions += conversions;
      } else {
        merged.set(key, { date, landingPage, sessions: Math.round(sessions), conversions });
      }
    }
    offset += rows.length;
    const total = Number(res.rowCount);
    if (rows.length === 0 || rows.length < limit || (Number.isFinite(total) && offset >= total)) break;
  }

  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date) || a.landingPage.localeCompare(b.landingPage));
}
