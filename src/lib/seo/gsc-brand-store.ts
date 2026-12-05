import { prisma } from "@/lib/db";
import { type BrandFilter, type BrandMode, type BrandTermsDto, parseBrandTerms, serializeBrandTerms, suggestBrandTerms } from "./gsc-brand";

function toDto(site: { name: string; domain: string; brandTerms: string | null }): BrandTermsDto {
  return { terms: parseBrandTerms(site.brandTerms) ?? [], saved: site.brandTerms !== null, suggested: suggestBrandTerms(site) };
}

export async function getBrandTerms(siteId: string): Promise<BrandTermsDto | null> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { name: true, domain: true, brandTerms: true } });
  return site ? toDto(site) : null;
}

/**
 * Enregistre les termes (liste vide → null en base). Convention de `sites.ts` : un site archivé reste modifiable
 * (updateSite ne le refuse pas), donc aucun refus ici non plus.
 */
export async function saveBrandTerms(siteId: string, terms: readonly string[]): Promise<BrandTermsDto | null> {
  const current = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!current) return null;
  const site = await prisma.site.update({ where: { id: siteId }, data: { brandTerms: serializeBrandTerms(terms) }, select: { name: true, domain: true, brandTerms: true } });
  return toDto(site);
}

/** Filtre prêt pour les requêtes : les termes ne sont lus que si le mode n'est pas « all ». */
export async function loadBrandFilter(siteId: string, mode: BrandMode): Promise<BrandFilter> {
  if (mode === "all") return { mode, terms: [] };
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { brandTerms: true } });
  return { mode, terms: parseBrandTerms(site?.brandTerms) ?? [] };
}
