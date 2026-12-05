/**
 * Service Backlinks : aperçu, relevé à la demande, nouveaux/perdus, comparaison d'autorité et exports.
 *
 * Règles :
 *  - les lectures (`getOverview`, `getDiffPage`, `getComparison`, `getExport`) ne lancent JAMAIS d'appel facturé ;
 *  - un relevé (`runSurveyForSite`) et une comparaison (`runComparison`) vérifient, dans l'ordre : site archivé (409),
 *    identifiants absents (503), coût qui a changé (409 `cost_changed`), plafond mensuel (402 `cap_reached`) ;
 *  - une souscription Backlinks absente donne 403 `subscription_missing` ; les données déjà enregistrées restent lisibles ;
 *  - aucun message ne contient d'identifiant (les messages viennent des erreurs traduites du client).
 * Toutes les dépendances sont injectées (`BacklinksDeps`).
 */
import { transmettreCoutFacture } from "@/lib/dataforseo/cout-facture";
import type { BacklinksSummary } from "@/lib/dataforseo/backlinks-types";
import { roundUsd } from "@/lib/dataforseo/config";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import { DataForSeoApiError, DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { getSpendStatus } from "@/lib/dataforseo/spend";
import { CodedHttpError } from "@/lib/seo/keywords-research/route-helpers";
import { buildAnchorContext } from "./anchors";
import { buildAuthorityComparison, type SummaryEntry } from "./compare";
import { buildDomainsQuote, buildSurveyQuote, formatUsd } from "./cost";
import { capOf, clientOf, nowOf, storeOf, type BacklinksDeps } from "./deps";
import { diffCounts, diffSnapshots } from "./diff";
import {
  anchorsCsv,
  backlinksExportFilename,
  comparisonCsv,
  diffCsv,
  domainsCsv,
  evolutionCsv,
  linksCsv,
  type BacklinksExportType,
} from "./export";
import { buildSnapshotData } from "./snapshot-codec";
import { listDomainViews, listLinkViews, withDomainScores, withLinkScores, type DomainViewSort, type LinkViewSort } from "./spam-listing";
import { readSpamScores, type SpamScores } from "./spam-scores";
import type { DomainsPageQuery, LinksPageQuery, PageQuery } from "./store";
import { cachedSummary, cachedSurveyState, fetchSummary, runSurvey } from "./survey";
import {
  BACKLINKS_ERROR_CODES,
  MAX_COMPARED_COMPETITORS,
  SUBSCRIPTION_MISSING_MESSAGE,
  type AuthorityComparison,
  type BacklinkRow,
  type BacklinkView,
  type BacklinksDiff,
  type BacklinksOverview,
  type ComparisonEnvelope,
  type DiffDirection,
  type DiffGenre,
  type LaunchBody,
  type PagedResult,
  type ReferringDomainRow,
  type ReferringDomainView,
  type SnapshotSummary,
  type SurveyQuote,
  type SurveyResponse,
} from "./types";

/** Ce que le service sait du site (un `KeywordSite` convient). */
export interface BacklinksSite {
  id: string;
  name: string;
  domain: string;
  archivedAt?: Date | null;
}

// ─────────────────────────────────────────────────────────────
// Erreurs
// ─────────────────────────────────────────────────────────────

const NOT_CONFIGURED_CODE = "not_configured";

function notConfigured(): CodedHttpError {
  return new CodedHttpError(503, new DataForSeoNotConfiguredError().message, NOT_CONFIGURED_CODE);
}

/** Traduit une erreur DataForSEO en erreur HTTP à code ; les autres erreurs sont renvoyées telles quelles. */
function translateError(err: unknown): unknown {
  if (err instanceof DataForSeoApiError) {
    if (err.code === "subscription") return new CodedHttpError(403, SUBSCRIPTION_MISSING_MESSAGE, BACKLINKS_ERROR_CODES.subscriptionMissing);
    return new CodedHttpError(502, err.message, err.code);
  }
  if (err instanceof DataForSeoCapReachedError) return new CodedHttpError(402, err.message, "cap_reached");
  if (err instanceof DataForSeoNotConfiguredError) return notConfigured();
  return err;
}

function capMessage(quote: SurveyQuote): string {
  if (quote.remainingUsd <= 0) {
    return "Le plafond mensuel DataForSEO est atteint : attendez le mois suivant pour lancer un nouveau relevé.";
  }
  return `Le coût de ce relevé (${formatUsd(quote.payableUsd)}) dépasse ce qu'il reste du plafond mensuel DataForSEO (${formatUsd(quote.remainingUsd)}) : attendez le mois suivant.`;
}

function assertLaunchable(site: BacklinksSite, deps: BacklinksDeps): void {
  if (site.archivedAt) {
    throw new CodedHttpError(
      409,
      "Ce site est archivé : plus aucun appel payant n'est lancé. Désarchivez-le pour lancer un relevé.",
      "site_archived",
    );
  }
  if (clientOf(deps) === null) throw notConfigured();
}

/** Refus si le devis recalculé dépasse le coût vu par l'utilisateur, ou le plafond. */
function assertQuoteAccepted(quote: SurveyQuote, maxCostUsd: number): void {
  if (roundUsd(quote.payableUsd) > roundUsd(maxCostUsd) + 1e-9) {
    throw new CodedHttpError(
      409,
      `Le coût a changé : ${formatUsd(quote.payableUsd)} au lieu de ${formatUsd(maxCostUsd)}. Consultez le nouveau devis, puis relancez.`,
      BACKLINKS_ERROR_CODES.costChanged,
    );
  }
  if (quote.exceedsCap) throw new CodedHttpError(402, capMessage(quote), "cap_reached");
}

// ─────────────────────────────────────────────────────────────
// Outils
// ─────────────────────────────────────────────────────────────

async function remainingUsd(deps: BacklinksDeps): Promise<{ spend: BacklinksOverview["spend"] }> {
  const status = await getSpendStatus({ ledger: deps.ledger, capUsd: capOf(deps), env: deps.env, now: () => nowOf(deps) });
  return { spend: { spentUsd: status.spentUsd, capUsd: status.capUsd, remainingUsd: status.remainingUsd, paused: status.paused } };
}

export async function surveyQuoteOf(deps: BacklinksDeps, site: BacklinksSite, refresh: boolean): Promise<{ quote: SurveyQuote; spend: BacklinksOverview["spend"] }> {
  const { spend } = await remainingUsd(deps);
  const cachedAt = await cachedSurveyState(deps.cache, site.domain, nowOf(deps));
  return { quote: buildSurveyQuote({ cachedAt, remainingUsd: spend.remainingUsd, refresh }), spend };
}

/** Concurrents suivis comparés (normalisés, sans doublon, sans le site lui-même, 10 au plus). */
async function comparedCompetitors(deps: BacklinksDeps, site: BacklinksSite): Promise<string[]> {
  const own = normalizeDomain(site.domain);
  const seen = new Set<string>([own]);
  const out: string[] = [];
  for (const raw of await storeOf(deps).competitorDomains(site.id)) {
    const d = normalizeDomain(raw);
    if (!d || seen.has(d)) continue;
    seen.add(d);
    out.push(d);
  }
  return out.slice(0, MAX_COMPARED_COMPETITORS);
}

function emptyPage<T>(query: PageQuery): PagedResult<T> {
  return { items: [], total: 0, page: Math.max(1, Math.floor(query.page ?? 1)), pageSize: query.taille ?? 25 };
}

// ─────────────────────────────────────────────────────────────
// Aperçu
// ─────────────────────────────────────────────────────────────

/** Aperçu du site : instantanés, évolution, devis d'un nouveau relevé. Ne facture jamais, fonctionne sans identifiants. */
export async function getOverview(deps: BacklinksDeps, site: BacklinksSite): Promise<BacklinksOverview> {
  const store = storeOf(deps);
  const series = await store.listSnapshots(site.id);
  const latest = series.length > 0 ? series[series.length - 1] : null;
  const previous = series.length > 1 ? series[series.length - 2] : null;
  const stored = latest ? await store.getSnapshot(site.id, latest.id) : null;

  let diff: BacklinksOverview["diff"] = null;
  if (latest && previous) {
    const sides = await store.loadSnapshotDiffSides(site.id, latest.id, previous.id);
    if (sides) diff = diffCounts(diffSnapshots(sides.previous, sides.current), previous.date);
  }

  const { quote, spend } = await surveyQuoteOf(deps, site, false);
  return {
    siteId: site.id,
    domain: normalizeDomain(site.domain) || site.domain,
    configured: clientOf(deps) !== null,
    spend,
    latest,
    previous,
    series,
    distributions: stored?.distributions ?? null,
    diff,
    quote,
    competitors: await store.competitorDomains(site.id),
  };
}

// ─────────────────────────────────────────────────────────────
// Relevé
// ─────────────────────────────────────────────────────────────

/** Lance un relevé complet (cache d'abord), l'enregistre en instantané et renvoie l'aperçu à jour. */
export async function runSurveyForSite(deps: BacklinksDeps, site: BacklinksSite, opts: LaunchBody): Promise<SurveyResponse> {
  assertLaunchable(site, deps);
  const client = clientOf(deps);
  if (!client) throw notConfigured();
  const refresh = opts.actualiser === true;

  const { quote } = await surveyQuoteOf(deps, site, refresh);
  assertQuoteAccepted(quote, opts.maxCostUsd);

  const store = storeOf(deps);
  const survey = await runSurvey({ client, cache: deps.cache, now: deps.now }, { domain: site.domain, refresh }).catch((err) => {
    throw transmettreCoutFacture(err, translateError(err));
  });

  const keywords = await store.trackedKeywords(site.id, 200);
  const data = buildSnapshotData(survey, buildAnchorContext({ name: site.name, domain: site.domain }, keywords));
  const saved = await store.saveSnapshot(site.id, data);
  const stored = await store.getSnapshot(site.id, saved.id);
  if (!stored) throw new CodedHttpError(500, "L'instantané n'a pas pu être relu après son enregistrement.", "snapshot_missing");

  return {
    snapshot: stored.summary,
    costUsd: survey.costUsd,
    fromCacheOnly: survey.costUsd === 0,
    created: saved.created,
    overview: await getOverview(deps, site),
  };
}

// ─────────────────────────────────────────────────────────────
// Nouveaux et perdus
// ─────────────────────────────────────────────────────────────

async function currentDiff(deps: BacklinksDeps, site: BacklinksSite): Promise<{ diff: BacklinksDiff; previous: SnapshotSummary } | null> {
  const store = storeOf(deps);
  const series = await store.listSnapshots(site.id);
  if (series.length < 2) return null;
  const latest = series[series.length - 1];
  const previous = series[series.length - 2];
  const sides = await store.loadSnapshotDiffSides(site.id, latest.id, previous.id);
  return sides ? { diff: diffSnapshots(sides.previous, sides.current), previous } : null;
}

/** Une page des nouveaux ou perdus (instantané courant contre le précédent) ; vide s'il n'y a qu'un instantané. */
export async function getDiffPage(
  deps: BacklinksDeps,
  site: BacklinksSite,
  query: { genre: DiffGenre; sens: DiffDirection; page?: number; taille?: number },
): Promise<PagedResult<BacklinkRow | ReferringDomainRow>> {
  const result = await currentDiff(deps, site);
  if (!result) return emptyPage(query);
  const { diff } = result;
  const all: Array<BacklinkRow | ReferringDomainRow> =
    query.genre === "liens" ? (query.sens === "nouveaux" ? diff.newLinks : diff.lostLinks) : query.sens === "nouveaux" ? diff.newDomains : diff.lostDomains;
  const pageSize = Math.min(100, Math.max(1, Math.floor(query.taille ?? 25)));
  const page = Math.max(1, Math.floor(query.page ?? 1));
  return { items: all.slice((page - 1) * pageSize, page * pageSize), total: all.length, page, pageSize };
}

// ─────────────────────────────────────────────────────────────
// Listes paginées d'un instantané
// ─────────────────────────────────────────────────────────────

const SNAPSHOT_NOT_FOUND = new CodedHttpError(404, "Ce relevé est introuvable pour ce site.", "snapshot_not_found");

/** Requête des domaines : pagination en base, sauf filtre `surveiller` ou tri par score (jointure en mémoire). */
export interface DomainsViewQuery extends Omit<DomainsPageQuery, "tri"> {
  tri?: DomainViewSort;
  surveiller?: boolean;
}
export interface LinksViewQuery extends Omit<LinksPageQuery, "tri"> {
  tri?: LinkViewSort;
  surveiller?: boolean;
}

/**
 * Scores de spam du dernier relevé, relus dans le cache (jamais d'appel payant). Ils ne valent que pour le DERNIER
 * instantané : pour un instantané plus ancien, tous les scores sont inconnus (null).
 */
async function scoresFor(deps: BacklinksDeps, site: BacklinksSite, snapshotId: string, latestId: string | undefined): Promise<SpamScores | null> {
  if (latestId !== undefined && snapshotId !== latestId) return null;
  return readSpamScores(deps.cache, site.domain);
}

const hasScores = (m: Map<string, number> | undefined): boolean => (m?.size ?? 0) > 0;

/** Tri gardé pour la base : le tri par score n'existe pas en base (il passe par la mémoire). */
function dbSort<T extends string>(tri: T | "spam" | undefined): Exclude<T, "spam"> | undefined {
  return tri === "spam" ? undefined : (tri as Exclude<T, "spam"> | undefined);
}

/** Domaines référents d'un instantané du site (le dernier par défaut) avec leur score de spam ; 404 s'il n'appartient pas au site. */
export async function getDomainsPage(deps: BacklinksDeps, site: BacklinksSite, snapshotId: string | undefined, query: DomainsViewQuery): Promise<PagedResult<ReferringDomainView>> {
  const store = storeOf(deps);
  const latest = (await store.getSnapshot(site.id))?.summary.id;
  const id = snapshotId ?? latest;
  if (!id) return emptyPage(query);
  const scores = await scoresFor(deps, site, id, latest);

  if (query.surveiller || query.tri === "spam") {
    const all = await store.allDomains(site.id, id);
    if (!all) throw SNAPSHOT_NOT_FOUND;
    return { ...listDomainViews(withDomainScores(all, scores), query.tri, query), spamAvailable: hasScores(scores?.domains) };
  }
  const tri = dbSort(query.tri);
  const page = await store.pageDomains(site.id, id, { q: query.q, ordre: query.ordre, page: query.page, taille: query.taille, tri });
  if (!page) throw SNAPSHOT_NOT_FOUND;
  return { ...page, items: withDomainScores(page.items, scores), spamAvailable: hasScores(scores?.domains) };
}

/** Liens entrants d'un instantané du site (le dernier par défaut) avec leur score de spam ; 404 s'il n'appartient pas au site. */
export async function getLinksPage(deps: BacklinksDeps, site: BacklinksSite, snapshotId: string | undefined, query: LinksViewQuery): Promise<PagedResult<BacklinkView>> {
  const store = storeOf(deps);
  const latest = (await store.getSnapshot(site.id))?.summary.id;
  const id = snapshotId ?? latest;
  if (!id) return emptyPage(query);
  const scores = await scoresFor(deps, site, id, latest);

  if (query.surveiller || query.tri === "spam") {
    const all = await store.allLinks(site.id, id);
    if (!all) throw SNAPSHOT_NOT_FOUND;
    return { ...listLinkViews(withLinkScores(all, scores), query.tri, query), spamAvailable: hasScores(scores?.links) };
  }
  const tri = dbSort(query.tri);
  const page = await store.pageLinks(site.id, id, { q: query.q, ordre: query.ordre, page: query.page, taille: query.taille, dofollow: query.dofollow, tri });
  if (!page) throw SNAPSHOT_NOT_FOUND;
  return { ...page, items: withLinkScores(page.items, scores), spamAvailable: hasScores(scores?.links) };
}

// ─────────────────────────────────────────────────────────────
// Comparaison avec les concurrents
// ─────────────────────────────────────────────────────────────

/** Entrée du site : son dernier instantané (résumé synthétisé), sinon le résumé en cache. */
async function ownEntry(deps: BacklinksDeps, site: BacklinksSite): Promise<SummaryEntry | null> {
  const stored = await storeOf(deps).getSnapshot(site.id);
  if (stored) {
    const s = stored.summary;
    const d = stored.distributions;
    const summary: BacklinksSummary = {
      target: normalizeDomain(site.domain),
      rank: s.rank,
      backlinks: s.totalBacklinks,
      referringDomains: s.referringDomains,
      referringMainDomains: null,
      referringPages: d.referringPages,
      referringIps: null,
      nofollowBacklinks: s.nofollow,
      dofollowBacklinks: s.dofollow,
      brokenBacklinks: d.brokenBacklinks,
      spamScore: d.spamScore,
      firstSeen: null,
      countries: {},
      tlds: {},
      linkTypes: {},
    };
    return { summary, collectedAt: s.date };
  }
  return cachedSummary(deps.cache, site.domain, nowOf(deps));
}

async function buildComparison(
  deps: BacklinksDeps,
  site: BacklinksSite,
  competitors: string[],
  entries: Map<string, SummaryEntry | null>,
): Promise<AuthorityComparison | null> {
  const own = await ownEntry(deps, site);
  const anyCompetitor = competitors.some((c) => entries.get(c));
  if (!own && !anyCompetitor) return null;
  return buildAuthorityComparison(
    { domain: normalizeDomain(site.domain) || site.domain, entry: own },
    competitors.map((domain) => ({ domain, entry: entries.get(domain) ?? null })),
  );
}

async function readEntries(deps: BacklinksDeps, competitors: string[]): Promise<Map<string, SummaryEntry | null>> {
  const entries = new Map<string, SummaryEntry | null>();
  for (const domain of competitors) entries.set(domain, await cachedSummary(deps.cache, domain, nowOf(deps)));
  return entries;
}

async function comparisonQuote(deps: BacklinksDeps, competitors: string[], entries: Map<string, SummaryEntry | null>, refresh: boolean): Promise<SurveyQuote> {
  const { spend } = await remainingUsd(deps);
  const cachedAt: Record<string, Date | null> = {};
  for (const domain of competitors) {
    const e = entries.get(domain);
    cachedAt[domain] = e ? new Date(e.collectedAt) : null;
  }
  return buildDomainsQuote({ domains: competitors, cachedAt, remainingUsd: spend.remainingUsd, refresh });
}

/** Comparaison lue dans le cache (ne facture jamais). */
export async function getComparison(deps: BacklinksDeps, site: BacklinksSite): Promise<ComparisonEnvelope> {
  const competitors = await comparedCompetitors(deps, site);
  const entries = await readEntries(deps, competitors);
  const quote = await comparisonQuote(deps, competitors, entries, false);
  const comparison = await buildComparison(deps, site, competitors, entries);
  let status: ComparisonEnvelope["status"];
  if (quote.allCached) status = "ready";
  else if (clientOf(deps) === null) status = "not_configured";
  else if (quote.exceedsCap) status = "cap_reached";
  else status = "needs_call";
  return { status, comparison, quote };
}

/** Récupère le résumé des concurrents qui manquent au cache (ou tous avec `actualiser`), puis renvoie la comparaison. */
export async function runComparison(deps: BacklinksDeps, site: BacklinksSite, opts: LaunchBody): Promise<ComparisonEnvelope> {
  assertLaunchable(site, deps);
  const client = clientOf(deps);
  if (!client) throw notConfigured();
  const refresh = opts.actualiser === true;

  const competitors = await comparedCompetitors(deps, site);
  const before = await readEntries(deps, competitors);
  const quote = await comparisonQuote(deps, competitors, before, refresh);
  if (!quote.allCached || refresh) {
    assertQuoteAccepted(quote, opts.maxCostUsd);
    for (const line of quote.lines) {
      if (line.cached) continue;
      // Les succès précédents sont déjà dans le cache : une erreur ici ne les fait jamais repayer.
      await fetchSummary({ client, cache: deps.cache, now: deps.now }, line.id, { refresh }).catch((err) => {
        throw translateError(err);
      });
    }
  }
  return getComparison(deps, site);
}

// ─────────────────────────────────────────────────────────────
// Exports
// ─────────────────────────────────────────────────────────────

const noData = (message: string) => new CodedHttpError(409, message, "no_data");

/** CSV d'un export, relu en base et dans le cache (ne facture jamais) ; 409 `no_data` s'il n'y a rien à exporter. */
export async function getExport(deps: BacklinksDeps, site: BacklinksSite, type: BacklinksExportType): Promise<{ filename: string; csv: string }> {
  const store = storeOf(deps);
  const filename = backlinksExportFilename(type, site.domain, nowOf(deps));
  const series = await store.listSnapshots(site.id);
  const latest = series.length > 0 ? series[series.length - 1] : null;
  const needSnapshot = "Aucun relevé enregistré : lancez d'abord un relevé de backlinks.";

  switch (type) {
    case "domaines": {
      if (!latest) throw noData(needSnapshot);
      const scores = await scoresFor(deps, site, latest.id, latest.id);
      return { filename, csv: domainsCsv(withDomainScores((await store.allDomains(site.id, latest.id)) ?? [], scores)) };
    }
    case "liens": {
      if (!latest) throw noData(needSnapshot);
      const scores = await scoresFor(deps, site, latest.id, latest.id);
      return { filename, csv: linksCsv(withLinkScores((await store.allLinks(site.id, latest.id)) ?? [], scores)) };
    }
    case "ancres": {
      if (!latest) throw noData(needSnapshot);
      const stored = await store.getSnapshot(site.id, latest.id);
      if (!stored) throw noData(needSnapshot);
      return { filename, csv: anchorsCsv(stored.distributions.topAnchors, stored.distributions.anchors) };
    }
    case "nouveaux-perdus": {
      const result = await currentDiff(deps, site);
      if (!result) throw noData("Il faut au moins deux relevés pour comparer les nouveaux liens et les liens perdus.");
      return { filename, csv: diffCsv(result.diff) };
    }
    case "concurrents": {
      const envelope = await getComparison(deps, site);
      if (!envelope.comparison) throw noData("Aucune donnée de comparaison : lancez d'abord un relevé ou la comparaison avec les concurrents.");
      return { filename, csv: comparisonCsv(envelope.comparison) };
    }
    case "evolution": {
      if (series.length === 0) throw noData(needSnapshot);
      return { filename, csv: evolutionCsv(series) };
    }
  }
}
