/**
 * Devis de la construction d'un brief, affiché AVANT tout appel payant (« Confirmer et lancer (0,03 $ au plus) »).
 *
 * Il réutilise les estimations existantes, sans inventer de tarif :
 * - relevé Google : 0 $ si un relevé de moins de 30 jours est en cache ET qu'aucun nouveau relevé n'est demandé (`refresh`),
 *   sinon le coût d'une page de résultats en direct (`SERP_LIVE_COST_PER_PAGE_USD`, la même estimation que celle du plafond
 *   DataForSEO dans `getSerpTop10`, qui ignore le cache quand `refresh` est demandé) ;
 * - IA : le coût maximal que le client IA estime avant envoi pour son plafond (`estimateMaxCostUsd` : entrée au prix plein,
 *   sortie au plafond de jetons, marge de raisonnement comprise), sur la plus longue demande possible, multiplié par 2 (une réponse
 *   mal formée ou tronquée est redemandée une fois par le client IA).
 * Chaque part est arrondie par excès au centime et le total est leur somme (même règle que les lignes affichées).
 * Aucun effet de bord : rien n'est appelé, rien n'est écrit.
 */
import { loadCredentials, type EnvLike } from "@/lib/dataforseo/config";
import { estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import { AI_COMPLETE_MAX_ATTEMPTS } from "@/lib/seo/ai/types";
import { getAiSpend } from "@/lib/seo/ai/spend";
import { formatQuoteUsd } from "@/lib/seo/ai-visibility/quote";
import { SERP_LIVE_COST_PER_PAGE_USD } from "@/lib/seo/keywords-research/cost";
import { defaultAiPort, type AiPort } from "./ai-port";
import { BRIEF_MAX_OUTPUT_TOKENS, BRIEF_VARIABLE_USER_MAX_CHARS, buildBriefRequest } from "./brief";
import { peekSerpTop10, type SerpTopCache } from "./serp-top10";
import type { SiteWritingProfile } from "./types";

/**
 * Appels IA au plus pour un brief : l'appel, plus une nouvelle tentative du client IA si la réponse n'a pas le format attendu
 * ou si elle a été tronquée alors que le raisonnement pouvait encore être réduit (`aiComplete` : jamais plus de 2 appels).
 */
export const BRIEF_MAX_AI_CALLS = AI_COMPLETE_MAX_ATTEMPTS;

export type BriefQuoteBlockCode = "site_archived" | "no_keyword" | "no_location" | "ai_not_configured" | "serp_not_configured" | "cap_reached";

export interface BriefQuoteView {
  keyword: string;
  serp: {
    /** Vrai si un relevé de moins de 30 jours est en cache : il ne coûte rien. */
    cached: boolean;
    /** Date du relevé en cache (ISO), sinon null. */
    collectedAt: string | null;
    usd: number;
  };
  ai: {
    model: string;
    /** Coût maximal estimé d'un appel. */
    perCallUsd: number;
    /** Coût maximal estimé, nouvelle tentative comprise. */
    usd: number;
  };
  /** Total au plus : somme des parts arrondies chacune par excès au centime (0,01 $ au minimum). */
  totalUsd: number;
  /** Reste du plafond mensuel d'IA ; null s'il n'a pas pu être lu. */
  remainingAiUsd: number | null;
  /** Ce qui empêche de lancer la construction, ou null. */
  block: { code: BriefQuoteBlockCode; message: string } | null;
}

const EPSILON = 1e-9;

/** Arrondi par excès au centime (le bruit des flottants est écarté avant). */
function ceilToCent(usd: number): number {
  return Math.ceil(Math.round(usd * 1e6) / 1e4) / 100;
}

export interface BriefQuoteInput {
  keyword: string;
  site: { name: string; domain: string; archived: boolean };
  profile: SiteWritingProfile | null;
  locationCode: number | null;
  /** Relevé en cache (date), ou null. */
  serpCachedAt: string | null;
  serpConfigured: boolean;
  ai: { configured: boolean; model: string };
  remainingAiUsd: number | null;
}

/** Devis (fonction pure) : coûts, total et obstacle éventuel. */
export function buildBriefQuote(input: BriefQuoteInput): BriefQuoteView {
  const keyword = input.keyword.trim();
  const request = buildBriefRequest({ keyword, profile: input.profile, site: input.site, headings: [], terms: [], pages: [], fragile: true });
  const fixedChars = request.system.reduce((sum, b) => sum + b.text.length, 0) + request.user.length;
  const perCallUsd = estimateMaxCostUsd(input.ai.model, { inputChars: fixedChars + BRIEF_VARIABLE_USER_MAX_CHARS, maxOutputTokens: BRIEF_MAX_OUTPUT_TOKENS });
  const aiUsd = perCallUsd * BRIEF_MAX_AI_CALLS;
  const cached = input.serpCachedAt !== null;
  const serpUsd = cached ? 0 : SERP_LIVE_COST_PER_PAGE_USD;
  // Chaque part est arrondie par excès au centime, comme l'écran l'affiche, et le total est leur somme : les lignes du devis
  // et le montant du bouton suivent la même règle et s'additionnent exactement.
  const totalUsd = Math.max(0.01, Math.round((ceilToCent(aiUsd) + ceilToCent(serpUsd)) * 100) / 100);

  let block: BriefQuoteView["block"] = null;
  if (input.site.archived) block = { code: "site_archived", message: "Ce site est archivé : cette action payante n'est plus possible." };
  else if (!keyword) block = { code: "no_keyword", message: "Indiquez le mot-clé cible du document avant de construire le brief." };
  else if (input.locationCode === null) block = { code: "no_location", message: "Indiquez le pays du document (ou du site) pour relever les résultats de Google." };
  else if (!input.ai.configured) block = { code: "ai_not_configured", message: "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY pour construire un brief." };
  else if (!cached && !input.serpConfigured) {
    block = { code: "serp_not_configured", message: "DataForSEO n'est pas configuré et aucun relevé récent de ce mot-clé n'est en cache : les résultats de Google ne peuvent pas être relevés." };
  } else if (input.remainingAiUsd !== null && (input.remainingAiUsd <= 0 || perCallUsd > input.remainingAiUsd + EPSILON)) {
    block = {
      code: "cap_reached",
      message: `Le plafond mensuel d'IA ne permet pas ce brief : il reste ${formatQuoteUsd(input.remainingAiUsd)} pour un appel estimé à ${formatQuoteUsd(perCallUsd)} au plus. Vous pouvez l'ajuster dans Paramètres › IA.`,
    };
  }

  return {
    keyword,
    serp: { cached, collectedAt: input.serpCachedAt, usd: serpUsd },
    ai: { model: input.ai.model, perCallUsd, usd: aiUsd },
    totalUsd,
    remainingAiUsd: input.remainingAiUsd,
    block,
  };
}

/** Message du refus quand le devis a augmenté depuis la confirmation (un montant illisible compte comme un coût changé), ou null. */
export function briefCostChangedMessage(quote: Pick<BriefQuoteView, "totalUsd">, maxCostUsd: number): string | null {
  if (Number.isFinite(maxCostUsd) && maxCostUsd + EPSILON >= quote.totalUsd) return null;
  const before = Number.isFinite(maxCostUsd) ? formatQuoteUsd(maxCostUsd) : "un montant inconnu";
  return `Le coût estimé a changé (${formatQuoteUsd(quote.totalUsd)} au lieu de ${before}). Relisez le devis puis confirmez à nouveau.`;
}

export interface BriefQuoteDeps {
  ai?: AiPort;
  serpCache?: SerpTopCache;
  env?: EnvLike;
  now?: () => Date;
  /** Reste du plafond mensuel d'IA (défaut : lecture en base ; une erreur donne null). */
  remainingAiUsd?: () => Promise<number | null>;
}

/** Devis du brief d'un document : lit le cache du relevé Google, l'état de l'IA et le reste du plafond. Aucune dépense. */
export async function getBriefQuote(
  p: {
    site: { name: string; domain: string; archivedAt: Date | null };
    keyword: string;
    locationCode: number | null;
    languageCode: string;
    profile: SiteWritingProfile | null;
    /**
     * Nouveau relevé demandé (`refresh` de la construction) : le cache est ignoré, comme le fait `getSerpTop10`, et le relevé
     * en direct est compté. Le devis et la garde `maxCostUsd` de la construction doivent recevoir la même valeur.
     */
    refresh?: boolean;
  },
  deps: BriefQuoteDeps = {},
): Promise<BriefQuoteView> {
  const ai = deps.ai ?? defaultAiPort;
  const state = ai.getAiState();
  const keyword = p.keyword.trim();
  let serpCachedAt: string | null = null;
  if (keyword && p.locationCode !== null && !p.refresh) {
    const hit = await peekSerpTop10({ keyword, locationCode: p.locationCode, languageCode: p.languageCode }, { cache: deps.serpCache, now: deps.now });
    serpCachedAt = hit?.collectedAt ?? null;
  }
  const readRemaining =
    deps.remainingAiUsd ??
    (async () => {
      try {
        return (await getAiSpend()).remainingUsd;
      } catch {
        return null;
      }
    });
  return buildBriefQuote({
    keyword,
    site: { name: p.site.name, domain: p.site.domain, archived: p.site.archivedAt !== null },
    profile: p.profile,
    locationCode: p.locationCode,
    serpCachedAt,
    serpConfigured: loadCredentials(deps.env) !== null,
    ai: { configured: state.configured, model: state.model },
    remainingAiUsd: await readRemaining(),
  });
}
