/**
 * Service de l'écart de liens avec les concurrents (calculs dans `link-gap.ts`).
 *
 * Règles (les mêmes que la comparaison d'autorité de `service.ts`) :
 *  - `getLinkGap` et `getLinkGapExport` lisent le cache et chiffrent le devis : ils ne facturent JAMAIS ;
 *  - `runLinkGap` vérifie, dans l'ordre : site archivé (409 `site_archived`), identifiants absents (503 `not_configured`),
 *    coût qui a changé (409 `cost_changed`), plafond mensuel (402 `cap_reached`) ; une souscription Backlinks absente
 *    donne 403 `subscription_missing` ;
 *  - un appel par concurrent manquant au cache (ou tous avec `actualiser`), chaque réponse écrite dans le cache DÈS
 *    réception : un échec plus loin ne fait jamais repayer ce qui l'a déjà été ;
 *  - un appel identique déjà en vol dans le processus est rejoint, jamais relancé (jamais payé deux fois).
 * Les petites aides privées de `service.ts` (traduction d'erreurs, refus) sont recopiées ici : ce fichier ne le modifie pas.
 */
import { roundUsd } from "@/lib/dataforseo/config";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import { DataForSeoApiError, DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { getSpendStatus } from "@/lib/dataforseo/spend";
import { isKeywordCacheFresh, shareInFlight } from "@/lib/seo/keywords-research/cache";
import { CodedHttpError } from "@/lib/seo/keywords-research/route-helpers";
import { formatUsd } from "./cost";
import { capOf, intersectionOf, nowOf, storeOf, type BacklinksDeps } from "./deps";
import {
  LINK_GAP_CACHE_KIND,
  LINK_GAP_LIMIT_PER_COMPETITOR,
  buildLinkGapData,
  buildLinkGapQuote,
  linkGapCacheTarget,
  linkGapCompetitors,
  linkGapCsv,
  linkGapExportFilename,
  linkGapPayload,
  linkGapStatus,
  oldestCollectedAt,
  readLinkGapPayload,
  type CompetitorGapResult,
  type LinkGapEnvelope,
  type LinkGapRunResult,
} from "./link-gap";
import {
  BACKLINKS_CACHE_LANGUAGE_CODE,
  BACKLINKS_CACHE_LOCATION_CODE,
  BACKLINKS_ERROR_CODES,
  SUBSCRIPTION_MISSING_MESSAGE,
  type LaunchBody,
  type SurveyQuote,
} from "./types";

/** Ce que le service sait du site (un `KeywordSite` convient). */
export interface LinkGapSite {
  id: string;
  domain: string;
  archivedAt?: Date | null;
}

// ─────────────────────────────────────────────────────────────
// Erreurs (copie des aides privées de service.ts)
// ─────────────────────────────────────────────────────────────

function notConfigured(): CodedHttpError {
  return new CodedHttpError(503, new DataForSeoNotConfiguredError().message, "not_configured");
}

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
    return "Le plafond mensuel DataForSEO est atteint : attendez le mois suivant pour lancer une nouvelle analyse.";
  }
  return `Le coût de cette analyse (${formatUsd(quote.payableUsd)}) dépasse ce qu'il reste du plafond mensuel DataForSEO (${formatUsd(quote.remainingUsd)}) : attendez le mois suivant.`;
}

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
// Cache
// ─────────────────────────────────────────────────────────────

async function readCached(deps: BacklinksDeps, competitor: string, siteDomain: string): Promise<CompetitorGapResult | null> {
  const entry = await deps.cache.get(
    LINK_GAP_CACHE_KIND,
    linkGapCacheTarget(competitor, siteDomain),
    BACKLINKS_CACHE_LOCATION_CODE,
    BACKLINKS_CACHE_LANGUAGE_CODE,
  );
  if (!entry || !isKeywordCacheFresh(entry, nowOf(deps))) return null;
  const data = readLinkGapPayload(entry.payload);
  return data ? { competitor, data, collectedAt: entry.collectedAt.toISOString() } : null;
}

async function readAll(deps: BacklinksDeps, competitors: string[], siteDomain: string): Promise<Map<string, CompetitorGapResult | null>> {
  const out = new Map<string, CompetitorGapResult | null>();
  for (const c of competitors) out.set(c, await readCached(deps, c, siteDomain));
  return out;
}

async function remainingUsd(deps: BacklinksDeps): Promise<number> {
  const status = await getSpendStatus({ ledger: deps.ledger, capUsd: capOf(deps), env: deps.env, now: () => nowOf(deps) });
  return status.remainingUsd;
}

async function quoteOf(deps: BacklinksDeps, competitors: string[], cached: Map<string, CompetitorGapResult | null>, refresh: boolean): Promise<SurveyQuote> {
  const cachedAt: Record<string, Date | null> = {};
  for (const c of competitors) {
    const hit = cached.get(c);
    cachedAt[c] = hit ? new Date(hit.collectedAt) : null;
  }
  return buildLinkGapQuote({ competitors, cachedAt, remainingUsd: await remainingUsd(deps), refresh });
}

async function competitorsOf(deps: BacklinksDeps, site: LinkGapSite): Promise<string[]> {
  return linkGapCompetitors(await storeOf(deps).competitorDomains(site.id), site.domain);
}

// ─────────────────────────────────────────────────────────────
// Lecture
// ─────────────────────────────────────────────────────────────

/** Écart de liens lu dans le cache, avec son devis. Ne facture JAMAIS, fonctionne sans identifiants. */
export async function getLinkGap(deps: BacklinksDeps, site: LinkGapSite): Promise<LinkGapEnvelope> {
  const siteDomain = normalizeDomain(site.domain);
  const competitors = await competitorsOf(deps, site);
  const cached = await readAll(deps, competitors, siteDomain);
  const quote = await quoteOf(deps, competitors, cached, false);
  return {
    status: linkGapStatus({ competitors: competitors.length, quote, configured: intersectionOf(deps) !== null }),
    data: buildLinkGapData(competitors, cached, siteDomain),
    quote,
    collectedAt: oldestCollectedAt(cached.values()),
  };
}

// ─────────────────────────────────────────────────────────────
// Lancement
// ─────────────────────────────────────────────────────────────

/** Analyse les concurrents manquants au cache (ou tous avec `actualiser`), puis renvoie l'écart à jour et la dépense. */
export async function runLinkGap(deps: BacklinksDeps, site: LinkGapSite, opts: LaunchBody): Promise<LinkGapRunResult> {
  if (site.archivedAt) {
    throw new CodedHttpError(409, "Ce site est archivé : plus aucun appel payant n'est lancé. Désarchivez-le pour lancer une analyse.", "site_archived");
  }
  const client = intersectionOf(deps);
  if (!client) throw notConfigured();
  const refresh = opts.actualiser === true;
  const siteDomain = normalizeDomain(site.domain);
  if (!siteDomain) throw new CodedHttpError(409, "Le domaine du site est illisible : corrigez-le dans les paramètres du site.", "invalid_site_domain");

  const competitors = await competitorsOf(deps, site);
  let costUsd = 0;
  if (competitors.length > 0) {
    const before = await readAll(deps, competitors, siteDomain);
    const quote = await quoteOf(deps, competitors, before, refresh);
    if (!quote.allCached || refresh) {
      assertQuoteAccepted(quote, opts.maxCostUsd);
      for (const line of quote.lines) {
        if (line.cached) continue;
        const competitor = line.id;
        const target = linkGapCacheTarget(competitor, siteDomain);
        let owner = false;
        // Les succès précédents sont déjà dans le cache : une erreur ici ne les fait jamais repayer.
        const paid = await shareInFlight(deps.cache, `${LINK_GAP_CACHE_KIND}\u0000${target}`, async (): Promise<number> => {
          owner = true;
          if (!refresh && (await readCached(deps, competitor, siteDomain))) return 0;
          const billed = await client.domainIntersection({ target: competitor, excludeTargets: [siteDomain], limit: LINK_GAP_LIMIT_PER_COMPETITOR });
          await deps.cache.put(LINK_GAP_CACHE_KIND, target, BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE, {
            payload: linkGapPayload(billed.data),
            itemCount: billed.data.items.length,
            collectedAt: nowOf(deps),
          });
          return billed.costUsd;
        }).catch((err: unknown) => {
          throw translateError(err);
        });
        // Appel rejoint : la dépense appartient à celui qui l'a lancé.
        if (owner) costUsd = roundUsd(costUsd + paid);
      }
    }
  }
  return { ...(await getLinkGap(deps, site)), costUsd };
}

// ─────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────

/** CSV de l'écart de liens, relu dans le cache (ne facture jamais) ; 409 `no_data` s'il n'y a rien à exporter. */
export async function getLinkGapExport(deps: BacklinksDeps, site: LinkGapSite): Promise<{ filename: string; csv: string }> {
  const envelope = await getLinkGap(deps, site);
  if (!envelope.data) {
    throw new CodedHttpError(409, "Aucune donnée d'écart de liens : lancez d'abord l'analyse des concurrents.", "no_data");
  }
  return { filename: linkGapExportFilename(normalizeDomain(site.domain) || site.domain, nowOf(deps)), csv: linkGapCsv(envelope.data.rows) };
}
