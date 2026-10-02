import { effectiveRecipient, getAlertSettings } from "@/lib/alerts/settings";
import { readGatewayConfig, sendWhatsApp, WhatsAppError } from "@/lib/alerts/whatsapp";
import { apiHandler, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * « Envoyer un message de test » : vérifie la passerelle et le numéro, sans attendre une vraie alerte.
 * Avec le fournisseur openclaw, le test est mis en file d'attente (`queued: true`) : il part quand le script hôte passe.
 */
export const POST = apiHandler(async () => {
  const { config, status } = readGatewayConfig();
  if (!config) throw new HttpError(400, `Passerelle non configurée. Il manque dans .env : ${status.missing.join(", ")}.`);
  const to = effectiveRecipient(await getAlertSettings());
  if (!to) throw new HttpError(400, "Renseigne d'abord le numéro WhatsApp qui recevra les alertes.");
  try {
    await sendWhatsApp(to, "✅ Mission Control — test d'alerte réussi. Tu recevras ici les alertes que tu as activées.", config);
  } catch (err) {
    throw new HttpError(502, err instanceof WhatsAppError ? err.message : `Envoi impossible : ${(err as Error).message}`);
  }
  return Response.json({ ok: true, to, queued: config.provider === "openclaw" });
});
