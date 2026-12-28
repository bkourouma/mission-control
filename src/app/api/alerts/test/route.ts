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
  if (!config) throw new HttpError(400, `Passerelle WhatsApp non configurée sur le serveur : ${status.missing.length} réglage(s) manquant(s). Demandez à la personne qui gère le serveur de les compléter.`);
  const to = effectiveRecipient(await getAlertSettings());
  if (!to) throw new HttpError(400, "Renseignez d'abord le numéro WhatsApp qui recevra les alertes.");
  try {
    await sendWhatsApp(to, "✅ Mission Control — test d'alerte réussi. Vous recevrez ici les alertes que vous avez activées.", config);
  } catch (err) {
    throw new HttpError(502, err instanceof WhatsAppError ? err.message : `Envoi impossible : ${(err as Error).message}`);
  }
  return Response.json({ ok: true, to, queued: config.provider === "openclaw" });
});
