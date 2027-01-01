import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import {
  DEFAULT_SITE_ALERT_SETTINGS,
  disabledAlertKinds,
  parseAlertDetail,
  serializeAlertDetail,
  siteAlertSettingsUpdateSchema,
  type SeoAlertKind,
  type SiteAlertSettings,
} from "./types";

/**
 * Réglages des alertes d'un site. Sans ligne en base, les valeurs par défaut du contrat s'appliquent ; la ligne n'est créée
 * qu'au premier enregistrement (jamais par une simple lecture).
 */

export const RULE_DISABLED_NOTE = "Règle désactivée dans les réglages.";
const MAX_NOTE_LENGTH = 500;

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

function withDisabledNote(rawDetail: string): string {
  const detail = parseAlertDetail(rawDetail);
  const existing = detail.note?.trim();
  if (existing?.includes("Règle désactivée dans les réglages")) return serializeAlertDetail(detail);
  const maxExisting = MAX_NOTE_LENGTH - RULE_DISABLED_NOTE.length - 1;
  const note = existing
    ? `${existing.length > maxExisting ? `${existing.slice(0, maxExisting - 1).trimEnd()}…` : existing} ${RULE_DISABLED_NOTE}`
    : RULE_DISABLED_NOTE;
  return serializeAlertDetail({ ...detail, note });
}

/**
 * Résout immédiatement et de façon synchrone toutes les alertes OPEN/SEEN d'un site dont le type vient d'être désactivé
 * dans ses réglages. Les alertes déjà RESOLVED (manuellement ou automatiquement) ne sont jamais modifiées.
 */
export async function resolveDisabledAlerts(
  tx: Prisma.TransactionClient,
  siteId: string,
  disabledKinds: readonly SeoAlertKind[],
  now: Date = new Date(),
): Promise<number> {
  if (disabledKinds.length === 0) return 0;
  const rows = await tx.seoAlert.findMany({
    where: { siteId, kind: { in: [...disabledKinds] }, status: { in: ["OPEN", "SEEN"] } },
    select: { id: true, detail: true },
  });
  for (const row of rows) {
    await tx.seoAlert.update({
      where: { id: row.id },
      data: {
        status: "RESOLVED",
        resolvedAt: now,
        autoResolved: true,
        detail: withDisabledNote(row.detail),
      },
    });
  }
  return rows.length;
}

/** Réglages complets du site, ou les valeurs par défaut s'il n'a pas encore de ligne (sans la créer). 404 si le site n'existe pas. */
export async function getSiteAlertSettings(siteId: string): Promise<SiteAlertSettings> {
  await assertSiteExists(siteId);
  const row = await prisma.seoSiteAlertSettings.findUnique({ where: { siteId }, select: SELECT });
  return row ?? { ...DEFAULT_SITE_ALERT_SETTINGS };
}

/**
 * Mise à jour PARTIELLE : seuls les champs fournis changent, les autres gardent leur valeur (ou la valeur par défaut à la
 * première écriture). Une valeur invalide lève une erreur zod (400). Si un ou plusieurs types d'alertes sont désactivés,
 * leurs alertes OPEN/SEEN sont résolues immédiatement dans la même transaction. Renvoie les réglages complets.
 */
export async function updateSiteAlertSettings(siteId: string, input: unknown, now: Date = new Date()): Promise<SiteAlertSettings> {
  const patch = siteAlertSettingsUpdateSchema.parse(input);
  await assertSiteExists(siteId);
  return prisma.$transaction(async (tx) => {
    const settings = await tx.seoSiteAlertSettings.upsert({ where: { siteId }, create: { siteId, ...patch }, update: patch, select: SELECT });
    const disabled = disabledAlertKinds(settings);
    if (disabled.length > 0) await resolveDisabledAlerts(tx, siteId, disabled, now);
    return settings;
  });
}
