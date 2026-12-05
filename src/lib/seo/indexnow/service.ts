/**
 * IndexNow : clé du site, vérification du fichier de clé, envoi d'adresses, journal.
 * `submitIndexNow` est prévue pour un branchement ultérieur après publication d'une page.
 * Toute requête vers le site de l'utilisateur passe par le récupérateur protégé de l'audit (SSRF).
 */
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { normalizeHost } from "@/lib/search";
import { createGuardedFetcher, FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import type { GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import {
  INDEXNOW_ENDPOINT,
  INDEXNOW_HISTORY_SIZE,
  INDEXNOW_SAMPLE_SIZE,
  INDEXNOW_SCREEN_MAX_URLS,
  boundedError,
  generateIndexNowKey,
  interpretIndexNowResponse,
  keyFileMatches,
  keyFileName,
  keyFileUrl,
  validateIndexNowUrls,
} from "./logic";
import type { IndexNowSendResult, IndexNowStateDto, IndexNowSubmissionDto, IndexNowVerifyResult } from "./types";

const USER_AGENT = "Mozilla/5.0 (compatible; MissionControlIndexNow/1.0)";
const VERIFY_TIMEOUT_MS = 10_000;
const VERIFY_MAX_BYTES = 4096;
const SEND_TIMEOUT_MS = 10_000;

export interface IndexNowDeps {
  /** Appel HTTP vers l'API IndexNow (défaut : fetch global). */
  fetch?: typeof fetch;
  /** Fabrique du récupérateur protégé pour le domaine du site (défaut : celui de l'audit). */
  createFetcher?: (domain: string) => GuardedFetcher;
  /** Adresse de l'API (défaut : api.indexnow.org). */
  endpoint?: string;
  /** Nombre maximal d'adresses par envoi (défaut : 100 ; l'API en accepte 10 000). */
  maxUrls?: number;
}

async function loadSite(siteId: string) {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true, indexNowKey: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  return site;
}

async function loadWritableSite(siteId: string) {
  const site = await loadSite(siteId);
  if (site.archivedAt) throw new HttpError(409, "Ce site est archivé : IndexNow n'est plus modifiable.");
  return site;
}

function toSubmissionDto(r: { id: number; createdAt: Date; urlCount: number; urlsSample: string; httpStatus: number | null; ok: boolean; error: string | null }): IndexNowSubmissionDto {
  let sample: string[] = [];
  try {
    const parsed: unknown = JSON.parse(r.urlsSample);
    if (Array.isArray(parsed)) sample = parsed.filter((x): x is string => typeof x === "string").slice(0, INDEXNOW_SAMPLE_SIZE);
  } catch {
    sample = [];
  }
  return { id: r.id, createdAt: r.createdAt.toISOString(), urlCount: r.urlCount, urlsSample: sample, httpStatus: r.httpStatus, ok: r.ok, error: r.error };
}

/** Clé, consignes et 20 derniers envois. */
export async function readIndexNow(siteId: string): Promise<IndexNowStateDto> {
  const site = await loadSite(siteId);
  const domain = normalizeHost(site.domain);
  const rows = await prisma.seoIndexNowSubmission.findMany({ where: { siteId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: INDEXNOW_HISTORY_SIZE });
  const key = site.indexNowKey;
  return {
    siteId,
    domain,
    archived: site.archivedAt !== null,
    key,
    keyFileName: key ? keyFileName(key) : null,
    keyFileUrl: key ? keyFileUrl(domain, key) : null,
    keyFileContent: key,
    maxUrlsPerSend: INDEXNOW_SCREEN_MAX_URLS,
    history: rows.map(toSubmissionDto),
  };
}

/** Crée la clé, ou en génère une nouvelle (l'ancienne cesse d'être utilisée). */
export async function createOrRegenerateKey(siteId: string): Promise<IndexNowStateDto> {
  await loadWritableSite(siteId);
  await prisma.site.update({ where: { id: siteId }, data: { indexNowKey: generateIndexNowKey() } });
  return readIndexNow(siteId);
}

export async function deleteKey(siteId: string): Promise<IndexNowStateDto> {
  await loadWritableSite(siteId);
  await prisma.site.update({ where: { id: siteId }, data: { indexNowKey: null } });
  return readIndexNow(siteId);
}

/** Lit `https://{domaine}/{clé}.txt` (récupérateur protégé) et compare son contenu à la clé. Rien n'est écrit. */
export async function verifyKeyFile(siteId: string, deps: IndexNowDeps = {}): Promise<IndexNowVerifyResult> {
  const site = await loadWritableSite(siteId);
  if (!site.indexNowKey) throw new HttpError(409, "Aucune clé IndexNow n'est configurée pour ce site.");
  const domain = normalizeHost(site.domain);
  const url = keyFileUrl(domain, site.indexNowKey);
  const fetcher = (deps.createFetcher ?? ((d: string) => createGuardedFetcher({ domain: d, userAgent: USER_AGENT, defaultTimeoutMs: VERIFY_TIMEOUT_MS, totalTimeoutMs: 15_000 })))(domain);
  try {
    const r = await fetcher.fetchFollow({ url, method: "GET", maxBytes: VERIFY_MAX_BYTES, timeoutMs: VERIFY_TIMEOUT_MS, accept: "text/plain,*/*;q=0.5" });
    if (r.leftDomain) return { status: "unreachable", httpStatus: null, url, message: "Le fichier redirige vers un autre site : la vérification est refusée." };
    if (r.loop || r.tooManyRedirects) return { status: "unreachable", httpStatus: null, url, message: "Le fichier boucle sur des redirections : il est injoignable." };
    const status = r.response.status;
    if (status !== 200) return { status: "not_found", httpStatus: status, url, message: `Fichier introuvable (code ${status}). Déposez-le à la racine du site.` };
    if (keyFileMatches(r.response.body.toString("utf8"), site.indexNowKey)) return { status: "ok", httpStatus: 200, url, message: "Fichier trouvé et conforme : il contient bien la clé." };
    return { status: "different", httpStatus: 200, url, message: "Fichier trouvé, mais son contenu est différent de la clé. Il doit contenir la clé seule, sans autre texte." };
  } catch (e) {
    if (e instanceof FetchGuardError) return { status: "unreachable", httpStatus: null, url, message: `Fichier injoignable : ${e.message}` };
    return { status: "unreachable", httpStatus: null, url, message: "Fichier injoignable (erreur inattendue)." };
  }
}

/**
 * Envoie des adresses à IndexNow et journalise l'envoi. Lève `HttpError` pour un refus de validation (aucune clé, site archivé ou
 * inconnu, adresses invalides) : rien n'est alors envoyé ni journalisé. Un échec réseau ou une réponse d'erreur est journalisé
 * et renvoyé (`ok: false`), sans lever.
 */
export async function submitIndexNow(siteId: string, urls: string[], deps: IndexNowDeps = {}): Promise<IndexNowSendResult> {
  const site = await loadWritableSite(siteId);
  const key = site.indexNowKey;
  if (!key) throw new HttpError(409, "Créez d'abord une clé IndexNow pour ce site.");
  const check = validateIndexNowUrls(urls, site.domain, deps.maxUrls ?? INDEXNOW_SCREEN_MAX_URLS);
  if (!check.ok) throw new HttpError(400, check.error);

  const doFetch = deps.fetch ?? fetch;
  let httpStatus: number | null = null;
  try {
    const res = await doFetch(deps.endpoint ?? INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: check.host, key, keyLocation: keyFileUrl(check.host, key), urlList: check.urls }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    httpStatus = typeof res.status === "number" ? res.status : null;
    // Le corps n'est jamais utilisé ni affiché : on le libère simplement (forme à confirmer au premier appel réel).
    try {
      await res.body?.cancel();
    } catch {
      /* corps illisible : sans importance */
    }
  } catch {
    httpStatus = null;
  }

  const outcome = interpretIndexNowResponse(httpStatus);
  const row = await prisma.seoIndexNowSubmission.create({
    data: {
      siteId,
      urlCount: check.urls.length,
      urlsSample: JSON.stringify(check.urls.slice(0, INDEXNOW_SAMPLE_SIZE)),
      httpStatus: outcome.httpStatus,
      ok: outcome.ok,
      error: outcome.ok ? null : boundedError(outcome.message),
    },
    select: { id: true },
  });
  return { id: row.id, ok: outcome.ok, httpStatus: outcome.httpStatus, urlCount: check.urls.length, message: outcome.message };
}
