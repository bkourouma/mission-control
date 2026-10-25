/**
 * Originalité des pages publiées d'un site : lancement d'un scan en arrière-plan (lecture à débit limité des pages choisies,
 * puis notation de chacune contre les autres pages lues et les textes de l'éditeur), annulation, lecture des résultats.
 *
 * Sécurité : les pages ne sont lues que par `readSitePage` (garde SSRF, domaine du site) ; le texte d'une page est une donnée,
 * jamais écrit dans les journaux ; les messages d'erreur restent en français, sans secret ni trace.
 */
import { z } from "zod";
import { HttpError } from "@/lib/http";
import { defaultCompute } from "@/lib/seo/originality/compute";
import type { ComputeOriginality, SiteTextLoader } from "@/lib/seo/originality/ports";
import { createPrismaSiteTextLoader } from "@/lib/seo/originality/site-texts";
import type { ReadPage } from "@/lib/seo/writing/page-reader";
import { htmlToText } from "@/lib/seo/writing/types";
import { loadSite, type WritingSite } from "@/lib/seo/writing/route-kit";
import { PageScanHttpError } from "./errors";
import { acquireSiteScanLock, activeScanIds, isSiteScanLocked, registerActiveScan, requestScanCancel, type ActiveScanHandle } from "./lock";
import { itemFromRow, scanFromRow, type PageScanRow } from "./mapper";
import type { PageScore, PageSelection, SelectedPage, PageOriginalityResponse, TextEntry } from "./ports";
import { createPrefilter, type Prefilter } from "./prefilter";
import { createRateLimitedReader, type ReadOutcome } from "./reader";
import { scorePage } from "./scoring";
import { loadPageSelection } from "./select";
import { createPrismaPageScanStore, ORPHAN_SCAN_MESSAGE, type ItemLevelFilter, type ItemOrder, type ItemSort, type PageScanStore } from "./store";
import { PAGE_SCAN_MAX_SCANS, type PageDuplicate, type PageOriginalityScan } from "./types";

export const SITE_TEXTS_LIMIT = 200;
export const HISTORY_LIMIT = PAGE_SCAN_MAX_SCANS;
export const DEFAULT_ITEMS_LIMIT = 100;
const UNEXPECTED_FAILURE_MESSAGE = "L'analyse a échoué : une erreur inattendue est survenue.";
const NO_PAGES_MESSAGE = "Aucune page publiée à analyser : lancez d'abord un audit du site.";
const SCAN_NOT_FOUND_MESSAGE = "Analyse introuvable.";

export interface PageScanDeps {
  store?: PageScanStore;
  loadSite?: (siteId: string) => Promise<WritingSite>;
  loadSelection?: (site: WritingSite) => Promise<PageSelection>;
  readPage?: (url: string, domain: string) => Promise<ReadPage>;
  loadSiteTexts?: SiteTextLoader;
  compute?: ComputeOriginality;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  delayMs?: number;
  concurrency?: number;
  /** Préfiltre et notation : doubles possibles dans les tests. */
  createPrefilter?: (pool: TextEntry[]) => Prefilter;
  scorePage?: (target: TextEntry, sources: TextEntry[], twins: { url: string; title: string | null }[], compute?: ComputeOriginality) => PageScore;
}

const resolve = (deps: PageScanDeps) => ({
  store: deps.store ?? createPrismaPageScanStore(),
  loadSite: deps.loadSite ?? loadSite,
  loadSelection: deps.loadSelection ?? ((site: WritingSite) => loadPageSelection(site)),
  readPage: deps.readPage,
  loadSiteTexts: deps.loadSiteTexts ?? createPrismaSiteTextLoader(),
  compute: deps.compute ?? defaultCompute,
  now: deps.now ?? (() => new Date()),
  sleep: deps.sleep,
  delayMs: deps.delayMs,
  concurrency: deps.concurrency,
  createPrefilter: deps.createPrefilter ?? createPrefilter,
  scorePage: deps.scorePage ?? scorePage,
});
type Resolved = ReturnType<typeof resolve>;

/** Les scans RUNNING de la base absents du registre de ce processus sont des orphelins (redémarrage) : ils passent en FAILED. */
async function reconcileOrphans(siteId: string, d: Resolved): Promise<void> {
  // Un scan est en démarrage ou en cours ici : il est la seule analyse possible et n'est pas encore (ou plus) inscrit.
  if (isSiteScanLocked(siteId)) return;
  await d.store.failOrphans(siteId, activeScanIds(siteId), ORPHAN_SCAN_MESSAGE, d.now());
}

/* ------------------------------ Lancement ------------------------------ */

export async function startPageScan(siteId: string, deps: PageScanDeps = {}): Promise<{ scan: PageOriginalityScan; completion: Promise<void> }> {
  const d = resolve(deps);
  const site = await d.loadSite(siteId);
  if (site.archivedAt) throw new PageScanHttpError(409, "Ce site est archivé : cette action n'est plus possible.", "site_archived");
  await reconcileOrphans(site.id, d);

  const release = acquireSiteScanLock(site.id);
  let row: PageScanRow;
  let selection: PageSelection;
  let handle: ActiveScanHandle;
  try {
    selection = await d.loadSelection(site);
    if (selection.pages.length === 0) throw new PageScanHttpError(409, NO_PAGES_MESSAGE, "no_pages");
    row = await d.store.createScan({ siteId: site.id, origin: selection.origin, pagesPlanned: selection.pages.length, startedAt: d.now() });
    handle = registerActiveScan(row.id, site.id);
  } catch (err) {
    release();
    throw err;
  }
  try {
    await d.store.pruneScans(site.id, PAGE_SCAN_MAX_SCANS);
  } catch {
    // La rétention n'est pas critique : le prochain lancement purgera.
    console.error("[page-originality] purge des anciennes analyses impossible");
  }

  const completion = runScan(row.id, site, selection, handle, d).finally(() => {
    handle.release();
    release();
  });
  return { scan: scanFromRow(row), completion };
}

/* ------------------------------ Arrière-plan ------------------------------ */

const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

const rawDuplicate = (url: string, label: string, wordCount: number): PageDuplicate => ({
  kind: "PAGE",
  url,
  documentId: null,
  label,
  sharedWordCount: wordCount,
  ratio: 1,
});

/** Ne rejette jamais : toute erreur devient un statut FAILED (écriture conditionnelle). */
async function runScan(scanId: string, site: WritingSite, selection: PageSelection, handle: ActiveScanHandle, d: Resolved): Promise<void> {
  try {
    await execute(scanId, site, selection, handle, d);
  } catch (err) {
    console.error("[page-originality] échec inattendu de l'analyse", err instanceof Error ? err.name : "erreur");
    try {
      await d.store.updateScan(scanId, { status: "FAILED", error: UNEXPECTED_FAILURE_MESSAGE, finishedAt: d.now() }, "RUNNING");
    } catch {
      console.error("[page-originality] statut d'échec non enregistré");
    }
  }
}

async function addTwinItems(
  scanId: string,
  kept: SelectedPage,
  keptTitle: string,
  keptWordCount: number,
  fields: { score: number | null; level: string | null; readError: string | null; duplicates: PageDuplicate[] },
  d: Resolved,
): Promise<void> {
  for (const [i, twin] of kept.twins.entries()) {
    const others = kept.twins.filter((_, j) => j !== i);
    const duplicates =
      fields.readError !== null
        ? []
        : [
            rawDuplicate(kept.url, keptTitle, keptWordCount),
            ...others.map((o) => rawDuplicate(o.url, o.title ?? o.url, o.wordCount)),
          ];
    await d.store.createItem({
      scanId,
      url: twin.url,
      title: twin.title,
      wordCount: twin.wordCount,
      score: fields.score,
      level: fields.level,
      contentHash: kept.contentHash,
      duplicates: JSON.stringify(duplicates),
      readError: fields.readError,
    });
  }
}

async function execute(scanId: string, site: WritingSite, selection: PageSelection, handle: ActiveScanHandle, d: Resolved): Promise<void> {
  const canceled = () => handle.isCanceled();
  const reader = createRateLimitedReader({ readPage: d.readPage, delayMs: d.delayMs, concurrency: d.concurrency, sleep: d.sleep });
  const urls = selection.pages.map((p) => p.url);

  /* (1) Lecture. Les écritures sont mises en file pour garder une progression ordonnée. */
  let pagesRead = 0;
  let chain: Promise<void> = Promise.resolve();
  const onResult = (outcome: ReadOutcome): void => {
    chain = chain.then(async () => {
      if (canceled()) return;
      const page = selection.pages[outcome.index];
      if (!outcome.ok) {
        await d.store.createItem({
          scanId,
          url: page.url,
          title: page.title,
          wordCount: page.wordCount,
          score: null,
          level: null,
          contentHash: page.contentHash,
          duplicates: "[]",
          readError: outcome.error,
        });
        await addTwinItems(scanId, page, page.title ?? page.url, page.wordCount, { score: null, level: null, readError: outcome.error, duplicates: [] }, d);
      }
      pagesRead += 1;
      await d.store.updateScan(scanId, { pagesRead }, "RUNNING");
    });
    // Évite un rejet « non géré » avant le `await chain` ; l'erreur reste relevée par celui-ci.
    chain.catch(() => undefined);
  };
  const outcomes = await reader.readAll(urls, site.domain, { isCanceled: canceled, onResult });
  await chain;
  if (canceled()) return;

  /* (2) Textes de l'éditeur (sans eux si le chargement échoue), réservoir, préfiltre. */
  let documents: TextEntry[] = [];
  try {
    const rows = await d.loadSiteTexts(site.id, "", SITE_TEXTS_LIMIT);
    documents = rows
      .map((r) => ({ row: r, text: htmlToText(r.content) }))
      .filter((r) => r.text.trim().length > 0)
      .map(
        (r, i): TextEntry => ({ id: `d${i + 1}`, kind: "DOCUMENT", label: r.row.title, url: null, documentId: r.row.id, text: r.text }),
      );
  } catch {
    console.error("[page-originality] textes de l'éditeur indisponibles, analyse sans eux");
  }
  if (canceled()) return;

  const readOk = outcomes.filter((o): o is Extract<ReadOutcome, { ok: true }> => o.ok);
  const entries = readOk.map(
    (o, i): TextEntry => ({
      id: `p${i + 1}`,
      kind: "PAGE",
      label: o.page.title || selection.pages[o.index].title || o.url,
      url: o.url,
      documentId: null,
      text: o.page.text,
    }),
  );
  const prefilter = d.createPrefilter([...entries, ...documents]);

  /* (3) Notation page par page. */
  let pagesScored = 0;
  for (const [i, outcome] of readOk.entries()) {
    if (canceled()) return;
    const selected = selection.pages[outcome.index];
    const target = entries[i];
    const sources = prefilter.pick(target);
    const result = d.scorePage(target, sources, selected.twins.map((t) => ({ url: t.url, title: t.title })), d.compute);
    if (canceled()) return;
    const duplicates = JSON.stringify(result.duplicates);
    await d.store.createItem({
      scanId,
      url: selected.url,
      title: outcome.page.title || selected.title,
      wordCount: outcome.page.wordCount,
      score: result.score,
      level: result.level,
      contentHash: selected.contentHash,
      duplicates,
      readError: null,
    });
    await addTwinItems(scanId, selected, target.label, outcome.page.wordCount, { score: result.score, level: result.level, readError: null, duplicates: result.duplicates }, d);
    pagesScored += 1;
    await d.store.updateScan(scanId, { pagesScored }, "RUNNING");
    await yieldToEventLoop();
  }
  if (canceled()) return;

  /* (4) Fin. */
  await d.store.updateScan(scanId, { status: "DONE", finishedAt: d.now() }, "RUNNING");
}

/* ------------------------------ Annulation ------------------------------ */

export async function cancelPageScan(siteId: string, scanId: string, deps: PageScanDeps = {}): Promise<PageOriginalityScan> {
  const d = resolve(deps);
  const site = await d.loadSite(siteId);
  await reconcileOrphans(site.id, d);
  const row = await d.store.getScan(site.id, scanId);
  if (!row) throw new HttpError(404, SCAN_NOT_FOUND_MESSAGE);
  if (row.status !== "RUNNING") throw new PageScanHttpError(409, "Cette analyse est déjà terminée.", "scan_finished");
  requestScanCancel(scanId);
  const changed = await d.store.updateScan(scanId, { status: "CANCELED", finishedAt: d.now() }, "RUNNING");
  if (!changed) throw new PageScanHttpError(409, "Cette analyse est déjà terminée.", "scan_finished");
  const fresh = await d.store.getScan(site.id, scanId);
  return scanFromRow(fresh ?? { ...row, status: "CANCELED", finishedAt: d.now() });
}

/* ------------------------------ Lecture ------------------------------ */

const intParam = (name: string, min: number, max?: number) =>
  z.coerce
    .number({ error: `Le paramètre « ${name} » doit être un nombre entier.` })
    .int({ error: `Le paramètre « ${name} » doit être un nombre entier.` })
    .min(min, { error: `Le paramètre « ${name} » doit être supérieur ou égal à ${min}.` })
    .pipe(max === undefined ? z.number() : z.number().max(max, { error: `Le paramètre « ${name} » doit être inférieur ou égal à ${max}.` }));

export const pageListQuerySchema = z.object({
  sort: z.enum(["score", "words", "url"], { error: "Le paramètre « sort » doit valoir score, words ou url." }).optional(),
  order: z.enum(["asc", "desc"], { error: "Le paramètre « order » doit valoir asc ou desc." }).optional(),
  level: z.enum(["good", "watch", "low", "error"], { error: "Le paramètre « level » doit valoir good, watch, low ou error." }).optional(),
  limit: intParam("limit", 1, 100).optional(),
  offset: intParam("offset", 0).optional(),
});
export type PageListQuery = z.infer<typeof pageListQuerySchema>;

/** Paramètres de requête (chaînes) validés ; lève une ZodError (400) si une valeur est invalide. */
export function parsePageListQuery(params: URLSearchParams): PageListQuery {
  const pick = (name: string) => params.get(name) ?? undefined;
  return pageListQuerySchema.parse({ sort: pick("sort"), order: pick("order"), level: pick("level"), limit: pick("limit"), offset: pick("offset") });
}

export interface PageOriginalityOptions extends PageListQuery {
  scanId?: string;
  /** Lu APRÈS les contrôles 404 (site, analyse) : c'est là que les paramètres de requête sont validés (400). */
  readQuery?: () => PageListQuery;
}

export async function getPageOriginality(siteId: string, options: PageOriginalityOptions = {}, deps: PageScanDeps = {}): Promise<PageOriginalityResponse> {
  const d = resolve(deps);
  const site = await d.loadSite(siteId);
  await reconcileOrphans(site.id, d);

  let row: PageScanRow | null;
  if (options.scanId) {
    row = await d.store.getScan(site.id, options.scanId);
    if (!row) throw new HttpError(404, SCAN_NOT_FOUND_MESSAGE);
  } else {
    row = (await d.store.listScans(site.id, 1))[0] ?? null;
  }
  const query = { ...options, ...(options.readQuery ? options.readQuery() : {}) };
  const history = (await d.store.listScans(site.id, HISTORY_LIMIT)).map(scanFromRow);
  if (!row) return { scan: null, items: [], total: 0, history };

  const { rows, total } = await d.store.listItems(row.id, {
    sort: (query.sort ?? "score") satisfies ItemSort,
    order: (query.order ?? "asc") satisfies ItemOrder,
    level: query.level as ItemLevelFilter | undefined,
    limit: query.limit ?? DEFAULT_ITEMS_LIMIT,
    offset: query.offset ?? 0,
  });
  return { scan: scanFromRow(row), items: rows.map(itemFromRow), total, history };
}
