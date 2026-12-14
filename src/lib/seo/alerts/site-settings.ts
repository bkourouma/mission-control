import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { DEFAULT_SITE_ALERT_SETTINGS, siteAlertSettingsUpdateSchema, type SiteAlertSettings } from "./types";

/**
 * Réglages des alertes d'un site. Sans ligne en base, les valeurs par défaut du contrat s'appliquent ; la ligne n'est créée
 * qu'au premier enregistrement (jamais par une simple lecture).
 */

const SELECT = {
  enabled: true,
  pageError: true,
  positionDrop: true,
  leaveTop10: true,
  newKeywords: true,
  trafficDrop: true,
  newBlockingIssue: true,
  competitorAhead: true,
  cannibalisation: true,
  weeklyDigest: true,
  taskReminders: true,
  positionDropPlaces: true,
  cannibalisationPlaces: true,
  trafficDropPct: true,
  trafficMinClicks: true,
  newKeywordMinImpressions: true,
  priorityTag: true,
} as const;

async function assertSiteExists(siteId: string): Promise<void> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

/** Réglages complets du site, ou les valeurs par défaut s'il n'a pas encore de ligne (sans la créer). 404 si le site n'existe pas. */
export async function getSiteAlertSettings(siteId: string): Promise<SiteAlertSettings> {
  await assertSiteExists(siteId);
  const row = await prisma.seoSiteAlertSettings.findUnique({ where: { siteId }, select: SELECT });
  return row ?? { ...DEFAULT_SITE_ALERT_SETTINGS };
}

/**
 * Mise à jour PARTIELLE : seuls les champs fournis changent, les autres gardent leur valeur (ou la valeur par défaut à la
 * première écriture). Une valeur invalide lève une erreur zod (400). Renvoie les réglages complets.
 */
export async function updateSiteAlertSettings(siteId: string, input: unknown): Promise<SiteAlertSettings> {
  const patch = siteAlertSettingsUpdateSchema.parse(input);
  await assertSiteExists(siteId);
  return prisma.seoSiteAlertSettings.upsert({ where: { siteId }, create: { siteId, ...patch }, update: patch, select: SELECT });
}
