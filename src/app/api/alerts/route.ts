import { prisma } from "@/lib/db";
import { effectiveRecipient, getAlertSettings } from "@/lib/alerts/settings";
import { readGatewayConfig } from "@/lib/alerts/whatsapp";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** État complet de la page Alertes : réglages, état de la passerelle (.env), destinataire effectif et historique récent. */
export const GET = apiHandler(async () => {
  const [settings, log] = await Promise.all([
    getAlertSettings(),
    prisma.alertLog.findMany({ orderBy: { updatedAt: "desc" }, take: 25 }),
  ]);
  const { status } = readGatewayConfig();
  return Response.json({
    settings: {
      enabled: settings.enabled,
      recipient: settings.recipient,
      alertEmail: settings.alertEmail,
      emailMinPriority: settings.emailMinPriority,
      alertBlocked: settings.alertBlocked,
      alertOverdue: settings.alertOverdue,
      alertTaskError: settings.alertTaskError,
      alertVpsOffline: settings.alertVpsOffline,
      alertCiFailed: settings.alertCiFailed,
      alertStale: settings.alertStale,
      alertDueSoon: settings.alertDueSoon,
      morningDigest: settings.morningDigest,
      alertYoutube: settings.alertYoutube,
      alertSeo: settings.alertSeo,
      youtubeWeekly: settings.youtubeWeekly,
      alertAutopilot: settings.alertAutopilot,
      autopilotWeekly: settings.autopilotWeekly,
      digestTime: settings.digestTime,
      quietEnabled: settings.quietEnabled,
      quietStart: settings.quietStart,
      quietEnd: settings.quietEnd,
    },
    gateway: status,
    effectiveRecipient: effectiveRecipient(settings),
    log: log.map((l) => ({ id: l.id, kind: l.kind, text: l.text, status: l.status, attempts: l.attempts, error: l.error, at: l.updatedAt.toISOString() })),
  });
});
