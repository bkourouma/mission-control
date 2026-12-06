import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { prisma } from "@/lib/db";
import { countryLabelFor } from "@/lib/seo/keyword-location";
import { loadAddCostBudget, type AddCostBudget } from "@/lib/seo/rank-cost";
import { countryPhrase, hasOwnPlace, keywordPlacePhrase, ownPlaceLabel, type TrackedKeywordPlace } from "@/lib/seo/rank-keyword-place";
import { DATAFORSEO_MONTHLY_CAP_USD } from "@/lib/seo/rank-types";
import { countAttachableOrphans, countOrphanKeywords, MAX_SITE_KEYWORDS } from "@/lib/seo/site-keywords";

/**
 * Données de GESTION des mots-clés d'un site pour l'écran Positions (distinctes des calculs de rank-queries.ts).
 *
 * Deux sortes de mots-clés REJECTED, sans migration :
 * - « retiré du suivi » : retiré par l'utilisateur (DELETE ou Écarter sur un mot-clé suivi). C'est un REJECTED qui n'a pas
 *   été proposé par l'Agent (source ≠ « agent »), OU qui a déjà au moins un relevé (il a donc été suivi un jour) ;
 * - « proposition refusée » : proposé par l'Agent (source « agent »), jamais relevé, puis écarté.
 */

export interface KeywordAdminItem {
  id: string;
  query: string;
  /** Libellé du lieu du mot-clé (ex. « Abidjan, Côte d'Ivoire ») quand il diffère du lieu du site ; sinon null. */
  place?: string | null;
}

export interface KeywordAdminView {
  retired: KeywordAdminItem[];
  refusedProposals: KeywordAdminItem[];
  /** Mots-clés hérités sans Site (tous sites confondus) et ceux que ce site peut reprendre. */
  orphans: { count: number; attachable: number };
  /** Plafond réel de mots-clés suivis par site, lu côté serveur (`SEO_MAX_KEYWORDS_PER_SITE`, 500 par défaut) : seule valeur que l'écran affiche. */
  maxKeywords: number;
  /**
   * TOUS les mots-clés suivis du site avec leur lieu (indépendamment des filtres de l'écran) : le formulaire d'ajout refuse
   * un mot-clé déjà suivi avant l'envoi et dit pour quel lieu il l'est.
   */
  tracked: TrackedKeywordPlace[];
  /** Lieu du site avec son article (« la Côte d'Ivoire ») : l'avis « suivi de plus » le cite quand aucune ville n'est saisie. */
  sitePlace?: string;
  /** Budget du mois pour annoncer le coût d'un ajout avant de valider (même compteur que « Relever maintenant »). */
  addCost: AddCostBudget;
}

const emptyBudget: AddCostBudget = { configured: false, capUsd: DATAFORSEO_MONTHLY_CAP_USD, spentUsd: 0, remainingUsd: DATAFORSEO_MONTHLY_CAP_USD, paused: false, trackedAllSites: 0 };

const empty: KeywordAdminView = { retired: [], refusedProposals: [], orphans: { count: 0, attachable: 0 }, maxKeywords: MAX_SITE_KEYWORDS, tracked: [], addCost: emptyBudget };

/** Un REJECTED est une proposition refusée s'il vient de l'Agent et n'a jamais été relevé ; sinon il est retiré. */
export function isRefusedProposal(keyword: { source: string; checked: boolean }): boolean {
  return keyword.source === "agent" && !keyword.checked;
}

export async function loadKeywordAdmin(siteId: string): Promise<KeywordAdminView> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true, country: true } });
  if (!site) return empty;
  const siteLocation = locationCodeForCountry(site.country) ?? null;
  const sitePlace = { country: site.country, countryLabel: countryLabelFor(site.country), locationCode: siteLocation };
  const [rejected, count, attachable, trackedRows, addCost] = await Promise.all([
    prisma.seoKeyword.findMany({
      where: { seoSiteId: site.id, status: "REJECTED" },
      select: { id: true, query: true, source: true, locationCode: true, locationLabel: true, _count: { select: { rankChecks: true } } },
      orderBy: { query: "asc" },
    }),
    countOrphanKeywords(),
    countAttachableOrphans(site),
    prisma.seoKeyword.findMany({ where: { seoSiteId: site.id, status: "TRACKED" }, select: { query: true, locationCode: true, locationLabel: true }, orderBy: { query: "asc" } }),
    loadAddCostBudget(),
  ]);
  const tracked = trackedRows.map((k) => ({ query: k.query, place: keywordPlacePhrase(k, sitePlace), ownPlace: hasOwnPlace(k, sitePlace) }));
  const view: KeywordAdminView = {
    retired: [],
    refusedProposals: [],
    orphans: { count, attachable },
    maxKeywords: MAX_SITE_KEYWORDS,
    tracked,
    sitePlace: countryPhrase(site.country, sitePlace.countryLabel),
    addCost,
  };
  for (const k of rejected) {
    const item = { id: k.id, query: k.query, place: ownPlaceLabel(k, sitePlace) };
    if (isRefusedProposal({ source: k.source, checked: k._count.rankChecks > 0 })) view.refusedProposals.push(item);
    else view.retired.push(item);
  }
  return view;
}
