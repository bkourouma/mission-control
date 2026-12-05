/**
 * Stratégie de contenu (F13) : devis, exécution en tâche de fond, état lisible et reprise. Données dans `SeoContentStrategy`.
 *
 * Règles :
 *  - chaque fonction prend `siteId` et filtre dessus : la stratégie d'un autre site est introuvable (404) ;
 *  - le moteur (`KeywordEngine`) est injecté ; ce module n'appelle jamais DataForSEO directement. Le devis et l'état
 *    n'utilisent que `execute: false` (lecture du cache, rien n'est facturé) ;
 *  - l'exécution tourne dans le processus du serveur web, sans bloquer la réponse : promesse non attendue, erreurs
 *    capturées, registre en mémoire des exécutions actives. Aucune reprise automatique : seul `resumeStrategy` relance ;
 *  - reprise SANS double paiement : le moteur relit pendant 30 jours tout ce qui a déjà été payé ; rejouer la même
 *    exécution ne facture donc que ce qui manque. La progression est déduite de ce cache (aucune colonne en plus) ;
 *  - plafond et dépense du mois : lus sur le champ `spend` des réponses du moteur, ou fournis par `deps.getCapStatus`
 *    (utile aux tests et aux appelants qui connaissent déjà l'état) ;
 *  - un message d'erreur enregistré ne contient jamais de secret ; une erreur imprévue reçoit un message générique ;
 *  - le plan (format 2, `buildStrategyPlan`) écarte les mots-clés hors sujet d'après les mots-clés de départ et la fiche du
 *    site (lecture seule de la base), puis regroupe les autres par mots communs et recoupement des résultats. Calcul local
 *    et déterministe : aucun appel payant ni modèle d'IA de plus. Les résultats enregistrés au format 1 restent lisibles.
 *
 * Codes d'erreur (`CodedHttpError`, voir route-helpers.ts) :
 *  - 404 stratégie ou site introuvable ; ZodError (400 via apiHandler) si la demande est invalide (0 ou plus de 5 graines, doublon) ;
 *  - 402 `cap_reached` : le devis dépasse ce qu'il reste du plafond mensuel (rien n'est lancé) ;
 *  - 503 `not_configured` : identifiants DataForSEO absents alors qu'un appel payant serait nécessaire ;
 *  - 409 `strategy_running` : une stratégie du site est déjà en cours dans ce processus ;
 *  - 409 `cost_changed` : le devis actuel dépasse `maxCostUsd` ;
 *  - 409 `strategy_done` : reprise d'une stratégie déjà terminée ;
 *  - 409 `site_archived` : site archivé (voir `loadKeywordSite`).
 */
import type { Prisma } from "@/generated/prisma/client";
import { DataForSeoApiError, DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { roundUsd } from "@/lib/dataforseo/config";
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import type { SpendStatus } from "@/lib/seo/rank-types";
import { capReachedMessage, wouldExceedCap } from "./cost";
import type { KeywordEngine, KeywordEnvelope } from "./engine-types";
import { CodedHttpError, loadKeywordSite } from "./route-helpers";
import type { StrategyGroupInput } from "./strategy-group";
import { buildStrategyPlan } from "./strategy-plan";
import { STRATEGY_IDEAS_LIMIT, STRATEGY_IDEAS_PER_SEED, estimateStrategyRunCost, strategyPlanKeywords, type PlanIdea } from "./strategy-cost";
import {
  contentStrategyRequestSchema,
  isContentStrategyStatus,
  type ContentStrategyDto,
  type ContentStrategyRequest,
  type ContentStrategyResult,
  type KeywordIdea,
  type StrategyDiscardedKeyword,
} from "./types";

// ─────────────────────────────────────────────────────────────
// Types publics
// ─────────────────────────────────────────────────────────────

export interface StrategyDeps {
  engine: KeywordEngine;
  /** Horloge (défaut : l'heure réelle). */
  now?: () => Date;
  /** État du plafond mensuel ; absent : lu sur le champ `spend` des réponses du moteur. */
  getCapStatus?: () => Promise<SpendStatus>;
  /** Texte de la fiche du site qui sert à juger la pertinence (défaut : `loadStrategySiteContext`). */
  siteContext?: (siteId: string) => Promise<string>;
}

/** Produits du site lus au plus pour la fiche. */
const SITE_CONTEXT_PRODUCTS = 20;

/**
 * Fiche du site pour la pertinence des mots-clés : nom du site, activité et public (profil de rédaction), nom et accroche
 * des produits non archivés. Lecture seule ; chaîne vide si rien n'est renseigné.
 */
export async function loadStrategySiteContext(siteId: string): Promise<string> {
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: {
      name: true,
      writingProfile: { select: { activity: true, audience: true } },
      products: { where: { archivedAt: null }, select: { name: true, tagline: true }, orderBy: { createdAt: "asc" }, take: SITE_CONTEXT_PRODUCTS },
    },
  });
  if (!site) return "";
  const parts = [site.name, site.writingProfile?.activity ?? "", site.writingProfile?.audience ?? "", ...site.products.flatMap((p) => [p.name, p.tagline ?? ""])];
  return parts.map((p) => p.trim()).filter(Boolean).join("\n");
}

export interface StrategyStartOptions {
  /** Garde-fou : refus 409 `cost_changed` si le devis actuel dépasse ce montant. */
  maxCostUsd?: number;
}

/**
 * Devis AVANT lancement, sans rien facturer.
 *  - `estimateUsd` : ce qu'il reste à payer compte tenu du cache (idées et relevés déjà en cache : 0) ; une graine dont les
 *    idées ne sont pas en cache est comptée au cas le pire ;
 *  - `worstCaseUsd` : tout hors cache (`estimateStrategyRunCost`) ;
 *  - `plannedKeywords` : mots-clés dont les 10 premiers résultats seront lus (estimé au pire pour les graines sans idées en cache) ;
 *  - `status` : `ready` (rien à payer), `needs_call`, `not_configured` (appel payant nécessaire mais identifiants absents),
 *    `cap_reached` (le devis dépasse ce qui reste du plafond mensuel).
 */
export interface StrategyQuote {
  estimateUsd: number;
  worstCaseUsd: number;
  parts: { label: string; usd: number }[];
  plannedKeywords: number;
  status: "ready" | "needs_call" | "not_configured" | "cap_reached";
  message: string;
  spend: SpendStatus;
}

export type StrategyPhase = "ideas" | "serp" | "overview" | "grouping" | "done" | "failed";

/** Avancement de l'étape en cours (`stepsDone` sur `stepsTotal` pour cette étape, pas pour l'ensemble). */
export interface StrategyProgress {
  phase: StrategyPhase;
  /** Phrase française, par exemple « Relevé des dix premiers résultats : 8 sur 16 ». */
  label: string;
  stepsDone: number;
  stepsTotal: number;
}

export interface StrategyState {
  strategy: ContentStrategyDto;
  /** Déduite du cache du moteur ; null si elle n'a pu être calculée. */
  progress: StrategyProgress | null;
  /** Vrai si la stratégie a échoué, ou si elle est « orpheline » (en cours en base mais sans exécution dans ce processus). */
  resumable: boolean;
}

// ─────────────────────────────────────────────────────────────
// Messages
// ─────────────────────────────────────────────────────────────

export const STRATEGY_CAP_MESSAGE =
  "Le plafond mensuel DataForSEO est atteint : la stratégie est interrompue. Les relevés déjà payés sont conservés ; vous pourrez la reprendre sans les payer de nouveau, après avoir relevé le plafond ou le mois suivant.";
export const STRATEGY_NOT_CONFIGURED_MESSAGE =
  "Les identifiants DataForSEO ne sont pas renseignés : la stratégie est interrompue. Ajoutez-les dans la configuration du dashboard, puis reprenez-la.";
export const STRATEGY_GENERIC_ERROR_MESSAGE =
  "La stratégie a été interrompue par une erreur inattendue. Vous pouvez la reprendre : ce qui est déjà payé ne sera pas facturé de nouveau.";

// ─────────────────────────────────────────────────────────────
// Registre des exécutions de ce processus
// ─────────────────────────────────────────────────────────────

const active = new Map<string, { siteId: string; promise: Promise<void> }>();
/** Sites dont un lancement est en cours de validation (évite deux lancements simultanés). */
const starting = new Set<string>();

export function isStrategyActive(strategyId: string): boolean {
  return active.has(strategyId);
}

function siteHasActive(siteId: string): boolean {
  for (const entry of active.values()) if (entry.siteId === siteId) return true;
  return starting.has(siteId);
}

/** Attend la fin de l'exécution de ce processus (immédiat s'il n'y en a pas). Sert aux tests et à l'arrêt propre. */
export async function waitForStrategy(strategyId: string): Promise<void> {
  await active.get(strategyId)?.promise;
}

function launch(deps: StrategyDeps, siteId: string, strategyId: string): void {
  const promise = runStrategy(deps, siteId, strategyId)
    .catch(() => undefined)
    .finally(() => {
      active.delete(strategyId);
    });
  active.set(strategyId, { siteId, promise });
}

// ─────────────────────────────────────────────────────────────
// Lignes -> DTO
// ─────────────────────────────────────────────────────────────

type StrategyRow = Prisma.SeoContentStrategyGetPayload<object>;

function parseSeeds(raw: string): string[] {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDiscarded(raw: unknown): StrategyDiscardedKeyword[] {
  if (!Array.isArray(raw)) return [];
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return raw
    .filter((d): d is Record<string, unknown> => isRecord(d) && typeof d.keyword === "string")
    .map((d) => ({ keyword: d.keyword as string, volume: num(d.volume), difficulty: num(d.difficulty), reason: typeof d.reason === "string" && d.reason ? d.reason : "Hors sujet." }));
}

/**
 * Relit un résultat enregistré sans jamais planter : JSON illisible ou forme inattendue → null. Les deux formats sont
 * lus : format 1 (sans `version`, ni `discarded`, ni `supports`) et format 2.
 */
export function parseStrategyResult(raw: string | null): ContentStrategyResult | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !Array.isArray(value.topics) || !Array.isArray(value.unassigned) || typeof value.generatedAt !== "string") return null;
    const result: ContentStrategyResult = {
      seeds: Array.isArray(value.seeds) ? value.seeds.filter((s): s is string => typeof s === "string") : [],
      topics: value.topics as ContentStrategyResult["topics"],
      unassigned: value.unassigned as ContentStrategyResult["unassigned"],
      similarity: typeof value.similarity === "number" ? value.similarity : 0,
      generatedAt: value.generatedAt,
    };
    if (typeof value.version === "number" && Number.isFinite(value.version)) result.version = value.version;
    if (Array.isArray(value.discarded)) result.discarded = parseDiscarded(value.discarded);
    if (typeof value.pillarMinKeywords === "number" && Number.isFinite(value.pillarMinKeywords)) result.pillarMinKeywords = value.pillarMinKeywords;
    return result;
  } catch {
    return null;
  }
}

export function mapStrategyRow(row: StrategyRow): ContentStrategyDto {
  return {
    id: row.id,
    siteId: row.siteId,
    seeds: parseSeeds(row.seeds),
    locationCode: row.locationCode,
    languageCode: row.languageCode,
    status: isContentStrategyStatus(row.status) ? row.status : "FAILED",
    result: parseStrategyResult(row.result),
    costUsd: row.costUsd,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

async function loadRow(siteId: string, strategyId: string): Promise<StrategyRow> {
  const row = await prisma.seoContentStrategy.findFirst({ where: { id: strategyId, siteId } });
  if (!row) throw notFound("Stratégie");
  return row;
}

/** Stratégies du site, récentes d'abord (20 par défaut, 50 au plus). */
export async function listStrategies(siteId: string, options: { limit?: number } = {}): Promise<ContentStrategyDto[]> {
  const raw = options.limit;
  const limit = typeof raw === "number" && Number.isFinite(raw) ? Math.min(50, Math.max(1, Math.floor(raw))) : 20;
  const rows = await prisma.seoContentStrategy.findMany({ where: { siteId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit });
  return rows.map(mapStrategyRow);
}

// ─────────────────────────────────────────────────────────────
// Lecture du cache par le moteur (jamais d'appel payant)
// ─────────────────────────────────────────────────────────────

interface Place {
  locationCode: number;
  languageCode: string;
}

function readOnly(query: string, place: Place) {
  return { query, locationCode: place.locationCode, languageCode: place.languageCode, execute: false, refresh: false };
}

/** Données d'une enveloppe lue en `execute: false` : seulement si elles sont disponibles sans appel. */
function cachedData<T>(envelope: KeywordEnvelope<T>): T | null {
  return envelope.status === "ready" && envelope.data ? envelope.data : null;
}

function ideaRequest(seed: string, place: Place, execute: boolean) {
  return { ...readOnly(seed, place), execute, mode: "broad" as const, limit: STRATEGY_IDEAS_LIMIT };
}

function planIdeas(ideas: readonly KeywordIdea[]): PlanIdea[] {
  return ideas.map((i) => ({ keyword: i.keyword, volume: i.volume }));
}

interface Probe {
  /** Idées en cache par graine (absent = pas en cache). */
  ideas: Map<string, readonly KeywordIdea[]>;
  planned: string[];
  serpCached: Set<string>;
  /** Graines dont le volume manque dans les idées. */
  overviewNeeded: string[];
  overviewCached: Set<string>;
  spend: SpendStatus | null;
}

/** Ce que le cache du moteur contient déjà pour le plan de ces graines. */
async function probeCache(engine: KeywordEngine, seeds: readonly string[], place: Place): Promise<Probe> {
  let spend: SpendStatus | null = null;
  const ideas = new Map<string, readonly KeywordIdea[]>();
  for (const seed of seeds) {
    const env = await engine.ideas(ideaRequest(seed, place, false));
    spend = env.spend;
    const data = cachedData(env);
    if (data) ideas.set(seed, data.ideas);
  }
  const knownSeeds = seeds.filter((s) => ideas.has(s));
  const byseed: Record<string, readonly PlanIdea[]> = {};
  for (const seed of knownSeeds) byseed[seed] = planIdeas(ideas.get(seed) ?? []);
  const planned = strategyPlanKeywords(knownSeeds, byseed);

  const serpCached = new Set<string>();
  for (const keyword of planned) {
    const env = await engine.serp({ ...readOnly(keyword, place), detail: "urls" });
    spend = env.spend;
    if (cachedData(env)) serpCached.add(keyword);
  }

  const overviewNeeded = knownSeeds.filter((seed) => volumeOf(seed, ideas) === null);
  const overviewCached = new Set<string>();
  for (const seed of overviewNeeded) {
    const env = await engine.overview(readOnly(seed, place));
    spend = env.spend;
    if (cachedData(env)) overviewCached.add(seed);
  }
  return { ideas, planned, serpCached, overviewNeeded, overviewCached, spend };
}

/** Volume d'un mot-clé d'après les idées en cache (null si inconnu). */
function volumeOf(keyword: string, ideas: ReadonlyMap<string, readonly KeywordIdea[]>): number | null {
  for (const list of ideas.values()) {
    const hit = list.find((i) => i.keyword === keyword);
    if (hit && hit.volume !== null) return hit.volume;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────
// Devis
// ─────────────────────────────────────────────────────────────

function formatUsd(value: number): string {
  return `${value.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} $`;
}

const FALLBACK_SPEND = (): SpendStatus => ({ month: "", spentUsd: 0, capUsd: 0, remainingUsd: 0, paused: false, configured: false });

/** Devis d'une stratégie : ne facture jamais (appels du moteur en `execute: false`). */
export async function quoteStrategy(engine: KeywordEngine, request: ContentStrategyRequest, options: { getCapStatus?: () => Promise<SpendStatus> } = {}): Promise<StrategyQuote> {
  const place: Place = { locationCode: request.locationCode, languageCode: request.languageCode };
  const seeds = request.seeds;
  const probe = await probeCache(engine, seeds, place);

  const perSeed = estimateStrategyRunCost(1);
  const worst = estimateStrategyRunCost(seeds.length);
  const uncachedSeeds = seeds.length - probe.ideas.size;
  const serpToPay = probe.planned.filter((k) => !probe.serpCached.has(k)).length;
  const overviewToPay = probe.overviewNeeded.filter((s) => !probe.overviewCached.has(s)).length;
  const serpUnit = perSeed.parts[1]?.usd ? roundUsd(perSeed.parts[1].usd / (STRATEGY_IDEAS_PER_SEED + 1)) : 0;
  const overviewUnit = perSeed.parts[2]?.usd ?? 0;

  const parts: { label: string; usd: number }[] = [];
  if (uncachedSeeds > 0) {
    parts.push({ label: `Mots-clés de départ sans idées en cache, cas le pire (${uncachedSeeds})`, usd: roundUsd(uncachedSeeds * perSeed.usd) });
  }
  if (serpToPay > 0) parts.push({ label: `Dix premiers résultats à relever (${serpToPay})`, usd: roundUsd(serpToPay * serpUnit) });
  if (overviewToPay > 0) parts.push({ label: `Fiches chiffrées des mots-clés de départ (${overviewToPay})`, usd: roundUsd(overviewToPay * overviewUnit) });
  const estimateUsd = roundUsd(parts.reduce((sum, p) => sum + p.usd, 0));
  const plannedKeywords = probe.planned.length + uncachedSeeds * (STRATEGY_IDEAS_PER_SEED + 1);

  const spend = (await options.getCapStatus?.()) ?? probe.spend ?? FALLBACK_SPEND();
  const base = { estimateUsd, worstCaseUsd: worst.usd, parts, plannedKeywords, spend };

  if (estimateUsd <= 0) {
    return { ...base, status: "ready", message: "Tout est déjà en cache : cette stratégie ne coûtera rien." };
  }
  if (!spend.configured) {
    return {
      ...base,
      status: "not_configured",
      message: "Les identifiants DataForSEO ne sont pas renseignés : cette stratégie nécessite des appels payants et ne peut pas être lancée.",
    };
  }
  if (wouldExceedCap({ spentUsd: spend.spentUsd, estimateUsd, capUsd: spend.capUsd })) {
    return { ...base, status: "cap_reached", message: capReachedMessage({ spentUsd: spend.spentUsd, estimateUsd, capUsd: spend.capUsd }) };
  }
  return {
    ...base,
    status: "needs_call",
    message: `Cette stratégie coûtera environ ${formatUsd(estimateUsd)} (au plus ${formatUsd(worst.usd)} si rien n'est en cache). Ce qui est déjà en cache ne sera pas payé de nouveau.`,
  };
}

/** Refus du lancement ou de la reprise si le devis ne le permet pas. */
async function assertQuoteAllowed(deps: StrategyDeps, request: ContentStrategyRequest, options: StrategyStartOptions): Promise<void> {
  const quote = await quoteStrategy(deps.engine, request, { getCapStatus: deps.getCapStatus });
  if (quote.status === "not_configured") throw new CodedHttpError(503, quote.message, "not_configured");
  if (quote.status === "cap_reached") throw new CodedHttpError(402, quote.message, "cap_reached");
  if (options.maxCostUsd !== undefined && quote.estimateUsd > options.maxCostUsd) {
    throw new CodedHttpError(409, `Le coût de la stratégie a changé : environ ${formatUsd(quote.estimateUsd)} au lieu de ${formatUsd(options.maxCostUsd)} annoncés. Vérifiez le nouveau devis avant de relancer.`, "cost_changed");
  }
}

// ─────────────────────────────────────────────────────────────
// Lancement et reprise
// ─────────────────────────────────────────────────────────────

const runningMessage = "Une stratégie de contenu est déjà en cours pour ce site : attendez sa fin avant d'en lancer une autre.";

/**
 * Valide la demande (1 à 5 graines normalisées, sans doublon), vérifie le devis, crée la ligne (RUNNING), lance
 * l'exécution en tâche de fond et rend tout de suite la stratégie.
 */
export async function startStrategy(deps: StrategyDeps, siteId: string, request: unknown, options: StrategyStartOptions = {}): Promise<ContentStrategyDto> {
  const parsed = contentStrategyRequestSchema.parse(request);
  if (siteHasActive(siteId)) throw new CodedHttpError(409, runningMessage, "strategy_running");
  starting.add(siteId);
  try {
    await loadKeywordSite(siteId, { paid: true });
    await assertQuoteAllowed(deps, parsed, options);
    const row = await prisma.seoContentStrategy.create({
      data: { siteId, seeds: JSON.stringify(parsed.seeds), locationCode: parsed.locationCode, languageCode: parsed.languageCode, status: "RUNNING" },
    });
    launch(deps, siteId, row.id);
    return mapStrategyRow(row);
  } finally {
    starting.delete(siteId);
  }
}

/**
 * Relance une stratégie échouée, ou « orpheline » (RUNNING ou PENDING sans exécution dans ce processus, par exemple après un
 * redémarrage). Tout ce qui a déjà été payé est relu dans le cache : seul le reste est facturé. Refuse une stratégie terminée.
 */
export async function resumeStrategy(deps: StrategyDeps, siteId: string, strategyId: string, options: StrategyStartOptions = {}): Promise<ContentStrategyDto> {
  const row = await loadRow(siteId, strategyId);
  if (row.status === "DONE") throw new CodedHttpError(409, "Cette stratégie est déjà terminée : lancez-en une nouvelle si vous voulez la refaire.", "strategy_done");
  if (siteHasActive(siteId)) throw new CodedHttpError(409, runningMessage, "strategy_running");
  starting.add(siteId);
  try {
    await loadKeywordSite(siteId, { paid: true });
    await assertQuoteAllowed(deps, { seeds: parseSeeds(row.seeds), locationCode: row.locationCode, languageCode: row.languageCode }, options);
    const updated = await prisma.seoContentStrategy.update({ where: { id: row.id }, data: { status: "RUNNING", error: null, completedAt: null } });
    launch(deps, siteId, row.id);
    return mapStrategyRow(updated);
  } finally {
    starting.delete(siteId);
  }
}

// ─────────────────────────────────────────────────────────────
// Exécution
// ─────────────────────────────────────────────────────────────

/** Arrêt prévu de l'exécution (plafond, identifiants, refus de DataForSEO) : message français, sans secret. */
class StrategyStop extends Error {}

function stopFor(err: unknown, mode: "fatal" | "keyword"): StrategyStop | null {
  if (err instanceof StrategyStop) return err;
  if (err instanceof DataForSeoCapReachedError) return new StrategyStop(STRATEGY_CAP_MESSAGE);
  if (err instanceof DataForSeoNotConfiguredError) return new StrategyStop(STRATEGY_NOT_CONFIGURED_MESSAGE);
  if (err instanceof DataForSeoApiError && (mode === "fatal" || err.code === "auth" || err.code === "balance")) return new StrategyStop(err.message);
  return null;
}

function checkEnvelope(env: KeywordEnvelope<unknown>): void {
  if (env.status === "cap_reached") throw new StrategyStop(STRATEGY_CAP_MESSAGE);
  if (env.status === "not_configured") throw new StrategyStop(STRATEGY_NOT_CONFIGURED_MESSAGE);
}

/**
 * Exécute (ou rejoue) la stratégie et attend la fin. Ne lève jamais : tout échec est écrit dans la ligne (FAILED).
 * Appelée en tâche de fond par `startStrategy` et `resumeStrategy` ; exportée pour les tests.
 */
export async function runStrategy(deps: StrategyDeps, siteId: string, strategyId: string): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const row = await prisma.seoContentStrategy.findFirst({ where: { id: strategyId, siteId } });
  if (!row) return;
  const seeds = parseSeeds(row.seeds);
  const place: Place = { locationCode: row.locationCode, languageCode: row.languageCode };
  const engine = deps.engine;
  let cost = row.costUsd;

  const save = async (data: Prisma.SeoContentStrategyUpdateManyMutationInput) => {
    await prisma.seoContentStrategy.updateMany({ where: { id: strategyId, siteId }, data });
  };
  const charge = async (env: KeywordEnvelope<unknown>) => {
    if (env.chargedUsd && env.chargedUsd > 0) {
      cost = roundUsd(cost + env.chargedUsd);
      await save({ costUsd: cost });
    }
  };

  try {
    await save({ status: "RUNNING", error: null, completedAt: null });

    // 1. Idées de chaque graine.
    const ideasBySeed = new Map<string, readonly KeywordIdea[]>();
    for (const seed of seeds) {
      try {
        const env = await engine.ideas(ideaRequest(seed, place, true));
        await charge(env);
        checkEnvelope(env);
        ideasBySeed.set(seed, env.data?.ideas ?? []);
      } catch (err) {
        throw stopFor(err, "fatal") ?? err;
      }
    }

    const byseed: Record<string, readonly PlanIdea[]> = {};
    for (const [seed, ideas] of ideasBySeed) byseed[seed] = planIdeas(ideas);
    const planned = strategyPlanKeywords(seeds, byseed);
    const meta = new Map<string, { volume: number | null; difficulty: number | null }>();
    for (const ideas of ideasBySeed.values()) {
      for (const idea of ideas) if (!meta.has(idea.keyword)) meta.set(idea.keyword, { volume: idea.volume, difficulty: idea.difficulty });
    }

    // 2. Dix premiers résultats de chaque mot-clé retenu (une erreur isolée laisse le mot-clé non rattaché).
    const urlsOf = new Map<string, string[]>();
    for (const keyword of planned) {
      try {
        const env = await engine.serp({ ...readOnly(keyword, place), execute: true, detail: "urls" });
        await charge(env);
        checkEnvelope(env);
        urlsOf.set(keyword, (env.data?.rows ?? []).map((r) => r.url).filter((u): u is string => typeof u === "string" && u.length > 0));
      } catch (err) {
        const stop = stopFor(err, "keyword");
        if (stop) throw stop;
        if (!(err instanceof DataForSeoApiError)) throw err;
        urlsOf.set(keyword, []);
      }
    }

    // 3. Fiche chiffrée des graines dont le volume manque.
    for (const seed of seeds) {
      const known = meta.get(seed);
      if (known && known.volume !== null) continue;
      try {
        const env = await engine.overview({ ...readOnly(seed, place), execute: true });
        await charge(env);
        checkEnvelope(env);
        if (env.data) meta.set(seed, { volume: env.data.volume, difficulty: env.data.difficulty ?? known?.difficulty ?? null });
      } catch (err) {
        const stop = stopFor(err, "keyword");
        if (stop) throw stop;
        if (!(err instanceof DataForSeoApiError)) throw err;
      }
    }

    // 4. Pertinence et regroupement (calcul local, déterministe, gratuit) d'après les mots-clés de départ et la fiche du site.
    const inputs: StrategyGroupInput[] = planned.map((keyword) => ({
      keyword,
      volume: meta.get(keyword)?.volume ?? null,
      difficulty: meta.get(keyword)?.difficulty ?? null,
      urls: urlsOf.get(keyword) ?? [],
    }));
    let siteContext = "";
    try {
      siteContext = await (deps.siteContext ?? loadStrategySiteContext)(siteId);
    } catch {
      siteContext = ""; // fiche illisible : la pertinence se juge sur les seuls mots-clés de départ
    }
    const plan = buildStrategyPlan(inputs, { seeds, siteContext });
    const finishedAt = now();
    const result: ContentStrategyResult = {
      seeds,
      topics: plan.topics,
      unassigned: plan.unassigned,
      similarity: plan.similarity,
      generatedAt: finishedAt.toISOString(),
      version: plan.version,
      discarded: plan.discarded,
      pillarMinKeywords: plan.pillarMinKeywords,
    };
    await save({ status: "DONE", result: JSON.stringify(result), costUsd: cost, error: null, completedAt: finishedAt });
  } catch (err) {
    const stop = stopFor(err, "fatal");
    if (!stop) console.error("[strategie-contenu] erreur imprévue", err instanceof Error ? err.name : "inconnue");
    try {
      await save({ status: "FAILED", error: stop ? stop.message : STRATEGY_GENERIC_ERROR_MESSAGE, costUsd: cost, completedAt: now() });
    } catch {
      // base indisponible : rien de plus à faire
    }
  }
}

// ─────────────────────────────────────────────────────────────
// État
// ─────────────────────────────────────────────────────────────

function sentence(done: number, total: number, text: string): string {
  return `${text} : ${done} sur ${total}`;
}

/** Progression déduite du cache du moteur (rien n'est facturé) pour une stratégie en cours ou interrompue. */
async function deduceProgress(engine: KeywordEngine, dto: ContentStrategyDto): Promise<Omit<StrategyProgress, "phase"> & { phase: Exclude<StrategyPhase, "done" | "failed"> }> {
  const place: Place = { locationCode: dto.locationCode, languageCode: dto.languageCode };
  const probe = await probeCache(engine, dto.seeds, place);
  if (probe.ideas.size < dto.seeds.length) {
    return { phase: "ideas", stepsDone: probe.ideas.size, stepsTotal: dto.seeds.length, label: sentence(probe.ideas.size, dto.seeds.length, "Recherche d'idées") };
  }
  if (probe.serpCached.size < probe.planned.length) {
    return {
      phase: "serp",
      stepsDone: probe.serpCached.size,
      stepsTotal: probe.planned.length,
      label: sentence(probe.serpCached.size, probe.planned.length, "Relevé des dix premiers résultats"),
    };
  }
  if (probe.overviewCached.size < probe.overviewNeeded.length) {
    return {
      phase: "overview",
      stepsDone: probe.overviewCached.size,
      stepsTotal: probe.overviewNeeded.length,
      label: sentence(probe.overviewCached.size, probe.overviewNeeded.length, "Fiches chiffrées des mots-clés de départ"),
    };
  }
  return { phase: "grouping", stepsDone: 0, stepsTotal: 1, label: "Regroupement des mots-clés en sujets" };
}

export async function getStrategyState(deps: StrategyDeps, siteId: string, strategyId: string): Promise<StrategyState> {
  const row = await loadRow(siteId, strategyId);
  const strategy = mapStrategyRow(row);
  const orphan = (strategy.status === "RUNNING" || strategy.status === "PENDING") && !isStrategyActive(strategy.id);
  const resumable = strategy.status === "FAILED" || orphan;

  if (strategy.status === "DONE") {
    const topics = strategy.result?.topics.length ?? 0;
    return { strategy, resumable, progress: { phase: "done", label: `Stratégie terminée : ${topics} sujet${topics > 1 ? "s" : ""}`, stepsDone: 1, stepsTotal: 1 } };
  }
  let progress: StrategyProgress | null = null;
  try {
    const deduced = await deduceProgress(deps.engine, strategy);
    progress = strategy.status === "FAILED" ? { ...deduced, phase: "failed", label: `Interrompue. ${deduced.label}` } : deduced;
  } catch {
    progress = null;
  }
  return { strategy, progress, resumable };
}
