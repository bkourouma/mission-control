import { notFound } from "next/navigation";
import type { KeywordsScreenContext } from "@/components/seo/keywords-research/api-types";
import { prisma } from "@/lib/db";
import { languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo/locations";

/** Code de lieu proposé quand le pays du site n'est pas connu : la Côte d'Ivoire. */
const FALLBACK_LOCATION_CODE = 2384;

/**
 * Contexte commun des pages de recherche de mots-clés : lieu et langue du site, proposés par défaut dans la barre de
 * recherche. Données sérialisables uniquement (elles traversent la frontière serveur → client). 404 si le site n'existe pas.
 */
export async function loadKeywordsContext(siteId: string): Promise<KeywordsScreenContext> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, country: true, language: true } });
  if (!site) notFound();
  return {
    siteId: site.id,
    locationCode: locationCodeForCountry(site.country) ?? FALLBACK_LOCATION_CODE,
    languageCode: languageCodeFor(site.language),
  };
}
