/**
 * Score d'originalité d'un texte de rédaction : aperçu, devis et lancement d'un relevé.
 *
 * Toutes les dépendances externes (moteur, base, SERP, lecture des pages, horloge) sont injectables : les tests n'ouvrent
 * ni réseau ni base. Journal : jamais de texte du document, d'URL de clé ni de secret.
 *
 * Ordre des contrôles de `runOriginality` : 404 (site, document) -> 409 (site archivé, relevé déjà en cours) -> 400 (montant
 * invalide, texte vide) -> 503 / 402 / 409 `cost_changed` (devis) -> rassemblement des sources -> calcul -> enregistrement.
 * Le verrou du texte est posé juste après le contrôle d'archivage et libéré dans un `finally` couvrant tout le reste.
 */
import { DEFAULT_MONTHLY_CAP_USD, roundUsd } from "@/lib/dataforseo/config";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { monthKey } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger } from "@/lib/dataforseo/spend-prisma";
import { HttpError } from "@/lib/http";
import { getDocument } from "@/lib/seo/writing/documents";
import { readCompetitorPages, type ReadPage } from "@/lib/seo/writing/page-reader";
import { loadSite, type WritingSite } from "@/lib/seo/writing/route-kit";
import type { SerpTop10Deps, SerpTopRow } from "@/lib/seo/writing/serp-top10";
import { htmlToText, type WritingDocumentDto } from "@/lib/seo/writing/types";
import { defaultCompute } from "./compute";
import { OriginalityHttpError } from "./errors";
import { contentHashOfHtml } from "./fingerprint";
import { acquireDocumentLock } from "./lock";
import type { ComputeOriginality, OriginalityStore, SiteTextLoader, SiteTextRow, StoredRun } from "./ports";
import { buildOriginalityQuote, checkOriginalityQuote, type OriginalityBlock, type OriginalityQuoteInfo } from "./quote";
import { serializeReport, toOriginalityRun, toRunSummary } from "./run-mapper";
import type { OriginalityOverview, OriginalityQuoteView } from "./schemas";
import { fetchSerpRows, isSerpConfigured, peekSerpTop10 } from "./serp-source";
import { createPrismaSiteTextLoader, SITE_TEXT_FETCH_LIMIT } from "./site-texts";
import { assembleSources, competitorSources, excludeOwnRows, siteSources, type PreparedSource } from "./sources";
import { createPrismaOriginalityStore } from "./store";
import { MAX_HISTORY, type OriginalityRun } from "./types";

export interface OriginalityDeps {
  compute?: ComputeOriginality;
  store?: OriginalityStore;
  loadSiteTexts?: SiteTextLoader;
  loadSite?: (siteId: string) => Promise<WritingSite>;
  loadDocument?: (siteId: string, docId: string) => Promise<WritingDocumentDto>;
  /** Transport, compteur, cache, environnement, plafond mensuel et horloge du relevé SERP. */
  serp?: SerpTop10Deps;
  readPages?: (urls: string[]) => Promise<{ pages: ReadPage[]; failures: { url: string; reason: string }[] }>;
  now?: () => Date;
}

export type { OriginalityOverview, OriginalityQuoteView };

const NO_LOCATION_MESSAGE = "Indiquez le pays du document (ou du site) pour relever les résultats de Google.";

const resolve = (deps: OriginalityDeps) => ({
  compute: deps.compute ?? defaultCompute,
  store: deps.store ?? createPrismaOriginalityStore(),
  loadSiteTexts: deps.loadSiteTexts ?? createPrismaSiteTextLoader(),
  loadSite: deps.loadSite ?? loadSite,
  loadDocument: deps.loadDocument ?? getDocument,
  readPages: deps.readPages ?? ((urls: string[]) => readCompetitorPages(urls)),
  serp: deps.serp ?? {},
  now: deps.now ?? deps.serp?.now ?? (() => new Date()),
});

type Resolved = ReturnType<typeof resolve>;

/** Site puis document (404), le document devant appartenir au site. */
async function loadSubject(siteId: string, docId: string, d: Resolved) {
  const site = await d.loadSite(siteId);
  const doc = await d.loadDocument(siteId, docId);
  return { site, doc };
}

/** Reste du plafond mensuel DataForSEO ; null si le compteur est illisible. */
async function remainingCapUsd(d: Resolved): Promise<number | null> {
  try {
    const ledger = d.serp.ledger ?? createPrismaSpendLedger();
    const cap = d.serp.monthlyCapUsd ?? DEFAULT_MONTHLY_CAP_USD;
    const spent = roundUsd(await ledger.monthSpentUsd(monthKey(d.now())));
    return roundUsd(Math.max(0, cap - spent));
  } catch {
    return null;
  }
}

interface Context {
  quote: OriginalityQuoteInfo;
  remainingUsd: number | null;
  /** Relevé SERP frais en cache (lignes brutes), null sinon. */
  cachedRows: SerpTopRow[] | null;
  siteTexts: SiteTextRow[];
  /** Vrai si l'absence de concurrents vient du mot-clé ou du pays manquants. */
  locationMissing: boolean;
  locationCode: number | null;
}

/** Devis et éléments qui le fondent : lecture seule (cache SERP sans réseau, textes du site, plafond restant). */
async function buildContext(site: WritingSite, doc: WritingDocumentDto, d: Resolved): Promise<Context> {
  const locationCode = doc.locationCode ?? locationCodeForCountry(site.country) ?? null;
  const keyword = (doc.keyword ?? "").trim();

  let cachedRows: SerpTopRow[] | null = null;
  if (keyword && locationCode !== null) {
    const hit = await peekSerpTop10(
      { keyword, locationCode, languageCode: doc.languageCode },
      { cache: d.serp.cache, now: d.now },
    );
    if (hit) cachedRows = hit.rows;
  }
  const canSearch = Boolean(keyword) && locationCode !== null;
  const siteTexts = await d.loadSiteTexts(site.id, doc.id, SITE_TEXT_FETCH_LIMIT);
  const quote = buildOriginalityQuote({
    serpCachedRows: cachedRows ? excludeOwnRows(cachedRows, site.domain, doc.sourceUrl).length : null,
    // Sans mot-clé ou sans pays, aucun relevé direct n'est possible.
    serpConfigured: canSearch && isSerpConfigured({ transport: d.serp.transport, env: d.serp.env }),
    siteDocuments: siteSources(siteTexts).length,
  });
  const locationMissing = !canSearch && quote.mode === "site_only";
  return {
    quote: locationMissing ? { ...quote, message: NO_LOCATION_MESSAGE } : quote,
    remainingUsd: await remainingCapUsd(d),
    cachedRows,
    siteTexts,
    locationMissing,
    locationCode,
  };
}

/** Dernier relevé lisible (avec `stale`) et historique. Aucune dépense, aucun effet de bord. */
export async function getOriginalityOverview(siteId: string, docId: string, deps: OriginalityDeps = {}): Promise<OriginalityOverview> {
  const d = resolve(deps);
  const { doc } = await loadSubject(siteId, docId, d);
  const hash = contentHashOfHtml(doc.content);
  const rows = await d.store.listRuns(docId, MAX_HISTORY);
  let latest: OriginalityRun | null = null;
  for (const row of rows) {
    latest = toOriginalityRun(row, hash);
    if (latest) break;
  }
  const history = rows.flatMap((row) => {
    const summary = toRunSummary(row, hash);
    return summary ? [summary] : [];
  });
  return { latest, history };
}

/** Devis du relevé et obstacle éventuel (`block`). Lecture seule : un site archivé ou un texte vide n'est pas une erreur ici. */
export async function getOriginalityQuote(siteId: string, docId: string, deps: OriginalityDeps = {}): Promise<OriginalityQuoteView> {
  const d = resolve(deps);
  const { site, doc } = await loadSubject(siteId, docId, d);
  const ctx = await buildContext(site, doc, d);
  // Même réponse que le POST : sans mot-clé ni pays et sans autre texte du site, ce n'est pas un problème de configuration.
  const block: OriginalityBlock | null =
    ctx.locationMissing && ctx.quote.siteDocuments === 0
      ? { code: "no_location", status: 400, message: NO_LOCATION_MESSAGE }
      : checkOriginalityQuote({ quote: ctx.quote, remainingUsd: ctx.remainingUsd });
  return { ...ctx.quote, block: block ? { code: block.code, message: block.message, status: block.status } : null };
}

function blockToError(block: OriginalityBlock, quote?: OriginalityQuoteInfo): OriginalityHttpError {
  // `cost_changed` renvoie le devis à jour pour que l'écran l'affiche sans nouvel appel.
  const extra = block.code === "cost_changed" && quote ? { quote } : {};
  return new OriginalityHttpError(block.status, block.message, block.code, extra);
}

/** Lance un relevé d'originalité du texte. `maxCostUsd` : le devis que l'utilisateur a confirmé. */
export async function runOriginality(
  siteId: string,
  docId: string,
  input: { maxCostUsd?: number; readInput?: () => Promise<{ maxCostUsd?: number }> },
  deps: OriginalityDeps = {},
): Promise<OriginalityRun> {
  const d = resolve(deps);
  // 1. 404
  const { site, doc } = await loadSubject(siteId, docId, d);
  // 2. 409 : site archivé, puis verrou (aucun `await` entre le contrôle et la pose)
  if (site.archivedAt) {
    throw new OriginalityHttpError(409, "Ce site est archivé : cette action payante n'est plus possible.", "site_archived");
  }
  const release = acquireDocumentLock(doc.id);
  try {
    // 3. 400
    // `readInput` : la route lit le corps ici, après les contrôles 404 et 409 (une erreur de corps est un 400).
    const maxCostUsd = input.readInput ? (await input.readInput()).maxCostUsd : input.maxCostUsd;
    if (maxCostUsd !== undefined && (!Number.isFinite(maxCostUsd) || maxCostUsd < 0)) {
      throw new HttpError(400, "Le montant maximal confirmé est invalide.");
    }
    const text = htmlToText(doc.content);
    if (!text.trim()) {
      throw new OriginalityHttpError(400, "Le texte est vide : rédigez-le avant d'analyser son originalité.", "no_text");
    }

    // 4. 503, 402, 409 cost_changed
    const ctx = await buildContext(site, doc, d);
    if (ctx.locationMissing && ctx.quote.siteDocuments === 0) {
      throw new OriginalityHttpError(400, NO_LOCATION_MESSAGE, "no_location");
    }
    const block = checkOriginalityQuote({ quote: ctx.quote, remainingUsd: ctx.remainingUsd, maxCostUsd });
    if (block) throw blockToError(block, ctx.quote);

    // 5. Rassemblement des sources
    const failures: { url: string; reason: string }[] = [];
    let competitors: PreparedSource[] = [];
    let costUsd = 0;
    let fromCache = false;
    if (ctx.quote.mode === "full") {
      let rows: SerpTopRow[] = [];
      if (ctx.cachedRows) {
        rows = ctx.cachedRows;
        fromCache = true;
      } else if (ctx.locationCode !== null) {
        const serp = await fetchSerpRows(
          { keyword: doc.keyword, locationCode: ctx.locationCode, languageCode: doc.languageCode },
          { ...d.serp, now: d.now },
        );
        rows = serp.rows;
        fromCache = serp.fromCache;
        costUsd = serp.fromCache ? 0 : serp.costUsd;
      }
      const foreign = excludeOwnRows(rows, site.domain, doc.sourceUrl);
      const read = foreign.length > 0 ? await d.readPages(foreign.map((r) => r.url)) : { pages: [], failures: [] };
      competitors = competitorSources(read.pages, foreign, { ownDomain: site.domain, ownUrl: doc.sourceUrl });
      failures.push(...read.failures.map((f) => ({ url: f.url, reason: f.reason })));
    } else if (ctx.quote.message) {
      failures.push({ url: "", reason: ctx.quote.message });
    }
    const sources = assembleSources(competitors, siteSources(ctx.siteTexts));

    // 6. Calcul (si le moteur échoue, rien n'est enregistré)
    const report = d.compute({ text, sources });
    report.failures = [...report.failures, ...failures];

    // 7. Enregistrement
    const hash = contentHashOfHtml(doc.content);
    const data = {
      documentId: doc.id,
      contentHash: hash,
      score: report.score,
      level: report.level,
      costUsd,
      fromCache,
      report: serializeReport(report),
    };
    let stored: StoredRun;
    try {
      // Ajout et purge dans une même transaction : jamais plus de 10 relevés visibles.
      stored = await d.store.createRunAndPrune(data, MAX_HISTORY);
    } catch {
      // La purge ne doit jamais faire perdre un relevé (la dépense est faite) : on l'enregistre seul, la purge sera rattrapée.
      stored = await d.store.createRun(data);
      await d.store.pruneRuns(doc.id, MAX_HISTORY).catch(() => undefined); // rattrapage au lancement suivant
    }
    const run = toOriginalityRun(stored, hash);
    if (!run) throw new Error("Le relevé d'originalité enregistré est illisible.");
    return run;
  } finally {
    release();
  }
}
