import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import { alertEmailUpdateSchema, mergeEmailSettings, type AlertEmailSettings } from "./email-logic";

/**
 * Réglages des alertes par e-mail d'un site (SeoSiteAlertSettings.emailEnabled / emailTo). Désactivé par défaut ; sans ligne
 * en base, rien n'est écrit par une lecture. Les autres réglages du site ne sont jamais touchés.
 */

const SELECT = { emailEnabled: true, emailTo: true } as const;

async function assertSiteExists(siteId: string): Promise<void> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

export async function getSiteEmailSettings(siteId: string): Promise<AlertEmailSettings> {
  await assertSiteExists(siteId);
  const row = await prisma.seoSiteAlertSettings.findUnique({ where: { siteId }, select: SELECT });
  return { enabled: row?.emailEnabled ?? false, to: row?.emailTo ?? null };
}

/**
 * Mise à jour PARTIELLE (`enabled`, `to`). Adresse unique, en minuscules, 254 caractères au plus, sans saut de ligne ;
 * activer sans adresse valide, ou enregistrer une adresse invalide, est refusé (400). Renvoie les réglages d'e-mail complets.
 */
export async function updateSiteEmailSettings(siteId: string, input: unknown): Promise<AlertEmailSettings> {
  const update = alertEmailUpdateSchema.parse(input);
  const current = await getSiteEmailSettings(siteId);
  const merged = mergeEmailSettings(current, update);
  if ("error" in merged) throw new HttpError(400, merged.error);
  const { enabled, to } = merged.value;
  const row = await prisma.seoSiteAlertSettings.upsert({
    where: { siteId },
    create: { siteId, emailEnabled: enabled, emailTo: to },
    update: { emailEnabled: enabled, emailTo: to },
    select: SELECT,
  });
  return { enabled: row.emailEnabled, to: row.emailTo };
}
