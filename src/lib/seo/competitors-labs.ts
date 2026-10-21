/**
 * Service Labs de l'écran Concurrents (F12) : vue d'un domaine et écart de mots-clés.
 *
 * Règles (spec F12) :
 *  - cache SeoLabsCache de 30 jours, une ligne par (type, cible, lieu, langue) ;
 *  - estimation AVANT tout appel facturé, plafond mensuel vérifié avant l'envoi ;
 *  - une réponse est écrite dans le cache dès qu'elle arrive (le 2e appel d'une vue qui échoue ne fait pas refacturer le 1er) ;
 *  - un appel identique déjà en vol dans le processus est partagé, jamais relancé ;
 *  - un GET (execute: false) ne facture jamais ; un POST sur cache valide sans « actualiser » ne fait aucun appel.
 *
 * Les dépendances (client, cache, compteur de dépense, horloge) sont injectables : les tests n'ont besoin ni de réseau ni de base.
 */
import { DEFAULT_MONTHLY_CAP_USD, estimateLabsCost, roundUsd } from "@/lib/dataforseo/config";
import { tryCreateDataForSeoClient, type DataForSeoClient } from "@/lib/dataforseo/client";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import { DataForSeoApiError, DataForSeoCapReachedError } from "@/lib/dataforseo/errors";
import type { DomainRankOverview, IntersectionItem, RankedKeywordItem } from "@/lib/dataforseo/labs-parse";
import { languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo/locations";
import { getSpendStatus, type SpendLedger } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger } from "@/lib/dataforseo/spend-prisma";
import { HttpError, notFound } from "@/lib/http";
import { buildDomainView, buildGapData } from "./competitors-gap";
import {
  DOMAIN_VIEW_KEYWORD_LIMIT,
  GAP_LIMITS,
  MAX_GAP_DOMAINS,
  type DomainViewData,
  type GapData,
  type GapRequest,
  type LabsCostPart,
  type LabsEnvelope,
  type LabsStatus,
} from "./competitors-types";
import { LABS_CACHE_TTL_DAYS, isLabsCacheFresh, type LabsCacheKind, type SpendStatus } from "./rank-types";

// ─────────────────────────────────────────────────────────────
// Cache
// ─────────────────────────────────────────────────────────────

export interface LabsCacheEntry {
  /** Charge utile déjà décodée (JSON). */
  payload: unknown;
  itemCount: number;
  collectedAt: Date;
}

export interface LabsCacheStore {
  /** null si absent OU si la charge utile est illisible. */
  get(kind: LabsCacheKind, target: string, locationCode: number, languageCode: string): Promise<LabsCacheEntry | null>;
  put(kind: LabsCacheKind, target: string, locationCode: number, languageCode: string, entry: LabsCacheEntry): Promise<void>;
}

/** Cache en mémoire (tests). */
export function createMemoryLabsCache(): LabsCacheStore & { readonly rows: Map<string, LabsCacheEntry> } {
  const rows = new Map<string, LabsCacheEntry>();
  const key = (kind: string, target: string, loc: number, lang: string) => [kind, target, loc, lang].join("\u0000");
  return {
    rows,
    async get(kind, target, loc, lang) {
      const row = rows.get(key(kind, target, loc, lang));
      return row ? { ...row } : null;
    },
    async put(kind, target, loc, lang, entry) {
      rows.set(key(kind, target, loc, lang), { ...entry });
    },
  };
}

/** Interface structurelle minimale de Prisma pour SeoLabsCache (testable avec un faux). */
export interface LabsPrismaLike {
  seoLabsCache: {
    findUnique(args: {
      where: { kind_target_locationCode_languageCode: { kind: string; target: string; locationCode: number; languageCode: string } };
    }): Promise<{ payload: string; itemCount: number; collectedAt: Date } | null>;
    upsert(args: {
      where: { kind_target_locationCode_languageCode: { kind: string; target: string; locationCode: number; languageCode: string } };
      create: { kind: string; target: string; locationCode: number; languageCode: string; payload: string; itemCount: number; collectedAt: Date };
      update: { payload: string; itemCount: number; collectedAt: Date };
    }): Promise<unknown>;
  };
}

/** Cache adossé au modèle Prisma `SeoLabsCache` (client Prisma partagé importé à la première utilisation). */
export function createPrismaLabsCache(prisma?: LabsPrismaLike): LabsCacheStore {
  let client = prisma;
  async function db(): Promise<LabsPrismaLike> {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as LabsPrismaLike;
    return client;
  }
  const where = (kind: string, target: string, locationCode: number, languageCode: string) => ({
    kind_target_locationCode_languageCode: { kind, target, locationCode, languageCode },
  });
  return {
    async get(kind, target, locationCode, languageCode) {
      const row = await (await db()).seoLabsCache.findUnique({ where: where(kind, target, locationCode, languageCode) });
      if (!row) return null;
      try {
        return { payload: JSON.parse(row.payload) as unknown, itemCount: row.itemCount, collectedAt: row.collectedAt };
      } catch {
        return null; // charge utile illisible = absente
      }
    },
    async put(kind, target, locationCode, languageCode, entry) {
      const payload = JSON.stringify(entry.payload);
      await (await db()).seoLabsCache.upsert({
        where: where(kind, target, locationCode, languageCode),
        create: { kind, target, locationCode, languageCode, payload, itemCount: entry.itemCount, collectedAt: entry.collectedAt },
        update: { payload, itemCount: entry.itemCount, collectedAt: entry.collectedAt },
      });
    },
  };
}

// Charges utiles versionnées ------------------------------------------------

interface OverviewPayload {
  v: 1;
  overview: DomainRankOverview;
}
interface ListPayload<T> {
  v: 1;
  /** Nombre de résultats demandés à Labs lors de l'appel. */
  limit: number;
  total: number;
  items: T[];
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** Charge utile lisible et de version connue ? Sinon elle est traitée comme absente. */
function isReadablePayload(kind: LabsCacheKind, raw: unknown): boolean {
  if (!isObj(raw) || raw.v !== 1) return false;
  if (kind === "domain_overview") return isObj(raw.overview) && isObj(raw.overview.organic) && isObj((raw.overview.organic as Record<string, unknown>).buckets);
  return typeof raw.limit === "number" && typeof raw.total === "number" && Array.isArray(raw.items);
}

// ─────────────────────────────────────────────────────────────
// Dépendances
// ─────────────────────────────────────────────────────────────

export interface LabsDeps {
  /** null = identifiants DataForSEO absents. */
  client: DataForSeoClient | null;
  cache: LabsCacheStore;
  ledger: SpendLedger;
  now?: () => Date;
  /** Plafond mensuel en dollars (défaut : DATAFORSEO_MONTHLY_CAP_USD). */
  capUsd?: number;
}

let sharedPrismaCache: LabsCacheStore | null = null;

/**
 * Dépendances de production. Le client est recréé à chaque requête : les identifiants sont lus à l'exécution.
 * Le cache Prisma est unique (les appels en vol sont partagés par cache).
 */
export function defaultLabsDeps(): LabsDeps {
  const ledger = createPrismaSpendLedger();
  sharedPrismaCache ??= createPrismaLabsCache();
  return { client: tryCreateDataForSeoClient({ ledger }), cache: sharedPrismaCache, ledger, now: () => new Date() };
}

export interface LabsSite {
  id?: string;
  /** Domaine normalisé du site. */
  domain: string;
  /** null = pays sans code de lieu DataForSEO connu. */
  locationCode: number | null;
  languageCode: string;
  archivedAt?: Date | null;
}

/** Site lu en base pour les appels Labs ; 404 (HttpError) s'il n'existe pas. */
export async function loadLabsSite(siteId: string): Promise<LabsSite> {
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true, country: true, language: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  return {
    id: site.id,
    domain: normalizeDomain(site.domain),
    locationCode: locationCodeForCountry(site.country) ?? null,
    languageCode: languageCodeFor(site.language),
    archivedAt: site.archivedAt,
  };
}

// ─────────────────────────────────────────────────────────────
// Moteur commun
// ─────────────────────────────────────────────────────────────

interface Spec {
  kind: LabsCacheKind;
  target: string;
  label: string;
  /** Résultats demandés à Labs (base du coût et de la validité d'un cache plus petit). */
  limit: number;
  call(client: DataForSeoClient, p: { locationCode: number; languageCode: string }): Promise<{ payload: OverviewPayload | ListPayload<unknown>; itemCount: number }>;
}

interface Loaded {
  spec: Spec;
  entry: LabsCacheEntry | null;
  /** Moins de 30 jours. */
  fresh: boolean;
  /** Frais ET obtenu avec une limite au moins égale à celle demandée. */
  usable: boolean;
}

const DAY_MS = 86_400_000;

function nowOf(deps: LabsDeps): Date {
  return (deps.now ?? (() => new Date()))();
}

async function spendOf(deps: LabsDeps): Promise<SpendStatus> {
  const status = await getSpendStatus({ ledger: deps.ledger, capUsd: deps.capUsd ?? DEFAULT_MONTHLY_CAP_USD, now: () => nowOf(deps) });
  // « Configuré » = un client est disponible (les identifiants sont lus à la création du client).
  return { ...status, configured: deps.client !== null };
}

function entryLimit(entry: LabsCacheEntry): number | null {
  const p = entry.payload as { limit?: unknown };
  return typeof p.limit === "number" ? p.limit : null;
}

async function loadOne(deps: LabsDeps, spec: Spec, loc: number, lang: string): Promise<Loaded> {
  const raw = await deps.cache.get(spec.kind, spec.target, loc, lang);
  const entry = raw && isReadablePayload(spec.kind, raw.payload) ? raw : null;
  if (!entry) return { spec, entry: null, fresh: false, usable: false };
  const fresh = isLabsCacheFresh(entry.collectedAt, nowOf(deps));
  const limit = spec.kind === "domain_overview" ? spec.limit : entryLimit(entry);
  return { spec, entry, fresh, usable: fresh && limit !== null && limit >= spec.limit };
}

function loadAll(deps: LabsDeps, specs: Spec[], loc: number, lang: string): Promise<Loaded[]> {
  return Promise.all(specs.map((s) => loadOne(deps, s, loc, lang)));
}

const usdText = (n: number) => `${n.toFixed(n < 1 ? 3 : 2).replace(".", ",")} $`;

function costParts(specs: Spec[]): LabsCostPart[] {
  return specs.map((s) => ({ label: s.label, usd: estimateLabsCost(s.kind === "domain_overview" ? 1 : s.limit) }));
}

function capMessage(p: { spentUsd: number; capUsd: number; estimateUsd: number; fewer: boolean }): string {
  if (p.spentUsd >= p.capUsd) {
    return `Le plafond mensuel DataForSEO est atteint (${usdText(p.spentUsd)} dépensés sur ${usdText(p.capUsd)}) : attendez le mois suivant pour lancer un nouvel appel.`;
  }
  const remaining = Math.max(0, roundUsd(p.capUsd - p.spentUsd));
  const action = p.fewer ? "choisissez moins de mots-clés ou attendez le mois suivant" : "attendez le mois suivant";
  return `Le coût estimé de cet appel (${usdText(p.estimateUsd)}) dépasse ce qu'il reste du plafond mensuel DataForSEO (${usdText(remaining)}) : ${action}.`;
}

const NOT_CONFIGURED_MESSAGE =
  "Les identifiants DataForSEO ne sont pas renseignés : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier .env, puis redémarrez le dashboard.";
const UNSUPPORTED_LOCATION_MESSAGE =
  "Le pays de ce site n'a pas de code de lieu DataForSEO connu : les données Labs sont indisponibles. Choisissez un pays pris en charge dans les paramètres du site.";

interface Evaluation {
  status: LabsStatus;
  message: string | null;
  missing: Spec[];
  estimateUsd: number;
  estimateParts: LabsCostPart[];
}

/**
 * États, évalués dans cet ordre : lieu non pris en charge, client absent, plafond, puis appel nécessaire / prêt.
 * `forceCall` = un rappel complet est demandé (« Actualiser ») : le plafond est alors vérifié sur l'estimation complète.
 */
function evaluate(deps: LabsDeps, loaded: Loaded[], spend: SpendStatus, opts: { forceCall: boolean; fewer: boolean; locationOk: boolean }): Evaluation {
  const missing = loaded.filter((l) => !l.usable).map((l) => l.spec);
  const needCall = missing.length > 0 || opts.forceCall;
  // Appels manquants/périmés si besoin ; sinon coût d'un rappel complet (bouton « Actualiser »).
  const quoted = missing.length > 0 ? missing : loaded.map((l) => l.spec);
  const estimateParts = opts.locationOk ? costParts(quoted) : [];
  const estimateUsd = roundUsd(estimateParts.reduce((s, p) => s + p.usd, 0));
  const result = (status: LabsStatus, message: string | null): Evaluation => ({ status, message, missing, estimateUsd, estimateParts });

  if (!opts.locationOk) return result("unsupported_location", UNSUPPORTED_LOCATION_MESSAGE);
  if (!needCall) return result("ready", null);
  if (deps.client === null) return result("not_configured", NOT_CONFIGURED_MESSAGE);
  const cap = spend.capUsd;
  if (spend.spentUsd >= cap || roundUsd(spend.spentUsd + estimateUsd) > cap) {
    return result("cap_reached", capMessage({ spentUsd: spend.spentUsd, capUsd: cap, estimateUsd, fewer: opts.fewer }));
  }
  const hasData = loaded.some((l) => l.entry);
  const message = !hasData
    ? `Aucune donnée en cache : lancez l'analyse (coût estimé ${usdText(estimateUsd)}).`
    : loaded.every((l) => !l.entry || l.fresh)
      ? `Les données en cache ne couvrent pas cette demande : relancez l'analyse (coût estimé ${usdText(estimateUsd)}).`
      : `Les données en cache ont plus de ${LABS_CACHE_TTL_DAYS} jours : relancez l'analyse pour les actualiser (coût estimé ${usdText(estimateUsd)}).`;
  return result("needs_call", message);
}

function makeEnvelope<T>(p: {
  evaluation: Evaluation;
  data: T | null;
  loaded: Loaded[];
  spend: SpendStatus;
  chargedUsd: number | null;
  statusOverride?: { status: LabsStatus; message: string };
}): LabsEnvelope<T> {
  const entries = p.loaded.map((l) => l.entry).filter((e): e is LabsCacheEntry => e !== null);
  const oldest = entries.length > 0 ? new Date(Math.min(...entries.map((e) => e.collectedAt.getTime()))) : null;
  const complete = entries.length === p.loaded.length;
  const fresh = oldest !== null && complete && p.loaded.every((l) => l.fresh);
  return {
    status: p.statusOverride?.status ?? p.evaluation.status,
    data: p.data,
    fresh,
    collectedAt: oldest ? oldest.toISOString() : null,
    expiresAt: oldest ? new Date(oldest.getTime() + LABS_CACHE_TTL_DAYS * DAY_MS).toISOString() : null,
    estimateUsd: p.evaluation.estimateUsd,
    estimateParts: p.evaluation.estimateParts,
    chargedUsd: p.chargedUsd,
    spend: p.spend,
    message: p.statusOverride?.message ?? p.evaluation.message,
  };
}

// Appels en vol partagés (par cache, dans le processus) -----------------------

const inFlightByCache = new WeakMap<LabsCacheStore, Map<string, Promise<boolean>>>();

function inFlightOf(cache: LabsCacheStore): Map<string, Promise<boolean>> {
  let map = inFlightByCache.get(cache);
  if (!map) {
    map = new Map();
    inFlightByCache.set(cache, map);
  }
  return map;
}

/**
 * Lance (ou rejoint) l'appel Labs d'une spécification et l'écrit dans le cache dès sa réponse.
 * Renvoie true si CET appel a envoyé la requête (donc l'a facturée), false s'il a rejoint un appel en vol ou lu un cache valide.
 */
async function callShared(deps: LabsDeps, spec: Spec, p: { locationCode: number; languageCode: string; refresh: boolean }): Promise<boolean> {
  const client = deps.client;
  if (!client) return false;
  const inFlight = inFlightOf(deps.cache);
  const key = [spec.kind, spec.target, p.locationCode, p.languageCode, spec.limit].join("\u0000");
  const running = inFlight.get(key);
  if (running) {
    await running;
    return false;
  }
  const task = (async () => {
    if (!p.refresh) {
      // Un appel identique vient peut-être de se terminer entre l'évaluation et maintenant.
      const again = await loadOne(deps, spec, p.locationCode, p.languageCode);
      if (again.usable) return false;
    }
    const out = await spec.call(client, p);
    // Ne jamais remplacer un cache frais obtenu avec une limite plus grande par un plus petit.
    const current = await loadOne(deps, spec, p.locationCode, p.languageCode);
    const currentLimit = current.entry ? entryLimit(current.entry) : null;
    if (!(current.fresh && currentLimit !== null && spec.kind !== "domain_overview" && currentLimit > spec.limit)) {
      await deps.cache.put(spec.kind, spec.target, p.locationCode, p.languageCode, { payload: out.payload, itemCount: out.itemCount, collectedAt: nowOf(deps) });
    }
    return true;
  })();
  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    if (inFlight.get(key) === task) inFlight.delete(key);
  }
}

function toHttpError(err: DataForSeoApiError): HttpError {
  return new HttpError(err.code === "invalid_param" ? 400 : 502, err.message);
}

async function runLabs<T>(
  deps: LabsDeps,
  args: {
    site: LabsSite;
    specs: Spec[];
    execute: boolean;
    refresh: boolean;
    fewer: boolean;
    assemble(loaded: Loaded[]): T | null;
  },
): Promise<LabsEnvelope<T>> {
  const { site, specs } = args;
  const loc = site.locationCode;
  const lang = site.languageCode;
  const spend0 = await spendOf(deps);

  if (loc === null) {
    const evaluation = evaluate(deps, [], spend0, { forceCall: false, fewer: args.fewer, locationOk: false });
    return makeEnvelope<T>({ evaluation, data: null, loaded: [], spend: spend0, chargedUsd: null });
  }

  const loaded = await loadAll(deps, specs, loc, lang);
  const forceCall = args.execute && args.refresh;
  const evaluation = evaluate(deps, loaded, spend0, { forceCall, fewer: args.fewer, locationOk: true });
  const present = (l: Loaded[]) => (l.some((x) => x.entry) ? args.assemble(l) : null);

  const mustCall = args.execute && (evaluation.status === "needs_call");
  if (!mustCall) {
    return makeEnvelope<T>({ evaluation, data: present(loaded), loaded, spend: spend0, chargedUsd: null });
  }

  // Exécution : séquentielle, chaque réponse est sauvegardée avant l'appel suivant.
  const toRun = args.refresh ? specs : evaluation.missing;
  let initiated = false;
  let capHit: DataForSeoCapReachedError | null = null;
  let apiError: DataForSeoApiError | null = null;
  for (const spec of toRun) {
    try {
      if (await callShared(deps, spec, { locationCode: loc, languageCode: lang, refresh: args.refresh })) initiated = true;
    } catch (err) {
      if (err instanceof DataForSeoCapReachedError) capHit = err;
      else if (err instanceof DataForSeoApiError) apiError = err;
      else throw err;
      break;
    }
  }
  if (apiError) throw toHttpError(apiError);

  const loaded2 = await loadAll(deps, specs, loc, lang);
  const spend1 = await spendOf(deps);
  const evaluation2 = evaluate(deps, loaded2, spend1, { forceCall: false, fewer: args.fewer, locationOk: true });
  const chargedUsd = initiated ? roundUsd(Math.max(0, spend1.spentUsd - spend0.spentUsd)) : null;
  return makeEnvelope<T>({
    evaluation: evaluation2,
    data: present(loaded2),
    loaded: loaded2,
    spend: spend1,
    chargedUsd,
    statusOverride: capHit
      ? { status: "cap_reached", message: capMessage({ spentUsd: capHit.spentUsd, capUsd: capHit.capUsd, estimateUsd: capHit.estimatedUsd, fewer: args.fewer }) }
      : undefined,
  });
}

// ─────────────────────────────────────────────────────────────
// Vue d'un domaine
// ─────────────────────────────────────────────────────────────

const RANKED_ORDER_BY = ["ranked_serp_element.serp_item.etv,desc"];
const INTERSECTION_ORDER_BY = ["keyword_data.keyword_info.search_volume,desc"];

/**
 * Vue d'un domaine : 2 appels Labs (domain_rank_overview + ranked_keywords trié par trafic). Les appels manquants ou
 * périmés sont les seuls envoyés ; avec `refresh`, les deux sont relancés.
 */
export async function getDomainView(
  deps: LabsDeps,
  p: { site: LabsSite; domain: string; execute: boolean; refresh: boolean },
): Promise<LabsEnvelope<DomainViewData>> {
  const domain = normalizeDomain(p.domain);
  const specs: Spec[] = [
    {
      kind: "domain_overview",
      target: domain,
      label: "Vue d'ensemble du domaine",
      limit: 1,
      async call(client, c) {
        const overview = await client.labs.domainRankOverview({ target: domain, ...c });
        return { payload: { v: 1, overview }, itemCount: 1 };
      },
    },
    {
      kind: "ranked_keywords",
      target: domain,
      label: `Mots-clés classés (${DOMAIN_VIEW_KEYWORD_LIMIT} premiers, par trafic)`,
      limit: DOMAIN_VIEW_KEYWORD_LIMIT,
      async call(client, c) {
        const res = await client.labs.rankedKeywords({ target: domain, ...c, limit: DOMAIN_VIEW_KEYWORD_LIMIT, orderBy: RANKED_ORDER_BY });
        return { payload: { v: 1, limit: DOMAIN_VIEW_KEYWORD_LIMIT, total: res.total, items: res.items }, itemCount: res.items.length };
      },
    },
  ];
  return runLabs<DomainViewData>(deps, {
    site: p.site,
    specs,
    execute: p.execute,
    refresh: p.refresh,
    fewer: false,
    assemble(loaded) {
      const overview = (loaded[0]?.entry?.payload as OverviewPayload | undefined)?.overview ?? null;
      const rankedPayload = loaded[1]?.entry?.payload as ListPayload<RankedKeywordItem> | undefined;
      const ranked = rankedPayload ? { total: rankedPayload.total, items: rankedPayload.items } : null;
      return buildDomainView(overview, ranked, domain);
    },
  });
}

// ─────────────────────────────────────────────────────────────
// Écart de mots-clés
// ─────────────────────────────────────────────────────────────

/**
 * Écart de mots-clés : 1 appel `domain_intersection` en mode « union », trié par volume. Le cache est indexé sur les
 * domaines TRIÉS (l'ordre des cibles ne change pas la clé) ; les catégories sont calculées à la lecture.
 */
export async function getKeywordGap(
  deps: LabsDeps,
  p: { site: LabsSite; request: GapRequest; execute: boolean },
): Promise<LabsEnvelope<GapData>> {
  const site = p.site.domain;
  const competitors = [...new Set(p.request.concurrents.map(normalizeDomain).filter((d) => d && d !== site))];
  const limit = p.request.limite;
  if (competitors.length < 1 || competitors.length + 1 > MAX_GAP_DOMAINS) {
    throw new HttpError(400, `L'écart compare le site à 1 à ${MAX_GAP_DOMAINS - 1} concurrents.`);
  }
  if (!(GAP_LIMITS as readonly number[]).includes(limit)) {
    throw new HttpError(400, `Le nombre de mots-clés doit valoir ${GAP_LIMITS.join(", ")}.`);
  }
  const targets = [site, ...competitors];
  const cacheTarget = [...targets].sort().join("|");
  const specs: Spec[] = [
    {
      kind: "domain_intersection",
      target: cacheTarget,
      label: `Écart de mots-clés (${limit} mots-clés)`,
      limit,
      async call(client, c) {
        const res = await client.labs.domainIntersection({ targets, ...c, limit, mode: "union", orderBy: INTERSECTION_ORDER_BY });
        return { payload: { v: 1, limit, total: res.total, items: res.items }, itemCount: res.items.length };
      },
    },
  ];
  return runLabs<GapData>(deps, {
    site: p.site,
    specs,
    execute: p.execute,
    refresh: p.request.actualiser === true,
    fewer: true,
    assemble(loaded) {
      const payload = loaded[0]?.entry?.payload as ListPayload<IntersectionItem> | undefined;
      if (!payload) return null;
      return buildGapData(payload.items, { site, competitors, limit: payload.limit, total: payload.total });
    },
  });
}
