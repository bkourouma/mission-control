/**
 * Moteur de la recherche de mots-clés : cache d'abord, devis AVANT l'appel, plafond, exécution.
 * Quatre méthodes (`overview`, `card`, `serp`, `ideas`) qui renvoient toutes la même enveloppe `KeywordEnvelope`.
 *
 * Règles communes :
 *  - Cache `SeoLabsCache` de 30 jours (`isKeywordCacheFresh`). Une même recherche refaite dans les 30 jours ne coûte
 *    RIEN : `fromCache: true`, `chargedUsd: null`, `dataDate` = jour de collecte « AAAA-MM-JJ ». Les charges utiles sont
 *    versionnées `{ v: 1, ... }` ; une charge illisible ou d'une autre version est traitée comme absente.
 *  - Le cache est écrit dès qu'une réponse payante arrive : une erreur, ou le plafond atteint au deuxième appel d'une
 *    fiche, ne fait JAMAIS repayer le premier appel.
 *  - Les appels identiques en vol dans le processus sont partagés (`shareInFlight`) : un seul appel facturé ; celui qui
 *    rejoint ne paie rien.
 *  - `execute: false` : lecture du cache et devis, JAMAIS d'appel facturé (les GET). `execute: true` : exécute seulement
 *    les appels manquants ou périmés. `refresh: true` (avec `execute`) refait tout ; le coût est rappelé dans le devis.
 *  - États, évalués dans cet ordre : tout est en cache valide et pas de forçage → `ready` ; client absent →
 *    `not_configured` ; devis au-delà de ce qu'il reste du plafond → `cap_reached` ; sinon `needs_call`.
 *    Avec `execute: true`, seul `needs_call` exécute ; `cap_reached` et `not_configured` sont renvoyés tels quels (la
 *    route les traduit en 402 / 503). Un plafond atteint EN COURS d'exécution renvoie `cap_reached` : ce qui est déjà en
 *    cache reste utilisable, `data` n'est rempli que s'il est complet. Toute autre erreur remonte telle quelle.
 *  - `maxCostUsd` : si le devis courant le dépasse, rien n'est exécuté et `CodedHttpError(409, ..., "cost_changed")`.
 *  - `chargedUsd` : somme des coûts réels renvoyés par le client pour les appels faits PAR CETTE requête ; null sinon.
 *  - Dix premiers résultats : le cache garde le niveau atteint (`urls`, `traffic`, `counts`). Un niveau inférieur est
 *    COMPLÉTÉ sans refaire les appels payés ; la date de collecte de l'entrée est alors conservée (jamais rajeunie).
 *    Une entrée périmée n'est pas complétée : elle est refaite.
 *  - Idées : `broad`, `phrase` et `exact` partagent le même appel brut et le même cache ; le filtre de mode est local,
 *    appliqué à la lecture, jamais stocké. La limite fait partie de la cible du cache.
 */
import { DEFAULT_MONTHLY_CAP_USD, roundUsd } from "@/lib/dataforseo/config";
import { isGoogleHost, resolveOrganicLink } from "@/lib/dataforseo/domain";
import { DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { getSpendStatus } from "@/lib/dataforseo/spend";
import { asRecord } from "@/lib/dataforseo/util";
import type { SpendStatus } from "@/lib/seo/rank-types";
import { cacheDataDate, cacheExpiresAt, isKeywordCacheFresh, shareInFlight } from "./cache";
import {
  IDEAS_MODE_CALL,
  LABS_CACHE_KINDS,
  capReachedMessage,
  clampIdeasLimit,
  estimateIdeasCost,
  estimateKeywordOverviewCost,
  estimatePageMetricsCost,
  estimateSerpTop10Cost,
  keywordCacheTarget,
  wouldExceedCap,
  type KeywordCacheKind,
} from "./cost";
import {
  SERP_DETAIL_ORDER,
  type CardRequest,
  type IdeasEngineRequest,
  type IdeasProviderCall,
  type KeywordCard,
  type KeywordCostPart,
  type KeywordEngine,
  type KeywordEngineDeps,
  type KeywordEnvelope,
  type KeywordLabsClient,
  type KeywordPlace,
  type KeywordRunStatus,
  type OverviewRequest,
  type SerpDetail,
  type SerpRequest,
} from "./engine-types";
import { filterIdeasByMode } from "./ideas-match";
import { estimateRankedCountCost, RANKED_COUNT_MAX_PAGES } from "./ranked-cost";
import { CodedHttpError } from "./route-helpers";
import {
  normalizeKeyword,
  SERP_OVERVIEW_SIZE,
  type IdeaMode,
  type KeywordIdea,
  type KeywordIdeasResult,
  type KeywordOverview,
  type KeywordSerpOverview,
  type SerpOverviewRow,
} from "./types";

// ─────────────────────────────────────────────────────────────
// Outils communs
// ─────────────────────────────────────────────────────────────

interface Ctx {
  deps: KeywordEngineDeps;
  now: () => Date;
}

function formatUsd(value: number): string {
  return `${value.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} $`;
}

function requireClient(ctx: Ctx): KeywordLabsClient {
  if (!ctx.deps.client) throw new DataForSeoNotConfiguredError();
  return ctx.deps.client;
}

/** Entrée de cache lisible (version 1) et son état de fraîcheur. */
interface CacheRead<P> {
  payload: P;
  collectedAt: Date;
  fresh: boolean;
}

async function readCache<P>(
  ctx: Ctx,
  kind: KeywordCacheKind,
  target: string,
  place: KeywordPlace,
  parse: (raw: unknown) => P | null,
): Promise<CacheRead<P> | null> {
  const entry = await ctx.deps.cache.get(kind, target, place.locationCode, place.languageCode);
  if (!entry) return null;
  const payload = parse(entry.payload);
  if (payload === null) return null; // charge illisible ou d'une autre version = absente
  return { payload, collectedAt: entry.collectedAt, fresh: isKeywordCacheFresh(entry, ctx.now()) };
}

async function writeCache(ctx: Ctx, kind: KeywordCacheKind, target: string, place: KeywordPlace, payload: unknown, itemCount: number, collectedAt: Date): Promise<void> {
  await ctx.deps.cache.put(kind, target, place.locationCode, place.languageCode, { payload, itemCount, collectedAt });
}

function cacheKey(kind: string, target: string, place: KeywordPlace, extra?: string): string {
  return [kind, target, place.locationCode, place.languageCode, ...(extra ? [extra] : [])].join("\u0000");
}

/** Dépense déjà faite par la requête en cours. */
interface Tally {
  calls: number;
  totalUsd: number;
}

type Charge = (usd: number) => void;

// ─────────────────────────────────────────────────────────────
// Parties d'une enveloppe (une fiche en a deux)
// ─────────────────────────────────────────────────────────────

type CacheState = "ok" | "absent" | "stale" | "incomplete";

interface PartState<T> {
  /** Données disponibles dans le cache (même périmées) ; null si le cache ne suffit pas. */
  data: T | null;
  collectedAt: Date | null;
  fresh: boolean;
  cacheState: CacheState;
  /** Appels à faire (tous si `refresh`) ; vide = rien à payer. */
  missing: KeywordCostPart[];
  /** Coût d'un rappel complet. */
  full: KeywordCostPart[];
}

interface Part<T> {
  inspect(refresh: boolean): Promise<PartState<T>>;
  /** Fait les appels manquants ; chaque réponse payante est écrite dans le cache avant la suivante. */
  run(refresh: boolean, charge: Charge): Promise<void>;
}

/** Exécute `task` une fois par clé dans le processus ; `charge` n'est appelé que par celui qui l'exécute. */
function sharedCall(ctx: Ctx, key: string, task: () => Promise<void>): Promise<void> {
  return shareInFlight(ctx.deps.cache, key, task);
}

// ─────────────────────────────────────────────────────────────
// Fiche chiffrée
// ─────────────────────────────────────────────────────────────

function parseOverviewPayload(raw: unknown): KeywordOverview | null {
  const rec = asRecord(raw);
  if (!rec || rec.v !== 1) return null;
  const overview = asRecord(rec.overview);
  if (!overview || typeof overview.query !== "string") return null;
  return overview as unknown as KeywordOverview;
}

function overviewPart(ctx: Ctx, keyword: string, place: KeywordPlace): Part<KeywordOverview> {
  const kind = LABS_CACHE_KINDS.overview;
  const target = keywordCacheTarget(keyword);
  const parts: KeywordCostPart[] = [{ label: "Fiche du mot-clé", usd: estimateKeywordOverviewCost(1).usd }];
  const read = () => readCache(ctx, kind, target, place, parseOverviewPayload);
  return {
    async inspect(refresh) {
      const entry = await read();
      const ready = !refresh && entry !== null && entry.fresh;
      return {
        data: entry?.payload ?? null,
        collectedAt: entry?.collectedAt ?? null,
        fresh: entry?.fresh ?? false,
        cacheState: !entry ? "absent" : entry.fresh ? "ok" : "stale",
        missing: ready ? [] : parts,
        full: parts,
      };
    },
    async run(refresh, charge) {
      await sharedCall(ctx, cacheKey(kind, target, place), async () => {
        if (!refresh && (await read())?.fresh) return; // un appel concurrent vient de remplir le cache
        const res = await requireClient(ctx).overview({ ...place, keyword });
        charge(res.costUsd);
        await writeCache(ctx, kind, target, place, { v: 1, overview: res.data }, 1, ctx.now());
      });
    },
  };
}

// ─────────────────────────────────────────────────────────────
// Dix premiers résultats
// ─────────────────────────────────────────────────────────────

const SERP_LEVELS: readonly SerpDetail[] = ["urls", "traffic", "counts"];

interface SerpPayload {
  detail: SerpDetail;
  rows: SerpOverviewRow[];
}

function parseSerpPayload(raw: unknown): SerpPayload | null {
  const rec = asRecord(raw);
  if (!rec || rec.v !== 1) return null;
  const detail = rec.detail;
  if (typeof detail !== "string" || !(detail in SERP_DETAIL_ORDER)) return null;
  if (!Array.isArray(rec.rows)) return null;
  const sanitizedRows: SerpOverviewRow[] = [];
  for (const row of rec.rows) {
    const r = asRecord(row);
    if (!r || typeof r.position !== "number") return null;
    let d = typeof r.domain === "string" ? r.domain.trim() : null;
    // Si l'entrée en cache stocke "google.com" comme domaine, tenter de la ré-analyser
    if (d && isGoogleHost(d)) {
      const resolved = resolveOrganicLink({
        url: typeof r.url === "string" ? r.url : null,
        title: typeof r.title === "string" ? r.title : null,
      });
      d = resolved.domain || null;
      // Si après ré-analyse le domaine reste introuvable ou est encore Google,
      // ce cache est corrompu par d'anciens relevés non démasqués : on l'invalide.
      if (!d || isGoogleHost(d)) {
        return null;
      }
    }
    sanitizedRows.push({ ...(r as unknown as SerpOverviewRow), domain: d });
  }
  return { detail: detail as SerpDetail, rows: sanitizedRows };
}

function sortRows(rows: SerpOverviewRow[]): SerpOverviewRow[] {
  return [...rows].sort((a, b) => a.position - b.position);
}

/** Lignes dont le nombre exact de mots-clés reste à lire (au plus 10). */
function rowsToCount(rows: SerpOverviewRow[]): SerpOverviewRow[] {
  return rows.filter((r) => r.url !== null && r.keywordsCount === null).slice(0, RANKED_COUNT_MAX_PAGES);
}

/**
 * Appels des niveaux `from` à `to` (inclus). Pour `counts`, le pire cas : autant de requêtes que de lignes à compter
 * (les lignes encore nulles d'un cache `traffic`, sinon toutes les lignes connues, sinon dix).
 */
function serpCostParts(from: number, to: number, rows: SerpOverviewRow[] | null, baseLevel: number): KeywordCostPart[] {
  const out: KeywordCostPart[] = [];
  for (let level = from; level <= to; level++) {
    if (level === 0) out.push({ label: "Dix premiers résultats", usd: estimateSerpTop10Cost().usd });
    if (level === 1) out.push({ label: "Trafic des pages", usd: estimatePageMetricsCost(SERP_OVERVIEW_SIZE).usd });
    if (level === 2) {
      const n = rows ? (baseLevel >= 1 ? rowsToCount(rows).length : rows.filter((r) => r.url !== null).length) : SERP_OVERVIEW_SIZE;
      const usd = estimateRankedCountCost(n).usd;
      if (usd > 0) out.push({ label: "Mots-clés des pages", usd });
    }
  }
  return out;
}

function serpPart(ctx: Ctx, keyword: string, place: KeywordPlace, detail: SerpDetail): Part<KeywordSerpOverview> {
  const kind = LABS_CACHE_KINDS.serp;
  const target = keywordCacheTarget(keyword);
  const want = SERP_DETAIL_ORDER[detail];
  const read = () => readCache(ctx, kind, target, place, parseSerpPayload);
  const levelOf = (e: CacheRead<SerpPayload>) => SERP_DETAIL_ORDER[e.payload.detail];

  return {
    async inspect(refresh) {
      const entry = await read();
      const full = serpCostParts(0, want, entry?.payload.rows ?? null, -1);
      let missing = full;
      if (!refresh && entry?.fresh) missing = levelOf(entry) >= want ? [] : serpCostParts(levelOf(entry) + 1, want, entry.payload.rows, levelOf(entry));
      const enough = entry !== null && levelOf(entry) >= want;
      return {
        data: entry && enough ? { query: keyword, ...place, rows: sortRows(entry.payload.rows), collectedAt: entry.collectedAt.toISOString() } : null,
        collectedAt: entry && enough ? entry.collectedAt : null,
        fresh: entry !== null && entry.fresh && enough,
        cacheState: !entry ? "absent" : !entry.fresh ? "stale" : enough ? "ok" : "incomplete",
        missing,
        full,
      };
    },

    async run(refresh, charge) {
      const base = refresh ? null : await read();
      const usable = base !== null && base.fresh ? base : null;
      const first = usable ? levelOf(usable) : -1;
      let rows = usable ? usable.payload.rows : [];
      let collectedAt = usable ? usable.collectedAt : null;

      for (let stage = first + 1; stage <= want; stage++) {
        const startRows = rows;
        const startAt = collectedAt;
        const out: { value: { rows: SerpOverviewRow[]; collectedAt: Date } | null } = { value: null };
        await sharedCall(ctx, cacheKey(kind, target, place, SERP_LEVELS[stage]), async () => {
          if (!refresh) {
            const current = await read();
            if (current?.fresh && levelOf(current) >= stage) {
              out.value = { rows: current.payload.rows, collectedAt: current.collectedAt };
              return; // déjà fait par un appel concurrent
            }
          }
          out.value = await runSerpStage(ctx, keyword, place, stage, startRows, startAt ?? ctx.now(), charge);
        });
        // Un appel qui en rejoint un autre relit le résultat dans le cache.
        const result = out.value ?? (await read().then((c) => (c ? { rows: c.payload.rows, collectedAt: c.collectedAt } : null)));
        if (result) {
          rows = result.rows;
          collectedAt = result.collectedAt;
        }
      }
    },
  };

  async function runSerpStage(
    c: Ctx,
    kw: string,
    pl: KeywordPlace,
    stage: number,
    rows: SerpOverviewRow[],
    collectedAt: Date,
    charge: Charge,
  ): Promise<{ rows: SerpOverviewRow[]; collectedAt: Date }> {
    const client = requireClient(c);
    const save = (next: SerpOverviewRow[], level: number) =>
      writeCache(c, kind, target, pl, { v: 1, detail: SERP_LEVELS[level], rows: next }, next.length, collectedAt);

    if (stage === 0) {
      const res = await client.serpTop10({ ...pl, keyword: kw });
      charge(res.costUsd);
      const next = sortRows(res.data);
      await save(next, 0);
      return { rows: next, collectedAt };
    }

    if (stage === 1) {
      const urls = [...new Set(rows.map((r) => r.url).filter((u): u is string => u !== null))];
      let next = rows;
      if (urls.length > 0) {
        const res = await client.pageMetrics({ ...pl, urls });
        charge(res.costUsd);
        const byUrl = new Map(res.data.map((m) => [m.url, m]));
        next = rows.map((r) => {
          const m = r.url ? byUrl.get(r.url) : undefined;
          return m ? { ...r, estimatedTraffic: m.estimatedTraffic ?? r.estimatedTraffic, keywordsCount: m.keywordsCount ?? r.keywordsCount } : r;
        });
      }
      await save(next, 1);
      return { rows: next, collectedAt };
    }

    // Niveau `counts` : une requête par page encore sans nombre de mots-clés ; le cache est écrit après chacune.
    let next = rows;
    for (const row of rowsToCount(rows)) {
      const res = await client.rankedKeywordCount({ ...pl, url: row.url as string });
      charge(res.costUsd);
      next = next.map((r) => (r.position === row.position && r.url === row.url ? { ...r, keywordsCount: res.data } : r));
      await save(next, 1); // niveau « traffic » tant que toutes les pages ne sont pas comptées
    }
    await save(next, 2);
    return { rows: next, collectedAt };
  }
}

// ─────────────────────────────────────────────────────────────
// Idées
// ─────────────────────────────────────────────────────────────

interface RawIdeas {
  limit: number;
  total: number;
  ideas: KeywordIdea[];
}

function parseIdeasPayload(raw: unknown): RawIdeas | null {
  const rec = asRecord(raw);
  if (!rec || rec.v !== 1) return null;
  if (typeof rec.limit !== "number" || typeof rec.total !== "number" || !Array.isArray(rec.ideas)) return null;
  for (const idea of rec.ideas) {
    const r = asRecord(idea);
    if (!r || typeof r.keyword !== "string") return null;
  }
  return { limit: rec.limit, total: rec.total, ideas: rec.ideas as KeywordIdea[] };
}

/** `broad`, `phrase` et `exact` partagent l'appel brut `keyword_ideas`, donc le même cache. */
function ideasCacheKind(mode: IdeaMode): KeywordCacheKind {
  const call = IDEAS_MODE_CALL[mode];
  if (call === "keyword_ideas") return LABS_CACHE_KINDS.ideasBroad;
  if (call === "related_keywords") return LABS_CACHE_KINDS.ideasRelated;
  return mode === "questions" ? LABS_CACHE_KINDS.ideasQuestions : LABS_CACHE_KINDS.ideasSuggestions;
}

function ideasProviderCall(mode: IdeaMode): IdeasProviderCall {
  const call = IDEAS_MODE_CALL[mode];
  if (call === "keyword_ideas" || call === "related_keywords") return call;
  return "keyword_suggestions";
}

function ideasPart(ctx: Ctx, seed: string, place: KeywordPlace, mode: IdeaMode, limit: number): Part<RawIdeas> {
  const kind = ideasCacheKind(mode);
  const target = keywordCacheTarget(seed, { limit });
  const parts: KeywordCostPart[] = [{ label: "Recherche d'idées", usd: estimateIdeasCost(mode, limit).usd }];
  const read = () => readCache(ctx, kind, target, place, parseIdeasPayload);
  return {
    async inspect(refresh) {
      const entry = await read();
      return {
        data: entry?.payload ?? null,
        collectedAt: entry?.collectedAt ?? null,
        fresh: entry?.fresh ?? false,
        cacheState: !entry ? "absent" : entry.fresh ? "ok" : "stale",
        missing: !refresh && entry?.fresh ? [] : parts,
        full: parts,
      };
    },
    async run(refresh, charge) {
      await sharedCall(ctx, cacheKey(kind, target, place), async () => {
        if (!refresh && (await read())?.fresh) return;
        const res = await requireClient(ctx).ideas({
          ...place,
          seed,
          call: ideasProviderCall(mode),
          ...(mode === "questions" ? { questionsOnly: true } : {}),
          limit,
        });
        charge(res.costUsd);
        const payload = { v: 1, limit, total: res.data.total, ideas: res.data.ideas };
        await writeCache(ctx, kind, target, place, payload, res.data.ideas.length, ctx.now());
      });
    },
  };
}

// ─────────────────────────────────────────────────────────────
// Mécanique commune : états, devis, plafond, exécution
// ─────────────────────────────────────────────────────────────

type States<P extends readonly Part<unknown>[]> = { [K in keyof P]: P[K] extends Part<infer U> ? PartState<U> : never };

interface BuildInfo {
  /** Aucun appel facturé par cette requête. */
  fromCache: boolean;
  chargedUsd: number | null;
  collectedAt: Date;
}

async function spendOf(ctx: Ctx): Promise<SpendStatus> {
  const status = await getSpendStatus({ ledger: ctx.deps.ledger, capUsd: ctx.deps.capUsd ?? DEFAULT_MONTHLY_CAP_USD, now: ctx.now });
  return { ...status, configured: ctx.deps.client !== null };
}

function incompleteMessage(states: readonly PartState<unknown>[], estimateUsd: number): string {
  const cost = formatUsd(estimateUsd);
  if (states.some((s) => s.cacheState === "stale")) {
    return `Les données en cache ont plus de 30 jours : relancez la recherche pour les actualiser (coût estimé ${cost}).`;
  }
  if (states.some((s) => s.cacheState === "incomplete")) {
    return `Les données en cache sont incomplètes : lancez la recherche pour les compléter (coût estimé ${cost}).`;
  }
  return `Aucune donnée en cache : lancez la recherche (coût estimé ${cost}).`;
}

async function runEngine<const P extends readonly Part<unknown>[], T>(
  ctx: Ctx,
  parts: P,
  opts: { execute: boolean; refresh: boolean; maxCostUsd?: number },
  build: (states: States<P>, info: BuildInfo) => T | null,
): Promise<KeywordEnvelope<T>> {
  const refresh = opts.execute && opts.refresh;
  const inspectAll = async (r: boolean): Promise<States<P>> => (await Promise.all(parts.map((p) => p.inspect(r)))) as unknown as States<P>;

  async function envelopeOf(states: States<P>, refreshing: boolean, tally: Tally, capMessage: string | null): Promise<KeywordEnvelope<T>> {
    const list = states as unknown as readonly PartState<unknown>[];
    const spend = await spendOf(ctx);
    const missing = list.flatMap((s) => s.missing);
    const estimateUsd = roundUsd(missing.reduce((sum, p) => sum + p.usd, 0));
    const ready = !refreshing && missing.length === 0;

    let status: KeywordRunStatus;
    let message: string | null = null;
    if (capMessage !== null) {
      status = "cap_reached";
      message = capMessage;
    } else if (ready) {
      status = "ready";
    } else if (ctx.deps.client === null) {
      status = "not_configured";
      message = "Les identifiants DataForSEO ne sont pas renseignés : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier .env, puis redémarrez le dashboard.";
    } else if (wouldExceedCap({ spentUsd: spend.spentUsd, estimateUsd, capUsd: spend.capUsd })) {
      status = "cap_reached";
      message = capReachedMessage({ spentUsd: spend.spentUsd, estimateUsd, capUsd: spend.capUsd });
    } else {
      status = "needs_call";
      message = incompleteMessage(list, estimateUsd);
    }

    const complete = list.every((s) => s.data !== null && s.collectedAt !== null);
    const oldest = complete ? new Date(Math.min(...list.map((s) => (s.collectedAt as Date).getTime()))) : null;
    const chargedUsd = tally.calls > 0 ? roundUsd(tally.totalUsd) : null;
    const data = oldest ? build(states, { fromCache: tally.calls === 0, chargedUsd, collectedAt: oldest }) : null;
    const parts2 = ready ? list.flatMap((s) => s.full) : missing;

    return {
      status,
      data,
      fromCache: tally.calls === 0,
      fresh: data !== null && list.every((s) => s.fresh),
      collectedAt: data && oldest ? oldest.toISOString() : null,
      dataDate: data && oldest ? cacheDataDate(oldest) : null,
      expiresAt: data && oldest ? cacheExpiresAt(oldest).toISOString() : null,
      estimateUsd: ready ? roundUsd(parts2.reduce((sum, p) => sum + p.usd, 0)) : estimateUsd,
      estimateParts: parts2,
      chargedUsd,
      spend,
      message,
    };
  }

  const noCharge: Tally = { calls: 0, totalUsd: 0 };
  let states = await inspectAll(refresh);
  const first = await envelopeOf(states, refresh, noCharge, null);
  if (!opts.execute || first.status !== "needs_call") return first;

  if (opts.maxCostUsd !== undefined && roundUsd(first.estimateUsd) > roundUsd(opts.maxCostUsd)) {
    throw new CodedHttpError(
      409,
      `Le coût de cette recherche a changé (${formatUsd(first.estimateUsd)} au lieu de ${formatUsd(opts.maxCostUsd)} annoncés) : relancez-la pour voir le nouveau devis.`,
      "cost_changed",
    );
  }

  const tally: Tally = { calls: 0, totalUsd: 0 };
  const charge: Charge = (usd) => {
    tally.calls += 1;
    tally.totalUsd += usd;
  };
  const initial = states as unknown as readonly PartState<unknown>[];
  try {
    for (let i = 0; i < parts.length; i++) {
      if (initial[i].missing.length > 0) await parts[i].run(refresh, charge);
    }
  } catch (err) {
    if (err instanceof DataForSeoCapReachedError) {
      states = await inspectAll(false);
      return envelopeOf(states, false, tally, err.message);
    }
    throw err;
  }
  states = await inspectAll(false);
  return envelopeOf(states, false, tally, null);
}

// ─────────────────────────────────────────────────────────────
// Moteur
// ─────────────────────────────────────────────────────────────

export function createKeywordEngine(deps: KeywordEngineDeps): KeywordEngine {
  const ctx: Ctx = { deps, now: deps.now ?? (() => new Date()) };
  const placeOf = (p: { locationCode: number; languageCode: string }): KeywordPlace => ({ locationCode: p.locationCode, languageCode: p.languageCode });

  return {
    overview(request: OverviewRequest) {
      const keyword = normalizeKeyword(request.query);
      const part = overviewPart(ctx, keyword, placeOf(request));
      return runEngine(ctx, [part] as const, request, ([s]) => s.data);
    },

    serp(request: SerpRequest) {
      const keyword = normalizeKeyword(request.query);
      const part = serpPart(ctx, keyword, placeOf(request), request.detail ?? "traffic");
      return runEngine(ctx, [part] as const, request, ([s]) => s.data);
    },

    card(request: CardRequest) {
      const keyword = normalizeKeyword(request.query);
      const place = placeOf(request);
      const parts = [overviewPart(ctx, keyword, place), serpPart(ctx, keyword, place, "traffic")] as const;
      return runEngine<typeof parts, KeywordCard>(ctx, parts, request, ([ov, serp]) => {
        if (!ov.data || !serp.data) return null;
        const rows = serp.data.rows;
        const top = rows.find((r) => r.position === 1) ?? rows[0];
        return { overview: { ...ov.data, trafficPotential: top?.estimatedTraffic ?? null }, serp: serp.data };
      });
    },

    ideas(request: IdeasEngineRequest) {
      const seed = normalizeKeyword(request.query);
      const place = placeOf(request);
      const limit = clampIdeasLimit(request.limit);
      const part = ideasPart(ctx, seed, place, request.mode, limit);
      return runEngine<readonly [typeof part], KeywordIdeasResult>(ctx, [part] as const, request, ([s], info) => {
        if (!s.data) return null;
        return {
          mode: request.mode,
          seed,
          ...place,
          ideas: filterIdeasByMode(request.mode, seed, s.data.ideas),
          total: s.data.total,
          estimatedCostUsd: estimateIdeasCost(request.mode, limit).usd,
          actualCostUsd: info.chargedUsd ?? 0,
          fromCache: info.fromCache,
          collectedAt: info.collectedAt.toISOString(),
        };
      });
    },
  };
}
