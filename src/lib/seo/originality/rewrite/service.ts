/**
 * Réécriture anti-reprise des passages repris d'un texte : devis (sans appel IA) et exécution.
 *
 * Ordre des contrôles : 404 (site, document) -> lecture du corps (400) -> 404 relevé -> 409 (site archivé) -> 409 `run_stale`
 * -> 400 (indices, plages, montant) -> 503 (IA non configurée) -> 402 (plafond) -> 409 `cost_changed` (exécution seulement).
 * Rien n'est stocké côté serveur. Journal : jamais de texte du document ni de secret. Les erreurs du client IA remontent
 * telles quelles (la route les traduit en HTTP).
 */
import { roundUsd } from "@/lib/dataforseo/config";
import { HttpError, notFound } from "@/lib/http";
import { getAiSpend } from "@/lib/seo/ai/spend";
import { assertAiConfigured, defaultAiPort, type AiPort } from "@/lib/seo/writing/ai-port";
import { getDocument } from "@/lib/seo/writing/documents";
import { getSiteProfile } from "@/lib/seo/writing/profile";
import { loadSite, type WritingSite } from "@/lib/seo/writing/route-kit";
import { htmlToText, toneLabel, type SiteWritingProfile, type WritingDocumentDto } from "@/lib/seo/writing/types";
import { contentHashOfHtml } from "../fingerprint";
import type { OriginalityStore } from "../ports";
import { toOriginalityRun } from "../run-mapper";
import { createPrismaOriginalityStore } from "../store";
import { MAX_HISTORY, REWRITE_MAX_PASSAGES, REWRITE_USAGE, type OriginalityRun, type RewriteProposal, type RewriteQuoteView, type RewriteResult } from "../types";
import { assessRewrite, buildNote, cleanRewrite } from "./check";
import { RewriteHttpError } from "./errors";
import {
  REWRITE_SCHEMA_NAME,
  buildRewriteRequest,
  buildRewriteRequests,
  contextAround,
  rewriteAiSchema,
  type RewritePromptInput,
  type RewritePromptPassage,
  type RewriteRetryInfo,
} from "./prompt";
import { buildRewriteQuote, checkRewriteBudget, checkRewriteCost } from "./quote";
import type { RewriteBody } from "./schemas";

export interface RewriteDeps {
  ai?: AiPort;
  store?: OriginalityStore;
  loadSite?: (siteId: string) => Promise<WritingSite>;
  loadDocument?: (siteId: string, docId: string) => Promise<WritingDocumentDto>;
  loadProfile?: (siteId: string) => Promise<SiteWritingProfile | null>;
  getRemainingUsd?: () => Promise<number>;
}

const MAX_CONFIRMED_COST_USD = 10;

const resolve = (deps: RewriteDeps) => ({
  ai: deps.ai ?? defaultAiPort,
  store: deps.store ?? createPrismaOriginalityStore(),
  loadSite: deps.loadSite ?? loadSite,
  loadDocument: deps.loadDocument ?? getDocument,
  loadProfile: deps.loadProfile ?? getSiteProfile,
  getRemainingUsd: deps.getRemainingUsd ?? (async () => (await getAiSpend()).remainingUsd),
});
type Resolved = ReturnType<typeof resolve>;

interface Selected {
  index: number;
  start: number;
  end: number;
  original: string;
  excerpt: string;
  sourceLabel: string;
  before: string;
  after: string;
}

/** Indices choisis : entiers uniques, dans les bornes du relevé, de 1 à REWRITE_MAX_PASSAGES. */
function parseSelection(raw: unknown[], passageCount: number): number[] {
  if (raw.length === 0) throw new HttpError(400, "Choisissez au moins un passage à réécrire.");
  if (raw.length > REWRITE_MAX_PASSAGES) {
    throw new HttpError(400, `Vous pouvez réécrire ${REWRITE_MAX_PASSAGES} passages au plus à la fois.`);
  }
  const seen = new Set<number>();
  for (const value of raw) {
    if (typeof value !== "number" || !Number.isInteger(value)) {
      throw new HttpError(400, "Les passages à réécrire doivent être désignés par des numéros entiers.");
    }
    if (value < 0 || value >= passageCount) {
      throw new HttpError(400, `Le passage ${value} n'existe pas dans ce relevé.`);
    }
    if (seen.has(value)) throw new HttpError(400, `Le passage ${value} est indiqué plusieurs fois.`);
    seen.add(value);
  }
  return [...seen];
}

interface Prepared {
  d: Resolved;
  site: WritingSite;
  doc: WritingDocumentDto;
  profile: SiteWritingProfile | null;
  selected: Selected[];
  promptBase: Omit<RewritePromptInput, "retry">;
  quote: RewriteQuoteView;
  maxCostUsd: number | undefined;
}

/** Contrôles 1 à 7 et devis. `requireMaxCost` : exécution (montant confirmé obligatoire). */
async function prepare(siteId: string, docId: string, readBody: () => Promise<RewriteBody>, deps: RewriteDeps, requireMaxCost: boolean): Promise<Prepared> {
  const d = resolve(deps);
  // 1. 404
  const site = await d.loadSite(siteId);
  const doc = await d.loadDocument(siteId, docId);
  // 2. corps (400) puis relevé (404)
  const body = await readBody();
  const rows = await d.store.listRuns(docId, MAX_HISTORY);
  const hash = contentHashOfHtml(doc.content);
  const row = rows.find((r) => r.id === body.runId);
  const run: OriginalityRun | null = row ? toOriginalityRun(row, hash) : null;
  if (!run) throw notFound("Relevé");
  // 3. 409 site archivé
  if (site.archivedAt) throw new HttpError(409, "Ce site est archivé : cette action payante n'est plus possible.");
  // 4. 409 relevé périmé
  if (run.stale) {
    throw new RewriteHttpError(409, "Le texte a changé depuis le relevé : relancez l'analyse avant de réécrire ses passages.", "run_stale");
  }
  // 5. 400 indices, plages, montant
  const text = htmlToText(doc.content);
  const indexes = parseSelection(body.passageIndexes, run.report.passages.length);
  const selected: Selected[] = indexes.map((index) => {
    const passage = run.report.passages[index];
    if (!(passage.start >= 0 && passage.start < passage.end && passage.end <= text.length)) {
      throw new HttpError(400, `Le passage ${index} ne correspond plus au texte : relancez l'analyse.`);
    }
    const original = text.slice(passage.start, passage.end);
    if (!original.trim()) throw new HttpError(400, `Le passage ${index} est vide : relancez l'analyse.`);
    const context = contextAround(text, passage.start, passage.end);
    return {
      index,
      start: passage.start,
      end: passage.end,
      original,
      excerpt: passage.excerpt,
      sourceLabel: run.report.sources.find((s) => s.id === passage.sourceId)?.label ?? "Source",
      before: context.before,
      after: context.after,
    };
  });
  let maxCostUsd: number | undefined;
  if (requireMaxCost) {
    const raw = body.maxCostUsd;
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > MAX_CONFIRMED_COST_USD) {
      throw new HttpError(400, "Le montant maximal confirmé est invalide.");
    }
    maxCostUsd = raw;
  }
  // 6. 503
  assertAiConfigured(d.ai);
  // 7. 402
  const profile = await d.loadProfile(siteId);
  const promptBase: Omit<RewritePromptInput, "retry"> = {
    keyword: doc.keyword ?? "",
    tone: toneLabel(doc.brief?.tone ?? profile?.tone ?? 3),
    site: { id: site.id, name: site.name, domain: site.domain },
    profile,
    passages: selected.map<RewritePromptPassage>((s) => ({ index: s.index, original: s.original, excerpt: s.excerpt, before: s.before, after: s.after })),
  };
  const requests = buildRewriteRequests(promptBase);
  const quote = buildRewriteQuote({ request: { passages: selected.length, ...requests }, model: d.ai.getAiState().model });
  checkRewriteBudget({ estimatedUsd: quote.estimatedCostUsd, remainingUsd: await d.getRemainingUsd() });
  return { d, site, doc, profile, selected, promptBase, quote, maxCostUsd };
}

/** Devis de la réécriture des passages choisis. Aucun appel IA. */
export async function quoteRewrite(siteId: string, docId: string, readBody: () => Promise<RewriteBody>, deps: RewriteDeps = {}): Promise<RewriteQuoteView> {
  const { quote } = await prepare(siteId, docId, readBody, deps, false);
  return quote;
}

/** Texte renvoyé par l'IA pour chaque indice demandé ; un indice absent, vide ou dupliqué n'a pas de texte. */
function collectTexts(data: { rewrites: Array<{ index: number; text: string }> }, wanted: Set<number>): Map<number, string> {
  const counts = new Map<number, number>();
  const texts = new Map<number, string>();
  for (const item of data.rewrites) {
    if (!wanted.has(item.index)) continue;
    counts.set(item.index, (counts.get(item.index) ?? 0) + 1);
    texts.set(item.index, item.text);
  }
  for (const [index, n] of counts) if (n > 1) texts.delete(index);
  return texts;
}

/** Propose une réécriture des passages choisis : un appel IA, contrôle serveur, au plus une retentative groupée. */
export async function runRewrite(siteId: string, docId: string, readBody: () => Promise<RewriteBody>, deps: RewriteDeps = {}): Promise<RewriteResult> {
  const { d, site, doc, selected, promptBase, quote, maxCostUsd } = await prepare(siteId, docId, readBody, deps, true);
  // 8. 409 coût changé
  checkRewriteCost({ estimatedUsd: quote.estimatedCostUsd, maxCostUsd: maxCostUsd as number, quote });

  let costUsd = 0;
  const call = async (request: ReturnType<typeof buildRewriteRequest>, wanted: Set<number>) => {
    const result = await d.ai.aiComplete({
      usage: REWRITE_USAGE,
      system: request.system,
      user: request.user,
      effort: "low",
      maxOutputTokens: request.maxOutputTokens,
      schemaName: REWRITE_SCHEMA_NAME,
      schema: rewriteAiSchema,
      siteId: site.id,
      documentId: doc.id,
    });
    costUsd += result.usage.costUsd;
    return collectTexts(result.data, wanted);
  };

  const byIndex = new Map(selected.map((s) => [s.index, s]));
  const assess = (s: Selected, text: string) =>
    assessRewrite({ rewritten: text, original: s.original, excerpt: s.excerpt, sourceLabel: s.sourceLabel, keyword: doc.keyword ?? "" });

  // Appel initial
  const current = new Map<number, string>();
  const first = await call(buildRewriteRequest(promptBase), new Set(byIndex.keys()));
  for (const s of selected) current.set(s.index, cleanRewrite(first.get(s.index) ?? ""));

  // Retentative unique pour les propositions refusées
  const retry: Record<number, RewriteRetryInfo> = {};
  for (const s of selected) {
    const text = current.get(s.index) as string;
    const result = assess(s, text);
    if (result.reasons.length) retry[s.index] = { previous: text, reasons: result.reasons };
  }
  const retryIndexes = Object.keys(retry).map(Number);
  if (retryIndexes.length > 0) {
    const second = await call(buildRewriteRequest({ ...promptBase, retry }), new Set(retryIndexes));
    for (const index of retryIndexes) {
      const text = cleanRewrite(second.get(index) ?? "");
      if (text) current.set(index, text);
    }
  }

  const proposals: RewriteProposal[] = [];
  for (const s of selected) {
    const rewritten = current.get(s.index) as string;
    if (!rewritten) continue;
    proposals.push({
      passageIndex: s.index,
      start: s.start,
      end: s.end,
      original: s.original,
      rewritten,
      stillCopied: assess(s, rewritten).copied,
      note: buildNote({ keyword: doc.keyword ?? "", original: s.original, rewritten }),
    });
  }
  proposals.sort((a, b) => a.passageIndex - b.passageIndex);
  return { proposals, costUsd: roundUsd(costUsd) };
}
