/**
 * Visibilité IA côté serveur (Prisma) : invites, aperçu, devis, relevés (lancement, reprise, progression), détail d'une réponse
 * et export. Toute fonction prend `siteId` et filtre dessus : une ressource d'un autre site est introuvable (404).
 *
 * Dépendances externes injectables (`VisibilityDeps`) : appel au modèle, état de l'IA, reste du plafond, modèles, horloge.
 * Les tests n'appellent jamais OpenRouter.
 *
 * Relevé (`SeoAiVisibilityRun`) : états RUNNING / DONE / STOPPED / FAILED. En production, le worker traite une collecte persistante
 * avec bail et réservation de budget. Les couples déjà obtenus sont conservés. Une requête payante dont la réponse est inconnue
 * suspend la reprise automatique jusqu'à réconciliation fournisseur. Le mode inline reste injectable pour les tests.
 * `cancelRun` transmet une demande persistante au worker et conserve sa réservation jusqu'à l'arrêt effectif de l'appel.
 *
 * Concurrence (un seul processus web) :
 * - lancement et reprise partagent un verrou SYNCHRONE par site (`starting`), posé dans la même tâche que le contrôle
 *   « relevé actif ? » et libéré une fois l'exécution inscrite dans `active` : un seul relevé à la fois par site ;
 * - les écritures d'invites passent par une file d'attente par site (`withPromptLock`) : nombre d'invites et doublons
 *   sont relus DANS le verrou ; la contrainte unique [siteId, text] (P2002) reste le dernier rempart (409 `duplicate_prompt`) ;
 * - ces registres vivent sur `globalThis` (comme le client Prisma de `src/lib/db.ts`) : ils survivent au rechargement à chaud
 *   et sont partagés par les bundles de routes qui embarquent chacun une copie de ce module.
 */
import type { Prisma } from "@/generated/prisma/client";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { aiSearch, getAiState, getAiSpend } from "@/lib/seo/ai/client";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiState } from "@/lib/seo/ai/types";
import type {
  BatchPromptItem,
  ImportPromptsResult,
  PromptSuggestionsDto,
  VisibilityHistoryPoint,
  VisibilityMatrixRow,
  VisibilityModelDto,
  VisibilityOverviewDto,
  VisibilityPromptDto,
  VisibilityQuoteDto,
  VisibilityResultDetailDto,
  VisibilityResultDto,
  VisibilityRunDto,
  VisibilityRunState,
} from "./api-types";
import { buildVisibilityCsv, visibilityCsvFilename, type VisibilityCsvRow } from "./csv";
import { estimateCallCostUsd, getAvailableVisibilityModels, modelLabel } from "./models";
import { PROMPT_VERSION, sameMethod } from "./method";
import { brandInsightsByModel, parseBrandRank, parseSentiment } from "./brand-insights";
import { aggregateCitedDomains, hostsOfSources } from "./cited-domains";
import { generatePromptSuggestions } from "./prompt-generator";
import { buildVisibilityMessages, normalizePromptText, personaSchema, planKeywordImport, promptKey, promptTextSchema, type VisibilityLocationContext } from "./prompts";
import { buildQuote, checkQuote } from "./quote";
import { executeRun, pairKey, isModelUnavailableMessage, type RunnerPair, type RunnerSearch, type RunnerStore, type RunReport, type SavedResult } from "./runner";
import { buildMatrix, computeTrend, scoreByModel, shareOfVoice, summarize } from "./scores";
import {
  EXCERPT_MAX_CHARS,
  MAX_COMPETITORS_STORED,
  MAX_PROMPTS_PER_SITE,
  MAX_SOURCES_STORED,
  VISIBILITY_ANSWER_MAX_TOKENS,
  type CompetitorMention,
  type MentionKind,
  type ScoreRow,
  type VisibilitySource,
} from "./types";

// ─────────────────────────────────────────────────────────────
// Erreurs et dépendances
// ─────────────────────────────────────────────────────────────

/** Erreur HTTP portant un code applicatif lisible par l'écran (`cap_reached`, `not_configured`, `cost_changed`, `site_archived`, `run_running`…). */
export class VisibilityHttpError extends HttpError {
  constructor(
    status: number,
    message: string,
    public readonly code: string,
  ) {
    super(status, message);
    this.name = "VisibilityHttpError";
  }
}

export interface VisibilityDeps {
  /** Worker/tests only: execute here after the persistent lease has been acquired. */
  inline?: boolean;
  /** Appel au modèle (par défaut `aiSearch` d'OpenRouter). */
  search?: (pair: RunnerPair, signal?: AbortSignal, siteId?: string, location?: VisibilityLocationContext) => ReturnType<RunnerSearch>;
  getAiState?: () => AiState;
  /** Reste du plafond mensuel d'IA, en dollars. */
  remainingUsd?: () => Promise<number>;
  models?: () => string[];
  now?: () => Date;
}

const defaultSearch: NonNullable<VisibilityDeps["search"]> = async (pair, signal, siteId, location) => {
  const messages = buildVisibilityMessages(pair.promptText, pair.persona, location);
  const result = await aiSearch({
    usage: "visibility",
    system: messages.system,
    user: messages.user,
    model: pair.model,
    effort: "low",
    maxOutputTokens: VISIBILITY_ANSWER_MAX_TOKENS,
    // Plancher du coût calculé : sans `usage.cost` rapporté, les frais de recherche web ne seraient pas comptés.
    minCostUsd: estimateCallCostUsd(pair.model),
    siteId,
    signal,
    retryTransientErrors: false,
  });
  return { text: result.text, citations: result.citations, costUsd: result.usage.costUsd };
};

const resolve = (deps: VisibilityDeps = {}) => ({
  search: deps.search ?? defaultSearch,
  getAiState: deps.getAiState ?? getAiState,
  remainingUsd: deps.remainingUsd ?? (async () => (await getAiSpend()).remainingUsd),
  models: deps.models ?? (() => getAvailableVisibilityModels()),
});

// ─────────────────────────────────────────────────────────────
// Registres de ce processus (relevés en cours, verrous)
// ─────────────────────────────────────────────────────────────

interface ActiveRun {
  siteId: string;
  /** Annulation de l'exécution (`cancelRun`) : le signal est transmis au runner et à l'appel au modèle. */
  controller: AbortController;
  promise: Promise<void>;
}

interface VisibilityRegistry {
  /** Exécutions en cours dans ce processus, par relevé. */
  active: Map<string, ActiveRun>;
  /** Sites dont un lancement ou une reprise est en préparation (verrou synchrone, voir `lockRunSite`). */
  starting: Set<string>;
  /** Queue de la file d'attente des écritures d'invites, par site (voir `withPromptLock`). */
  promptLocks: Map<string, Promise<void>>;
}

/**
 * Clé du registre sur `globalThis`. Comme `__prisma` dans `src/lib/db.ts`, mais conservé aussi en production : un module
 * rechargé (HMR) ou dupliqué dans plusieurs bundles de routes doit voir les MÊMES relevés en cours et les mêmes verrous.
 */
export const VISIBILITY_REGISTRY_KEY = "__accDashboardSeoAiVisibilityRegistry";

function getRegistry(): VisibilityRegistry {
  const g = globalThis as unknown as Record<string, Partial<VisibilityRegistry> | undefined>;
  const reg = (g[VISIBILITY_REGISTRY_KEY] ??= {});
  // Complète un registre posé par une version antérieure du module (rechargement à chaud après une évolution).
  reg.active ??= new Map();
  reg.starting ??= new Set();
  reg.promptLocks ??= new Map();
  return reg as VisibilityRegistry;
}

const registry = getRegistry();

export const isRunActive = (runId: string): boolean => registry.active.has(runId);

/** Attend la fin de l'exécution de ce processus (immédiat sinon). Sert aux tests. */
export async function waitForRun(runId: string): Promise<void> {
  await registry.active.get(runId)?.promise;
}

function siteHasActiveRun(siteId: string): boolean {
  if (registry.starting.has(siteId)) return true;
  for (const entry of registry.active.values()) if (entry.siteId === siteId) return true;
  return false;
}

function runRunningError(): VisibilityHttpError {
  return new VisibilityHttpError(409, "Un relevé est déjà en cours pour ce site.", "run_running");
}

/**
 * Pose le verrou « lancement / reprise » du site, ou lève 409 `run_running`. Contrôle et pose dans la même tâche synchrone :
 * aucun autre appel ne peut s'intercaler. L'appelant DOIT libérer (`registry.starting.delete`) dans un `finally`, après
 * l'inscription éventuelle de l'exécution dans `active` (qui prend alors le relais, sans trou entre les deux).
 */
function lockRunSite(siteId: string): void {
  if (siteHasActiveRun(siteId)) throw runRunningError();
  registry.starting.add(siteId);
}

/**
 * Exécute `fn` seul pour ce site parmi les écritures d'invites (file d'attente de promesses, ordre d'arrivée).
 * Les maillons de la file ne sont jamais rejetés et le verrou est libéré dans un `finally` : pas d'interblocage tant que
 * `fn` ne reprend pas lui-même le verrou du même site (aucune fonction verrouillée n'en appelle une autre).
 */
async function withPromptLock<T>(siteId: string, fn: () => Promise<T>): Promise<T> {
  const locks = registry.promptLocks;
  const previous = locks.get(siteId) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => {
    release = r;
  });
  const tail = previous.then(() => mine);
  locks.set(siteId, tail);
  try {
    await previous;
    return await fn();
  } finally {
    release();
    if (locks.get(siteId) === tail) locks.delete(siteId);
  }
}

const isUniqueViolation = (err: unknown): boolean => (err as { code?: string } | null)?.code === "P2002";

// ─────────────────────────────────────────────────────────────
// Site
// ─────────────────────────────────────────────────────────────

interface VisibilitySite {
  id: string;
  name: string;
  domain: string;
  country: string;
  city: string | null;
  archivedAt: Date | null;
}

export async function loadVisibilitySite(siteId: string, opts: { write?: boolean } = {}): Promise<VisibilitySite> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, country: true, city: true, archivedAt: true } });
  if (!site) throw notFound("Site");
  if (opts.write && site.archivedAt) {
    throw new VisibilityHttpError(409, "Ce site est archivé : désarchivez-le pour modifier ses invites ou lancer un relevé.", "site_archived");
  }
  return site;
}

async function loadCompetitors(siteId: string): Promise<{ domain: string; brandTerms: string[] }[]> {
  const rows = await prisma.siteCompetitor.findMany({ where: { siteId }, orderBy: { createdAt: "asc" }, select: { domain: true, name: true } });
  return rows.map((c) => ({ domain: normalizeDomain(c.domain), brandTerms: c.name ? [c.name] : [] })).filter((c) => c.domain);
}

// ─────────────────────────────────────────────────────────────
// Invites
// ─────────────────────────────────────────────────────────────

type PromptRow = { id: string; text: string; active: boolean; origin: string; persona: string | null; createdAt: Date };

const toPromptDto = (p: PromptRow): VisibilityPromptDto => ({
  id: p.id,
  text: p.text,
  active: p.active,
  origin: p.origin === "keyword" ? "keyword" : "manual",
  persona: p.persona ?? null,
  createdAt: p.createdAt.toISOString(),
});

async function listPromptRows(siteId: string): Promise<PromptRow[]> {
  return prisma.seoAiPrompt.findMany({ where: { siteId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}

export async function listPrompts(siteId: string): Promise<VisibilityPromptDto[]> {
  await loadVisibilitySite(siteId);
  return (await listPromptRows(siteId)).map(toPromptDto);
}

function duplicatePromptError(): VisibilityHttpError {
  return new VisibilityHttpError(409, "Cette invite existe déjà pour ce site.", "duplicate_prompt");
}

function fullError(): VisibilityHttpError {
  return new VisibilityHttpError(409, `Vous avez atteint la limite de ${MAX_PROMPTS_PER_SITE} invites par site : supprimez-en une avant d'en ajouter.`, "prompts_full");
}

/** Écriture d'une invite : la violation de la contrainte unique [siteId, text] devient 409 `duplicate_prompt` (jamais 500). */
async function writePrompt<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicatePromptError();
    throw err;
  }
}

export async function createPrompt(siteId: string, input: { text: string; persona?: string | null }, origin: "manual" | "keyword" = "manual"): Promise<VisibilityPromptDto> {
  await loadVisibilitySite(siteId, { write: true });
  const text = promptTextSchema.parse(input.text);
  const persona = input.persona == null ? null : personaSchema.parse(input.persona);
  return withPromptLock(siteId, async () => {
    // Relus DANS le verrou : une création ou un import concurrent est déjà compté.
    const existing = await listPromptRows(siteId);
    if (existing.length >= MAX_PROMPTS_PER_SITE) throw fullError();
    if (existing.some((p) => promptKey(p.text) === promptKey(text))) throw duplicatePromptError();
    const row = await writePrompt(() => prisma.seoAiPrompt.create({ data: { siteId, text, origin, persona } }));
    return toPromptDto(row);
  });
}

/** `persona` : null retire le profil ; absent = inchangé. Un profil modifié ne joue que pour les PROCHAINS relevés (un relevé lancé garde le sien). */
export async function updatePrompt(siteId: string, promptId: string, patch: { text?: string; active?: boolean; persona?: string | null }): Promise<VisibilityPromptDto> {
  await loadVisibilitySite(siteId, { write: true });
  return withPromptLock(siteId, async () => {
    const current = await prisma.seoAiPrompt.findFirst({ where: { id: promptId, siteId } });
    if (!current) throw notFound("Invite");
    const data: Prisma.SeoAiPromptUpdateInput = {};
    if (patch.text !== undefined) {
      const text = promptTextSchema.parse(patch.text);
      const others = (await listPromptRows(siteId)).filter((p) => p.id !== promptId);
      if (others.some((p) => promptKey(p.text) === promptKey(text))) throw duplicatePromptError();
      data.text = text;
    }
    if (patch.active !== undefined) data.active = patch.active;
    if (patch.persona !== undefined) data.persona = patch.persona === null ? null : personaSchema.parse(patch.persona);
    const row = await writePrompt(() => prisma.seoAiPrompt.update({ where: { id: promptId }, data }));
    return toPromptDto(row);
  });
}

export async function deletePrompt(siteId: string, promptId: string): Promise<void> {
  await loadVisibilitySite(siteId, { write: true });
  const current = await prisma.seoAiPrompt.findFirst({ where: { id: promptId, siteId }, select: { id: true } });
  if (!current) throw notFound("Invite");
  await prisma.seoAiPrompt.delete({ where: { id: promptId } });
}

/**
 * Mots-clés suivis lus pour l'import (objectifs validés du site), 100 requêtes DIFFÉRENTES au plus : une requête suivie dans
 * plusieurs lieux ne compte qu'une fois (dédoublonnée avant la limite, pour ne perdre aucune place).
 */
async function trackedKeywords(siteId: string): Promise<string[]> {
  const rows = await prisma.seoKeyword.findMany({
    where: { seoSiteId: siteId, status: "TRACKED" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    distinct: ["query"],
    take: 100,
    select: { query: true },
  });
  return rows.map((r) => r.query);
}

/** Importe les mots-clés suivis comme invites (doublons ignorés, dans la limite de la place restante). */
export async function importKeywordPrompts(siteId: string): Promise<ImportPromptsResult> {
  await loadVisibilitySite(siteId, { write: true });
  return withPromptLock(siteId, async () => {
    // Existant et place restante relus DANS le verrou (création ou import concurrent déjà compté).
    const existing = await listPromptRows(siteId);
    const plan = planKeywordImport({
      keywords: await trackedKeywords(siteId),
      existing: existing.map((p) => p.text),
      room: Math.max(0, MAX_PROMPTS_PER_SITE - existing.length),
    });
    let added = 0;
    let skippedDuplicates = plan.skippedDuplicates;
    for (const text of plan.toAdd) {
      try {
        await prisma.seoAiPrompt.create({ data: { siteId, text: normalizePromptText(text), origin: "keyword" } });
        added += 1;
      } catch (err) {
        // Course perdue contre une écriture hors de ce processus : doublon ignoré, comme les autres.
        if (!isUniqueViolation(err)) throw err;
        skippedDuplicates += 1;
      }
    }
    return {
      added,
      skippedDuplicates,
      skippedNoRoom: plan.skippedNoRoom,
      prompts: (await listPromptRows(siteId)).map(toPromptDto),
    };
  });
}

/**
 * Création groupée d'invites cochées parmi des propositions (même verrou que les autres écritures) : doublons ignorés (accents,
 * casse et ponctuation), dans la limite de la place restante.
 */
export async function createPromptsBatch(siteId: string, items: BatchPromptItem[]): Promise<ImportPromptsResult> {
  await loadVisibilitySite(siteId, { write: true });
  return withPromptLock(siteId, async () => {
    const existing = await listPromptRows(siteId);
    const seen = new Set(existing.map((p) => promptKey(p.text)));
    let room = Math.max(0, MAX_PROMPTS_PER_SITE - existing.length);
    let added = 0;
    let skippedDuplicates = 0;
    let skippedNoRoom = 0;
    for (const item of items) {
      const text = promptTextSchema.parse(item.text);
      const key = promptKey(text);
      if (seen.has(key)) {
        skippedDuplicates += 1;
        continue;
      }
      if (room <= 0) {
        skippedNoRoom += 1;
        continue;
      }
      const persona = item.persona == null ? null : personaSchema.parse(item.persona);
      try {
        await prisma.seoAiPrompt.create({ data: { siteId, text, origin: item.origin === "keyword" ? "keyword" : "manual", persona } });
        seen.add(key);
        room -= 1;
        added += 1;
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        skippedDuplicates += 1;
      }
    }
    return { added, skippedDuplicates, skippedNoRoom, prompts: (await listPromptRows(siteId)).map(toPromptDto) };
  });
}

/** Propositions d'invites (mots-clés suivis, concurrents, fiche du site). N'écrit rien et n'appelle aucun modèle. Refus : 404 site inconnu, 409 `site_archived`. */
export async function suggestPrompts(siteId: string): Promise<PromptSuggestionsDto> {
  await loadVisibilitySite(siteId, { write: true });
  const [site, keywords, competitors, existing] = await Promise.all([
    prisma.site.findUniqueOrThrow({ where: { id: siteId }, select: { name: true, domain: true, city: true, country: true, language: true } }),
    trackedKeywords(siteId),
    loadCompetitors(siteId),
    listPromptRows(siteId),
  ]);
  const room = Math.max(0, MAX_PROMPTS_PER_SITE - existing.length);
  const result = generatePromptSuggestions({
    site: { ...site, domain: normalizeDomain(site.domain) },
    keywords,
    competitors: competitors.map((c) => ({ domain: c.domain, name: c.brandTerms[0] ?? null })),
    existing: existing.map((p) => p.text),
    room,
  });
  return { ...result, room, maxPrompts: MAX_PROMPTS_PER_SITE };
}

// ─────────────────────────────────────────────────────────────
// Lecture des résultats
// ─────────────────────────────────────────────────────────────

function parseJsonArray<T>(raw: string | null | undefined, guard: (v: unknown) => v is T): T[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(guard) : [];
  } catch {
    return [];
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isSource = (v: unknown): v is VisibilitySource =>
  isRecord(v) && typeof v.url === "string" && typeof v.host === "string" && typeof v.rank === "number" && (v.title === null || typeof v.title === "string");
const isCompetitor = (v: unknown): v is CompetitorMention =>
  isRecord(v) && typeof v.domain === "string" && (v.kind === "source" || v.kind === "text" || v.kind === "both") && (v.sourceRank === null || typeof v.sourceRank === "number");
const isModelId = (v: unknown): v is string => typeof v === "string";

function kindOf(cited: boolean, mentioned: boolean): MentionKind {
  return cited && mentioned ? "both" : cited ? "source" : mentioned ? "text" : "none";
}

type ResultRow = {
  id: number;
  runId: string;
  promptId: string | null;
  promptText: string;
  model: string;
  cited: boolean;
  mentioned: boolean;
  sourceRank: number | null;
  excerpt: string | null;
  sources: string;
  competitors: string;
  state: string;
  error: string | null;
  sentiment: string | null;
  brandRank: number | null;
};

const rowPromptKey = (r: { promptId: string | null; promptText: string }): string => r.promptId ?? `txt:${r.promptText}`;

function toScoreRow(r: ResultRow): ScoreRow {
  const kind = kindOf(r.cited, r.mentioned);
  return {
    promptId: rowPromptKey(r),
    model: r.model,
    cited: kind !== "none",
    kind,
    sourceRank: r.sourceRank,
    competitors: parseJsonArray(r.competitors, isCompetitor).map((c) => ({ domain: c.domain, kind: c.kind })),
    failed: r.state !== "OK",
    brandRank: parseBrandRank(r.brandRank),
    sentiment: parseSentiment(r.sentiment),
  };
}

function toResultDto(r: ResultRow): VisibilityResultDto {
  const kind = kindOf(r.cited, r.mentioned);
  return {
    id: String(r.id),
    runId: r.runId,
    promptId: r.promptId ?? "",
    promptText: r.promptText,
    model: r.model,
    state: r.state === "OK" ? "OK" : "FAILED",
    error: r.error,
    cited: kind !== "none",
    kind,
    sourceRank: r.sourceRank,
    brandRank: parseBrandRank(r.brandRank),
    sentiment: parseSentiment(r.sentiment),
    excerpt: r.excerpt ?? "",
    sources: parseJsonArray(r.sources, isSource),
    competitors: parseJsonArray(r.competitors, isCompetitor),
  };
}

// ─────────────────────────────────────────────────────────────
// Relevés : lecture
// ─────────────────────────────────────────────────────────────

type RunRow = {
  id: string;
  siteId: string;
  startedAt: Date;
  models: string;
  promptCount: number;
  promptsSnapshot: string | null;
  estimatedCostUsd: number;
  costUsd: number;
  state: string;
  error: string | null;
};

interface SnapshotItem {
  id: string;
  text: string;
  /** Profil figé au lancement ; absent des anciens relevés. */
  persona?: string | null;
}
const isSnapshotItem = (v: unknown): v is SnapshotItem => isRecord(v) && typeof v.id === "string" && typeof v.text === "string";

/** Lit `promptsSnapshot` : un ancien instantané sans profil reste lisible (profil nul). */
function parseSnapshot(raw: string | null | undefined): SnapshotItem[] {
  return parseJsonArray(raw, isSnapshotItem).map((s) => ({ id: s.id, text: s.text, persona: typeof s.persona === "string" && s.persona ? s.persona : null }));
}

/** Couples (invite × modèle) d'un relevé ; le profil n'est ajouté que s'il existe. */
function pairsOf(snapshot: SnapshotItem[], models: string[]): RunnerPair[] {
  return snapshot.flatMap((s) => models.map((model) => ({ promptId: s.id, promptText: s.text, ...(s.persona ? { persona: s.persona } : {}), model })));
}

const ORPHAN_MESSAGE = "Le relevé a été interrompu (redémarrage du serveur). Vous pouvez le reprendre : les réponses déjà obtenues sont conservées.";

/** Arrondi par excès au centime (bruit des flottants écarté avant), comme le devis. */
const ceilToCent = (usd: number): number => Math.ceil(Math.round(usd * 1e6) / 1e4) / 100;

/**
 * Coût estimé (par excès) des couples manquants : pour chaque modèle, (invites du relevé − réponses obtenues) × coût estimé
 * d'un appel. Une seule réponse OK par couple est conservée (`saveResult` met à jour), le décompte par modèle est donc exact.
 */
function resumeEstimate(promptCount: number, models: string[], okByModel: Map<string, number>): number | null {
  let missing = 0;
  let usd = 0;
  for (const model of new Set(models)) {
    const n = Math.max(0, promptCount - (okByModel.get(model) ?? 0));
    missing += n;
    usd += n * estimateCallCostUsd(model);
  }
  return missing > 0 ? ceilToCent(usd) : null;
}

async function toRunDto(run: RunRow): Promise<VisibilityRunDto> {
  const models = parseJsonArray(run.models, isModelId);
  const [okRows, failed] = await Promise.all([
    prisma.seoAiVisibilityResult.findMany({ where: { runId: run.id, state: "OK" }, select: { model: true } }),
    prisma.seoAiVisibilityResult.count({ where: { runId: run.id, state: "FAILED" } }),
  ]);
  const succeeded = okRows.length;
  const okByModel = new Map<string, number>();
  for (const r of okRows) okByModel.set(r.model, (okByModel.get(r.model) ?? 0) + 1);
  const total = run.promptCount * models.length;
  const entry = registry.active.get(run.id);
  const running = run.state === "RUNNING";
  const durable = !entry && await prisma.seoCollectionJob.findFirst({ where: { siteId: run.siteId, kind: "AI_VISIBILITY", status: { in: ["QUEUED", "RUNNING", "WAITING"] }, payload: { contains: run.id } }, select: { id: true, stage: true } });
  const queued = running && durable;
  const orphan = running && !entry && !queued;
  const ambiguous = await prisma.seoCollectionJob.findFirst({ where: { siteId: run.siteId, kind: "AI_VISIBILITY", stage: "AMBIGUOUS", payload: { contains: run.id } }, select: { id: true } });
  const state: VisibilityRunState = orphan ? "STOPPED" : (["RUNNING", "DONE", "STOPPED", "FAILED"].includes(run.state) ? (run.state as VisibilityRunState) : "FAILED");
  return {
    id: run.id,
    date: run.startedAt.toISOString(),
    state,
    models,
    total,
    succeeded,
    failed,
    estimatedCostUsd: run.estimatedCostUsd,
    costUsd: run.costUsd,
    message: orphan ? ORPHAN_MESSAGE : run.error,
    resumable: state !== "DONE" && !isModelUnavailableMessage(run.error) && !entry && !durable && !ambiguous && succeeded < total,
    resumeEstimateUsd: resumeEstimate(run.promptCount, models, okByModel),
    // Une annulation déjà demandée n'est plus annulable (l'exécution est en train de s'arrêter).
    cancellable: Boolean((queued && queued.stage !== "CANCEL_REQUESTED") || (entry && !entry.controller.signal.aborted)),
  };
}

export async function getRun(siteId: string, runId: string): Promise<VisibilityRunDto> {
  await loadVisibilitySite(siteId);
  const run = await prisma.seoAiVisibilityRun.findFirst({ where: { id: runId, siteId } });
  if (!run) throw notFound("Relevé");
  return toRunDto(run);
}

const HISTORY_RUNS = 12;

/**
 * Aperçu de l'écran. Relevé affiché (`run`) : le dernier qui a des réponses OK, quel que soit son état.
 * - S'il est complet (DONE) : `previousRun` = le relevé DONE précédent, tendance calculée contre lui.
 * - Sinon (partiel, arrêté, en échec, en cours) : affiché tel quel (son `state` permet d'écrire « relevé partiel »), mais jamais
 *   comparé : `previousRun` nul et tendance nulle (un score partiel n'est pas comparable à un score complet).
 * L'historique ne contient que des relevés DONE (un point par relevé, `HISTORY_RUNS` au plus).
 */
export async function getOverview(siteId: string, deps: VisibilityDeps = {}): Promise<VisibilityOverviewDto> {
  const d = resolve(deps);
  const site = await loadVisibilitySite(siteId);
  const newestFirst = [{ startedAt: "desc" as const }, { id: "desc" as const }];
  const [promptRows, competitors, latest, shown, doneRuns] = await Promise.all([
    listPromptRows(siteId),
    loadCompetitors(siteId),
    prisma.seoAiVisibilityRun.findFirst({ where: { siteId }, orderBy: newestFirst }),
    prisma.seoAiVisibilityRun.findFirst({ where: { siteId, results: { some: { state: "OK" } } }, orderBy: newestFirst }),
    prisma.seoAiVisibilityRun.findMany({ where: { siteId, state: "DONE", results: { some: { state: "OK" } } }, orderBy: newestFirst, take: HISTORY_RUNS }),
  ]);

  // Lecture légère pour l'historique (sans extrait ni sources), puis lecture complète du seul relevé affiché.
  const light = doneRuns.length
    ? await prisma.seoAiVisibilityResult.findMany({
        where: { runId: { in: doneRuns.map((r) => r.id) }, state: "OK" },
        select: { runId: true, promptId: true, promptText: true, model: true, cited: true, mentioned: true },
      })
    : [];
  const okByRun = new Map<string, ScoreRow[]>();
  for (const r of light) {
    const rows = okByRun.get(r.runId) ?? [];
    rows.push({ promptId: rowPromptKey(r), model: r.model, cited: r.cited || r.mentioned, kind: kindOf(r.cited, r.mentioned), sourceRank: null, competitors: [] });
    okByRun.set(r.runId, rows);
  }
  const history: VisibilityHistoryPoint[] = doneRuns
    .map((r) => ({ runId: r.id, date: r.startedAt.toISOString(), percent: summarize(okByRun.get(r.id) ?? []).percent }))
    .reverse();

  const shownIndex = shown && shown.state === "DONE" ? doneRuns.findIndex((r) => r.id === shown.id) : -1;
  const previous = shownIndex >= 0 ? (doneRuns[shownIndex + 1] ?? null) : null;
  // « Relevé en cours ou interrompu » : seul le plus récent compte (un ancien relevé interrompu a été supplanté).
  const activeRun = latest && latest.state !== "DONE" ? await toRunDto(latest) : null;

  const configured = d.models();
  const runModels = shown ? parseJsonArray(shown.models, isModelId) : [];
  const modelIds = runModels.length ? runModels : configured;
  const models: VisibilityModelDto[] = modelIds.map((id) => ({ id, label: modelLabel(id) }));

  let resultRows: ResultRow[] = [];
  if (shown) resultRows = await prisma.seoAiVisibilityResult.findMany({ where: { runId: shown.id }, orderBy: { id: "asc" } });
  const scoreRows = resultRows.map(toScoreRow);

  const overall = summarize(scoreRows);
  const byModel = scoreByModel(scoreRows, modelIds);
  // Aucune tendance à cheval sur un changement de méthode d'interrogation.
  const comparable = shown && previous && sameMethod(shown, previous) ? previous : null;
  const trend = computeTrend(overall.percent, comparable ? summarize(okByRun.get(comparable.id) ?? []).percent : null);

  // Matrice : invites actuelles du site, puis invites supprimées depuis (texte conservé dans le résultat).
  const orphanTexts = new Map<string, string>();
  for (const r of resultRows) if (r.promptId === null) orphanTexts.set(rowPromptKey(r), r.promptText);
  const promptIds = [...promptRows.map((p) => p.id), ...orphanTexts.keys()];
  const cells = buildMatrix({ promptIds, models: modelIds, rows: scoreRows });
  const errorByCell = new Map(resultRows.filter((r) => r.state !== "OK").map((r) => [`${rowPromptKey(r)}\u0000${r.model}`, r.error ?? null]));
  const idByCell = new Map(resultRows.map((r) => [`${rowPromptKey(r)}\u0000${r.model}`, String(r.id)]));
  const matrix: VisibilityMatrixRow[] = promptIds.map((promptId, i) => {
    const prompt = promptRows.find((p) => p.id === promptId);
    return {
      promptId,
      promptText: prompt?.text ?? orphanTexts.get(promptId) ?? "",
      active: prompt?.active ?? false,
      cells: cells[i].map((c) => ({ model: c.model, state: c.state, kind: c.kind, sourceRank: c.sourceRank, brandRank: c.brandRank, sentiment: c.sentiment, resultId: idByCell.get(`${promptId}\u0000${c.model}`) ?? null, ...(c.state === "failed" ? { error: errorByCell.get(`${promptId}\u0000${c.model}`) ?? null } : {}) })),
    };
  });

  const state = d.getAiState();
  return {
    site: { id: site.id, domain: normalizeDomain(site.domain), archived: Boolean(site.archivedAt) },
    ai: { configured: state.configured, message: state.message },
    models,
    prompts: promptRows.map(toPromptDto),
    maxPrompts: MAX_PROMPTS_PER_SITE,
    run: shown ? await toRunDto(shown) : null,
    previousRun: previous ? await toRunDto(previous) : null,
    activeRun,
    overall,
    byModel,
    brandInsights: brandInsightsByModel(scoreRows, modelIds),
    trend,
    history,
    matrix,
    shareOfVoice: shown ? shareOfVoice(scoreRows, site.domain, competitors.map((c) => c.domain)) : [],
    competitors: competitors.map((c) => c.domain),
    citedDomains: await loadCitedDomains(siteId, site.domain, competitors.map((c) => c.domain)),
  };
}

/** Lignes lues au plus pour la liste des sites cités (borne de mémoire : seule la colonne `sources` est lue). */
const CITED_DOMAINS_MAX_ROWS = 5000;

/** Domaines cités en source dans les réponses OK des HISTORY_RUNS derniers relevés (partiels compris). Lecture seule. */
async function loadCitedDomains(siteId: string, siteDomain: string, competitorDomains: string[]) {
  const runs = await prisma.seoAiVisibilityRun.findMany({
    where: { siteId, results: { some: { state: "OK" } } },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: HISTORY_RUNS,
    select: { id: true },
  });
  const rows = runs.length
    ? await prisma.seoAiVisibilityResult.findMany({ where: { runId: { in: runs.map((r) => r.id) }, state: "OK" }, orderBy: { id: "desc" }, take: CITED_DOMAINS_MAX_ROWS, select: { sources: true } })
    : [];
  return aggregateCitedDomains({ answers: rows.map((r) => hostsOfSources(r.sources)), siteDomain, competitorDomains, runs: runs.length });
}

export async function getResultDetail(siteId: string, resultId: string): Promise<VisibilityResultDetailDto> {
  await loadVisibilitySite(siteId);
  const id = Number(resultId);
  if (!Number.isInteger(id) || id <= 0) throw notFound("Réponse");
  const row = await prisma.seoAiVisibilityResult.findFirst({ where: { id, run: { siteId } }, include: { run: { select: { startedAt: true } } } });
  if (!row) throw notFound("Réponse");
  return { result: toResultDto(row), runDate: row.run.startedAt.toISOString() };
}

// ─────────────────────────────────────────────────────────────
// Devis
// ─────────────────────────────────────────────────────────────

export async function getQuote(siteId: string, deps: VisibilityDeps = {}): Promise<VisibilityQuoteDto> {
  const d = resolve(deps);
  await loadVisibilitySite(siteId);
  const activeCount = await prisma.seoAiPrompt.count({ where: { siteId, active: true } });
  let remaining: number | null = null;
  try {
    remaining = await d.remainingUsd();
  } catch {
    remaining = null;
  }
  const quote = buildQuote({ prompts: activeCount, models: d.models(), remainingUsd: remaining });
  const block = checkQuote({ quote, configured: d.getAiState().configured });
  return { quote, block: block ? { code: block.code, message: block.message } : null };
}

const BLOCK_STATUS: Record<string, number> = { no_prompts: 400, no_models: 400, not_configured: 503, cap_reached: 402, cost_changed: 409 };

// ─────────────────────────────────────────────────────────────
// Relevés : lancement, reprise, exécution
// ─────────────────────────────────────────────────────────────

const GENERIC_FAILURE = "Le relevé a été interrompu par une erreur inattendue. Vous pouvez le reprendre : les réponses déjà obtenues sont conservées.";

function createStore(runId: string, snapshot: SnapshotItem[], client: Pick<Prisma.TransactionClient, "seoAiVisibilityResult" | "seoAiVisibilityRun" | "seoAiPrompt"> = prisma): RunnerStore {
  const idByText = new Map(snapshot.map((s) => [s.text, s.id]));
  return {
    async doneKeys() {
      const rows = await client.seoAiVisibilityResult.findMany({ where: { runId, state: "OK" }, select: { promptId: true, promptText: true, model: true } });
      return new Set(rows.map((r) => pairKey({ promptId: r.promptId ?? idByText.get(r.promptText) ?? "", model: r.model })));
    },
    async saveResult(result: SavedResult) {
      const { pair, answer } = result;
      const exists = await client.seoAiPrompt.findUnique({ where: { id: pair.promptId }, select: { id: true } });
      const promptId = exists ? pair.promptId : null;
      const data = {
        promptText: pair.promptText,
        cited: answer ? answer.site.kind === "source" || answer.site.kind === "both" : false,
        mentioned: answer ? answer.site.kind === "text" || answer.site.kind === "both" : false,
        sourceRank: answer?.site.sourceRank ?? null,
        excerpt: answer ? answer.excerpt.slice(0, EXCERPT_MAX_CHARS) : null,
        sources: JSON.stringify(answer ? answer.sources.slice(0, MAX_SOURCES_STORED) : []),
        competitors: JSON.stringify(answer ? answer.competitors.slice(0, MAX_COMPETITORS_STORED) : []),
        brandRank: answer?.brandRank ?? null,
        sentiment: answer?.sentiment ?? null,
        costUsd: result.costUsd,
        state: answer ? "OK" : "FAILED",
        error: result.error ? result.error.slice(0, 500) : null,
      };
      const previous = await client.seoAiVisibilityResult.findFirst({
        where: promptId ? { runId, promptId, model: pair.model } : { runId, promptId: null, promptText: pair.promptText, model: pair.model },
        select: { id: true },
      });
      if (previous) await client.seoAiVisibilityResult.update({ where: { id: previous.id }, data });
      else await client.seoAiVisibilityResult.create({ data: { runId, promptId, model: pair.model, ...data } });
      if (result.costUsd > 0) await client.seoAiVisibilityRun.update({ where: { id: runId }, data: { costUsd: { increment: result.costUsd } } });
    },
  };
}

const CANCEL_MESSAGE = "Relevé annulé à votre demande. Vous pouvez le reprendre : les réponses déjà obtenues sont conservées, seules les manquantes seront redemandées.";

async function finishRun(runId: string, report: RunReport | null, opts: { cancelled?: boolean } = {}): Promise<void> {
  if (!report) {
    await prisma.seoAiVisibilityRun.update({ where: { id: runId }, data: { state: "FAILED", finishedAt: new Date(), error: GENERIC_FAILURE } });
    return;
  }
  const complete = report.stopReason === "completed" && report.failed === 0;
  const cancelled = opts.cancelled === true && report.stopReason === "aborted";
  const message = cancelled
    ? CANCEL_MESSAGE
    : (report.message ??
      (report.failed > 0 ? `${report.failed} réponse${report.failed > 1 ? "s ont" : " a"} échoué : reprenez le relevé pour les redemander (seules celles-ci seront facturées).` : null));
  await prisma.seoAiVisibilityRun.update({
    where: { id: runId },
    data: { state: complete ? "DONE" : "STOPPED", finishedAt: new Date(), error: complete ? null : message },
  });
}

function launch(d: ReturnType<typeof resolve>, site: VisibilitySite, runId: string, snapshot: SnapshotItem[], models: string[], competitors: { domain: string; brandTerms: string[] }[]): void {
  const pairs = pairsOf(snapshot, models);
  const controller = new AbortController();
  // Inscrit AVANT de démarrer : l'appelant libère le verrou `starting` juste après, sans trou entre les deux.
  const entry: ActiveRun = { siteId: site.id, controller, promise: Promise.resolve() };
  registry.active.set(runId, entry);
  entry.promise = (async () => {
    try {
      const report = await executeRun({
        pairs,
        site: { domain: site.domain, brandTerms: site.name ? [site.name] : [] },
        competitors,
        store: createStore(runId, snapshot),
        search: (pair, signal) => d.search(pair, signal, site.id, { country: site.country, city: site.city }),
        remainingUsd: d.remainingUsd,
        signal: controller.signal,
      });
      await finishRun(runId, report, { cancelled: controller.signal.aborted });
    } catch (err) {
      console.error("[visibilite-ia] relevé interrompu", err instanceof Error ? err.name : "erreur");
      await finishRun(runId, null).catch(() => undefined);
    } finally {
      if (registry.active.get(runId) === entry) registry.active.delete(runId);
    }
  })();
}

/** Lance un relevé de toutes les invites actives sur tous les modèles. `maxCostUsd` : le devis que l'utilisateur a vu. */
export async function startRun(siteId: string, opts: { maxCostUsd?: number } = {}, deps: VisibilityDeps = {}): Promise<VisibilityRunDto> {
  const d = resolve(deps);
  const site = await loadVisibilitySite(siteId, { write: true });
  lockRunSite(siteId); // aucun `await` entre le contrôle et la pose du verrou
  try {
    const prompts = await prisma.seoAiPrompt.findMany({ where: { siteId, active: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, text: true, persona: true } });
    const models = d.models();
    let remaining: number | null = null;
    try {
      remaining = await d.remainingUsd();
    } catch {
      remaining = null;
    }
    const quote = buildQuote({ prompts: prompts.length, models, remainingUsd: remaining });
    const block = checkQuote({ quote, configured: d.getAiState().configured, maxCostUsd: opts.maxCostUsd });
    if (block) throw new VisibilityHttpError(BLOCK_STATUS[block.code] ?? 400, block.message, block.code);

    // Concurrents lus AVANT de créer la ligne : une erreur ici ne laisse pas de relevé « RUNNING » sans exécution.
    const competitors = await loadCompetitors(siteId);
    const inline = deps.inline || Boolean(deps.search);
    const create = { siteId, models: JSON.stringify(models), promptCount: prompts.length, promptsSnapshot: JSON.stringify(prompts.map((p) => ({ ...p, v: PROMPT_VERSION }))), estimatedCostUsd: quote.totalUsd, state: "RUNNING" };
    const run = inline ? await prisma.seoAiVisibilityRun.create({ data: create }) : await prisma.$transaction(async tx => {
      const { enqueueInTransaction } = await import("../operations/queue");
      const activeKey = `${siteId}:AI_VISIBILITY`;
      if (await tx.seoCollectionJob.findUnique({ where: { activeKey } })) throw runRunningError();
      const created = await tx.seoAiVisibilityRun.create({ data: create });
      await enqueueInTransaction(tx, { siteId, kind: "AI_VISIBILITY", payload: { runId: created.id }, reservation: { pool: "AI", usd: quote.totalUsd, remainingUsd: remaining ?? 0 } });
      return created;
    });
    if (inline) launch(d, site, run.id, prompts, models, competitors);
    return toRunDto(run);
  } finally {
    registry.starting.delete(siteId); // `active` a pris le relais si le relevé est parti
  }
}

/**
 * Reprend un relevé interrompu ou en échec : seuls les couples non obtenus sont rejoués.
 * Même verrou que `startRun` : deux reprises, ou une reprise et un lancement simultanés, ne passent jamais ensemble.
 */
export async function resumeRun(siteId: string, runId: string, deps: VisibilityDeps = {}): Promise<VisibilityRunDto> {
  const d = resolve(deps);
  const site = await loadVisibilitySite(siteId, { write: true });
  if (siteHasActiveRun(siteId)) {
    // Refus sans verrou ; un relevé inconnu (ou d'un autre site) reste un 404, comme avant.
    const exists = await prisma.seoAiVisibilityRun.findFirst({ where: { id: runId, siteId }, select: { id: true } });
    if (!exists) throw notFound("Relevé");
    throw runRunningError();
  }
  lockRunSite(siteId); // même tâche synchrone que le contrôle ci-dessus : aucun autre appel ne s'intercale
  try {
    const run = await prisma.seoAiVisibilityRun.findFirst({ where: { id: runId, siteId } });
    if (!run) throw notFound("Relevé");
    const dto = await toRunDto(run);
    if (!dto.resumable) throw new VisibilityHttpError(409, "Ce relevé est terminé : il n'y a rien à reprendre.", "run_done");
    const state = d.getAiState();
    if (!state.configured) throw new VisibilityHttpError(503, state.message ?? "L'IA n'est pas configurée.", "not_configured");
    const remaining = await d.remainingUsd().catch(() => 0);
    if (remaining <= 0) {
      throw new VisibilityHttpError(402, "Le plafond mensuel d'IA est atteint. Relevez le plafond dans Paramètres › IA, puis reprenez le relevé.", "cap_reached");
    }
    const snapshot = parseSnapshot(run.promptsSnapshot);
    const models = parseJsonArray(run.models, isModelId);
    const competitors = await loadCompetitors(siteId);
    const inline = deps.inline || Boolean(deps.search);
    const data = { state: "RUNNING", error: null, finishedAt: null };
    const updated = inline ? await prisma.seoAiVisibilityRun.update({ where: { id: run.id }, data }) : await prisma.$transaction(async tx => {
      const { enqueueInTransaction } = await import("../operations/queue");
      if (await tx.seoCollectionJob.findUnique({ where: { activeKey: `${siteId}:AI_VISIBILITY` } })) throw runRunningError();
      await enqueueInTransaction(tx, { siteId, kind: "AI_VISIBILITY", payload: { runId }, reservation: { pool: "AI", usd: dto.resumeEstimateUsd ?? 0, remainingUsd: remaining } });
      return tx.seoAiVisibilityRun.update({ where: { id: run.id }, data });
    });
    if (inline) launch(d, site, run.id, snapshot, models, competitors);
    return toRunDto(updated);
  } finally {
    registry.starting.delete(siteId); // toutes les sorties (404, 409, 503, 402, erreur de base) libèrent le verrou
  }
}

/** Attente maximale de l'arrêt effectif après une annulation (l'appel au modèle reçoit le signal et s'interrompt aussitôt). */
const CANCEL_WAIT_MS = 5_000;

/**
 * Annule l'exécution en cours d'un relevé dans ce processus : le signal interrompt l'appel au modèle en cours, le relevé passe
 * STOPPED (reprenable, réponses obtenues conservées). 404 : relevé inconnu ou d'un autre site. 409 `run_not_running` :
 * aucune exécution de ce relevé dans ce processus (terminé, ou orphelin après un redémarrage : il est déjà arrêté).
 * Permis sur un site archivé : arrêter une dépense n'est pas une modification.
 */
export async function cancelRun(siteId: string, runId: string): Promise<VisibilityRunDto> {
  await loadVisibilitySite(siteId);
  const run = await prisma.seoAiVisibilityRun.findFirst({ where: { id: runId, siteId }, select: { id: true } });
  if (!run) throw notFound("Relevé");
  const entry = registry.active.get(runId);
  if (!entry || entry.siteId !== siteId) {
    const runningJob = await prisma.seoCollectionJob.updateMany({ where: { siteId, kind: "AI_VISIBILITY", status: "RUNNING", payload: { contains: runId } }, data: { stage: "CANCEL_REQUESTED" } });
    const cancelled = await prisma.seoCollectionJob.updateMany({ where: { siteId, kind: "AI_VISIBILITY", status: { in: ["QUEUED", "WAITING"] }, payload: { contains: runId } },
      data: { status: "CANCELLED", stage: "CANCELLED", activeKey: null, leaseToken: null, leaseUntil: null, finishedAt: new Date() } });
    if (cancelled.count || runningJob.count) {
      const stopped = await prisma.seoAiVisibilityRun.update({ where: { id: runId }, data: { state: "STOPPED", finishedAt: new Date(), error: CANCEL_MESSAGE } });
      return toRunDto(stopped);
    }
    throw new VisibilityHttpError(409, "Ce relevé n'est pas en cours : il n'y a rien à annuler.", "run_not_running");
  }
  entry.controller.abort();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([entry.promise, new Promise<void>((r) => (timer = setTimeout(r, CANCEL_WAIT_MS)))]);
  } finally {
    clearTimeout(timer);
  }
  const fresh = await prisma.seoAiVisibilityRun.findFirst({ where: { id: runId, siteId } });
  if (!fresh) throw notFound("Relevé");
  return toRunDto(fresh);
}

/** Called only by the persistent queue owner. A restarted worker reuses successful pairs. */
export async function processDurableVisibilityRun(siteId: string, runId: string, signal: AbortSignal, lease: { id: string; leaseToken: string | null }, deps: VisibilityDeps = {}): Promise<void> {
  const site = await loadVisibilitySite(siteId, { write: true });
  const run = await prisma.seoAiVisibilityRun.findFirstOrThrow({ where: { id: runId, siteId } });
  if (run.state === "DONE") return;
  const models = parseJsonArray(run.models, isModelId);
  const snapshot = parseSnapshot(run.promptsSnapshot);
  if (!snapshot.length || !models.length) throw new Error("Le relevé ne contient aucune invite comparable.");
  const job = await prisma.seoCollectionJob.findUniqueOrThrow({ where: { id: lease.id } });
  if (job.status !== "RUNNING" || job.leaseToken !== lease.leaseToken) throw new Error("Bail perdu");
  const savedPayload = JSON.parse(job.payload) as { pendingPair?: string };
  const store = createStore(runId, snapshot);
  if (savedPayload.pendingPair && !(await store.doneKeys()).has(savedPayload.pendingPair)) {
    await prisma.seoCollectionJob.updateMany({ where: { id: lease.id, leaseToken: lease.leaseToken }, data: { stage: "AMBIGUOUS" } });
    await prisma.seoAiVisibilityRun.update({ where: { id: runId }, data: { state: "STOPPED", error: "Un appel API a été interrompu sans confirmation. Vérifiez sa facturation avant de reprendre." } });
    throw new Error("Appel API ambigu.");
  }
  const d = resolve(deps);
  const cancellation = new AbortController();
  const activeSignal = AbortSignal.any([signal, cancellation.signal]);
  let ambiguous = false;
  const poll = setInterval(() => {
    void prisma.seoCollectionJob.findUnique({ where: { id: lease.id }, select: { status: true, stage: true, leaseToken: true } }).then(current => {
      if (!current || current.status !== "RUNNING" || current.leaseToken !== lease.leaseToken || current.stage === "CANCEL_REQUESTED") cancellation.abort();
    }).catch(() => cancellation.abort());
  }, 1000);
  if (job.stage === "CANCEL_REQUESTED") cancellation.abort();
  try {
    const report = await executeRun({ pairs: pairsOf(snapshot, models),
      site: { domain: site.domain, brandTerms: [site.name] }, competitors: await loadCompetitors(siteId), signal: activeSignal, remainingUsd: d.remainingUsd,
      search: async (pair, callSignal) => {
        callSignal?.throwIfAborted();
        const mark = await prisma.seoCollectionJob.updateMany({ where: { id: lease.id, leaseToken: lease.leaseToken, status: "RUNNING", stage: { not: "CANCEL_REQUESTED" } }, data: { stage: "DISPATCHING", payload: JSON.stringify({ runId, pendingPair: pairKey(pair) }) } });
        if (!mark.count) throw new AiError("aborted", "Bail perdu ou annulation demandée");
        try { return await d.search(pair, callSignal, siteId, { country: site.country, city: site.city }); }
        catch (error) {
          // Une absence de réponse ne constitue pas une preuve d'absence de facturation.
          if (!(error instanceof AiError) || (["network", "timeout", "server", "aborted"].includes(error.code) && !error.costUsd)) {
            ambiguous = true;
            await prisma.seoCollectionJob.updateMany({ where: { id: lease.id, leaseToken: lease.leaseToken, status: "RUNNING" }, data: { stage: "AMBIGUOUS" } });
            throw new AiError("aborted", "Appel API sans confirmation : reprise automatique suspendue");
          }
          throw error;
        }
      },
      store: { doneKeys: () => store.doneKeys(), saveResult: async result => {
        // Le résultat et le retrait de pendingPair sont indivisibles et réservés au détenteur du bail.
        await prisma.$transaction(async tx => {
          const current = await tx.seoCollectionJob.findUnique({ where: { id: lease.id } });
          if (!current || current.status !== "RUNNING" || current.leaseToken !== lease.leaseToken) throw new Error("Bail perdu");
          await createStore(runId, snapshot, tx).saveResult(result);
          await tx.seoCollectionJob.update({ where: { id: lease.id }, data: { stage: current.stage === "CANCEL_REQUESTED" ? "CANCEL_REQUESTED" : "REQUESTED", payload: JSON.stringify({ runId }) } });
        });
      } },
    });
    const current = await prisma.seoCollectionJob.findUniqueOrThrow({ where: { id: lease.id } });
    if (current.status !== "RUNNING" || current.leaseToken !== lease.leaseToken) throw new Error("Bail perdu");
    if (ambiguous || current.stage === "AMBIGUOUS") {
      await prisma.seoAiVisibilityRun.update({ where: { id: runId }, data: { state: "STOPPED", finishedAt: new Date(), error: "Appel API sans confirmation. Vérifiez sa facturation avant toute nouvelle demande." } });
      throw new Error("Appel API ambigu");
    }
    if (current.stage === "CANCEL_REQUESTED") {
      await prisma.seoCollectionJob.updateMany({ where: { id: lease.id, leaseToken: lease.leaseToken, status: "RUNNING" }, data: { status: "CANCELLED", stage: "CANCELLED", activeKey: null, leaseToken: null, leaseUntil: null, finishedAt: new Date() } });
      await prisma.seoAiVisibilityRun.update({ where: { id: runId }, data: { state: "STOPPED", error: CANCEL_MESSAGE, finishedAt: new Date() } });
      throw new Error("Collecte annulée");
    }
    await finishRun(runId, report, { cancelled: activeSignal.aborted });
    if (report.stopReason === "model_unavailable") {
      await prisma.seoCollectionJob.updateMany({ where: { id: lease.id, leaseToken: lease.leaseToken, status: "RUNNING" }, data: {
        status: "FAILED", stage: "MODEL_UNAVAILABLE", error: report.message ?? "Modèle refusé définitivement (HTTP 404).",
        activeKey: null, leaseToken: null, leaseUntil: null, finishedAt: new Date(),
      } });
      throw new Error("Relevé partiel : modèle indisponible définitivement.");
    }
    const row = await prisma.seoAiVisibilityRun.findUniqueOrThrow({ where: { id: runId } });
    if (row.state !== "DONE") throw new Error("Le relevé est incomplet.");
  } finally { clearInterval(poll); }
}

// ─────────────────────────────────────────────────────────────
// Export CSV
// ─────────────────────────────────────────────────────────────

/** CSV des réponses d'un relevé (`runId`) ou, à défaut, du dernier relevé qui en a. */
export async function buildExport(siteId: string, runId?: string): Promise<{ csv: string; filename: string; truncated: boolean }> {
  const site = await loadVisibilitySite(siteId);
  let run: { id: string; startedAt: Date } | null;
  if (runId) {
    run = await prisma.seoAiVisibilityRun.findFirst({ where: { id: runId, siteId }, select: { id: true, startedAt: true } });
    if (!run) throw notFound("Relevé");
  } else {
    run = await prisma.seoAiVisibilityRun.findFirst({
      where: { siteId, results: { some: { state: "OK" } } },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { id: true, startedAt: true },
    });
  }
  const rows = run ? await prisma.seoAiVisibilityResult.findMany({ where: { runId: run.id }, orderBy: { id: "asc" } }) : [];
  const csvRows: VisibilityCsvRow[] = rows.map((r) => {
    const kind = kindOf(r.cited, r.mentioned);
    return {
      runDate: run!.startedAt.toISOString().slice(0, 10),
      prompt: r.promptText,
      model: r.model,
      state: r.state !== "OK" ? "failed" : kind === "none" ? "not_cited" : "cited",
      kind,
      sourceRank: r.sourceRank,
      competitors: parseJsonArray(r.competitors, isCompetitor).map((c) => c.domain),
      sources: parseJsonArray(r.sources, isSource).map((s) => s.url),
      excerpt: r.excerpt ?? "",
    };
  });
  const { csv, truncated } = buildVisibilityCsv({ siteDomain: site.domain, rows: csvRows });
  return { csv, truncated, filename: visibilityCsvFilename(site.domain, run?.startedAt ?? new Date()) };
}
