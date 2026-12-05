import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { prisma } from "@/lib/db";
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
}

const empty: KeywordAdminView = { retired: [], refusedProposals: [], orphans: { count: 0, attachable: 0 }, maxKeywords: MAX_SITE_KEYWORDS };

/** Un REJECTED est une proposition refusée s'il vient de l'Agent et n'a jamais été relevé ; sinon il est retiré. */
export function isRefusedProposal(keyword: { source: string; checked: boolean }): boolean {
  return keyword.source === "agent" && !keyword.checked;
}

export async function loadKeywordAdmin(siteId: string): Promise<KeywordAdminView> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true, country: true } });
  if (!site) return empty;
  const siteLocation = locationCodeForCountry(site.country) ?? null;
  const [rejected, count, attachable] = await Promise.all([
    prisma.seoKeyword.findMany({
      where: { seoSiteId: site.id, status: "REJECTED" },
      select: { id: true, query: true, source: true, locationCode: true, locationLabel: true, _count: { select: { rankChecks: true } } },
      orderBy: { query: "asc" },
    }),
    countOrphanKeywords(),
    countAttachableOrphans(site),
  ]);
  const view: KeywordAdminView = { retired: [], refusedProposals: [], orphans: { count, attachable }, maxKeywords: MAX_SITE_KEYWORDS };
  for (const k of rejected) {
    const differs = k.locationCode !== null && k.locationCode !== siteLocation;
    const item = { id: k.id, query: k.query, place: differs ? k.locationLabel?.trim() || `Lieu ${k.locationCode}` : null };
    if (isRefusedProposal({ source: k.source, checked: k._count.rankChecks > 0 })) view.refusedProposals.push(item);
    else view.retired.push(item);
  }
  return view;
}
