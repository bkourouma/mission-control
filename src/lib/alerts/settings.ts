import type { AlertSettings } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";
import type { AlertSettingsPatch } from "@/lib/schemas";
import { normalizeRecipient } from "@/lib/alerts/whatsapp";

/** Réglages uniques des alertes (créés au premier accès). */
export async function getAlertSettings(): Promise<AlertSettings> {
  return prisma.alertSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
}

/** Destinataire effectif : celui de la page Alertes, sinon WHATSAPP_TO du .env. */
export function effectiveRecipient(settings: Pick<AlertSettings, "recipient">): string | null {
  return normalizeRecipient(settings.recipient) ?? normalizeRecipient(getEnv().WHATSAPP_TO);
}

export async function updateAlertSettings(patch: AlertSettingsPatch): Promise<AlertSettings> {
  const current = await getAlertSettings();
  const data: Record<string, unknown> = { ...patch };

  if (patch.recipient !== undefined) {
    if (patch.recipient === null || patch.recipient.trim() === "") data.recipient = null;
    else {
      const n = normalizeRecipient(patch.recipient);
      if (!n) throw new HttpError(400, "Numéro invalide : utilisez le format international, ex. +224620000000.");
      data.recipient = n;
    }
  }
  // À l'activation on repart de zéro : les situations déjà existantes ne déclenchent pas d'alerte.
  if (patch.enabled === true && !current.enabled) data.enabledSince = new Date();
  if (patch.enabled === true && !effectiveRecipient({ recipient: (data.recipient as string | null | undefined) ?? current.recipient })) {
    throw new HttpError(400, "Renseignez d'abord le numéro WhatsApp qui recevra les alertes.");
  }
  return prisma.alertSettings.update({ where: { id: "default" }, data });
}
