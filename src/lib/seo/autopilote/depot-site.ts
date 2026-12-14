/**
 * Ce que les étapes de fusion, de déploiement et de retour arrière ont besoin de savoir d'un site : son dépôt GitHub relié et son domaine.
 * Le pont entre le site et le dépôt est `keywordSiteKey` (ProjectRepo.siteId), comme pour les exécuteurs du superviseur.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { prisma as prismaParDefaut } from "@/lib/db";
import { keywordSiteKey } from "../site-keywords";

export interface SiteRepoInfo {
  siteId: string;
  /** « proprietaire/depot ». */
  repo: string;
  /** Branche par défaut connue (relevé du relais) ; null si inconnue : le port la lit sur GitHub. */
  defaultBranch: string | null;
  /** Domaine du site, sans protocole ni « www. » (Site.domain). */
  domain: string;
}

/** Dépôt et domaine d'un site, ou null si le site n'existe plus ou n'a pas de dépôt relié. */
export async function findSiteRepo(siteId: string, client: Pick<PrismaClient, "site" | "projectRepo"> = prismaParDefaut): Promise<SiteRepoInfo | null> {
  const prisma = client;
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true, umamiWebsiteId: true } });
  if (!site) return null;
  const repo = await prisma.projectRepo.findFirst({ where: { siteId: keywordSiteKey(site) }, select: { fullName: true, defaultBranch: true } });
  if (!repo) return null;
  return { siteId: site.id, repo: repo.fullName, defaultBranch: repo.defaultBranch, domain: site.domain };
}
