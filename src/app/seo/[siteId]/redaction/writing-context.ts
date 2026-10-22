import { notFound } from "next/navigation";
import type { WritingScreenContext } from "@/components/seo/writing/api-types";
import { prisma } from "@/lib/db";

/**
 * Contexte commun des pages de rédaction : identifiant et domaine du site (le domaine sert à reconnaître les liens internes).
 * Données sérialisables uniquement. 404 si le site n'existe pas.
 */
export async function loadWritingContext(siteId: string): Promise<WritingScreenContext> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true } });
  if (!site) notFound();
  return { siteId: site.id, siteDomain: site.domain };
}
