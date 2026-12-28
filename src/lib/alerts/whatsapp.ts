import { getEnv } from "@/lib/env";

/**
 * Envoi d'un message WhatsApp SORTANT via ta passerelle. Quatre modes (WHATSAPP_PROVIDER dans .env) :
 *  - evolution : Evolution API  (POST {URL}/message/sendText/{INSTANCE}, en-tête `apikey`)
 *  - twilio    : Twilio WhatsApp (API Messages, authentification Basic)
 *  - webhook   : ton propre endpoint (Baileys, script maison…) : POST JSON { to, message, source }
 *  - openclaw  : aucun appel sortant — le message est mis en FILE D'ATTENTE (WhatsAppMessage OUTBOUND, handled=false)
 *                et c'est le script hôte d'OpenClaw qui le vide (GET puis POST /api/ingest/outbox, jeton INGEST_TOKEN)
 * Les secrets ne quittent jamais .env.
 */

export type GatewayProvider = "evolution" | "twilio" | "webhook" | "openclaw";

/** Fournisseurs joints par HTTP (tous sauf « openclaw », qui passe par la file d'attente). */
export type HttpGatewayConfig =
  | { provider: "evolution"; url: string; apiKey: string; instance: string }
  | { provider: "twilio"; accountSid: string; authToken: string; from: string }
  | { provider: "webhook"; url: string; token?: string };

export type GatewayConfig = HttpGatewayConfig | { provider: "openclaw" };

export interface GatewayStatus {
  configured: boolean;
  provider: GatewayProvider | null;
  /** Ce qu'il manque dans .env pour que l'envoi fonctionne. */
  missing: string[];
}

/** Numéro saisi librement → « +224620000000 » (chiffres, 7 à 15, indicatif pays obligatoire). null si invalide. */
export function normalizeRecipient(input: string | null | undefined): string | null {
  const digits = (input ?? "").replace(/[\s().-]/g, "").replace(/^00/, "+");
  const m = /^\+?(\d{7,15})$/.exec(digits);
  return m ? `+${m[1]}` : null;
}

/** Lit la configuration de la passerelle dans .env ; renvoie aussi ce qui manque pour l'aider à corriger. */
export function readGatewayConfig(env = getEnv()): { config: GatewayConfig | null; status: GatewayStatus } {
  const provider = env.WHATSAPP_PROVIDER;
  if (!provider) return { config: null, status: { configured: false, provider: null, missing: ["WHATSAPP_PROVIDER (evolution, twilio, webhook ou openclaw)"] } };

  // OpenClaw : rien à configurer, c'est le script hôte qui vient chercher les messages.
  if (provider === "openclaw") return { config: { provider }, status: { configured: true, provider, missing: [] } };

  const missing: string[] = [];
  const need = (name: string, value: string | undefined) => {
    if (!value) missing.push(name);
    return value ?? "";
  };
  let config: HttpGatewayConfig;
  if (provider === "evolution") {
    config = { provider, url: need("WHATSAPP_URL", env.WHATSAPP_URL).replace(/\/+$/, ""), apiKey: need("WHATSAPP_TOKEN", env.WHATSAPP_TOKEN), instance: need("WHATSAPP_INSTANCE", env.WHATSAPP_INSTANCE) };
  } else if (provider === "twilio") {
    config = { provider, accountSid: need("TWILIO_ACCOUNT_SID", env.TWILIO_ACCOUNT_SID), authToken: need("TWILIO_AUTH_TOKEN", env.TWILIO_AUTH_TOKEN), from: need("TWILIO_WHATSAPP_FROM", env.TWILIO_WHATSAPP_FROM) };
  } else {
    config = { provider, url: need("WHATSAPP_URL", env.WHATSAPP_URL), token: env.WHATSAPP_TOKEN };
  }
  return { config: missing.length ? null : config, status: { configured: missing.length === 0, provider, missing } };
}

export interface PreparedRequest {
  url: string;
  init: { method: "POST"; headers: Record<string, string>; body: string };
}

/** Construit la requête HTTP pour ce fournisseur (pure : aucun réseau, donc testable). `to` est au format « +chiffres ». */
export function buildGatewayRequest(config: HttpGatewayConfig, to: string, message: string): PreparedRequest {
  switch (config.provider) {
    case "evolution":
      return {
        url: `${config.url}/message/sendText/${encodeURIComponent(config.instance)}`,
        init: { method: "POST", headers: { "Content-Type": "application/json", apikey: config.apiKey }, body: JSON.stringify({ number: to.replace(/^\+/, ""), text: message }) },
      };
    case "twilio": {
      const body = new URLSearchParams({ From: `whatsapp:${normalizeRecipient(config.from) ?? config.from.replace(/^whatsapp:/, "")}`, To: `whatsapp:${to}`, Body: message });
      return {
        url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`,
        init: {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`,
          },
          body: body.toString(),
        },
      };
    }
    case "webhook":
      return {
        url: config.url,
        init: {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(config.token ? { Authorization: `Bearer ${config.token}` } : {}) },
          body: JSON.stringify({ to, message, source: "mission-control" }),
        },
      };
  }
}

export class WhatsAppError extends Error {}

/**
 * Envoie le message (ou, avec le fournisseur « openclaw », l'ajoute à la file d'attente : l'envoi réel est fait plus tard
 * par le script hôte). Lève WhatsAppError avec une explication lisible en cas d'échec.
 */
export async function sendWhatsApp(to: string, message: string, config = readGatewayConfig().config): Promise<void> {
  if (!config) throw new WhatsAppError("Passerelle WhatsApp non configurée sur le serveur.");
  const recipient = normalizeRecipient(to);
  if (!recipient) throw new WhatsAppError("Numéro de destinataire invalide (format international attendu, ex. +224620000000).");

  if (config.provider === "openclaw") {
    // Import différé : la file d'attente a besoin de la base, pas les autres fournisseurs (ni les tests de requêtes).
    const { enqueueOutbox } = await import("@/lib/alerts/outbox");
    await enqueueOutbox(recipient, message);
    return;
  }

  const { url, init } = buildGatewayRequest(config, recipient, message);
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    const e = err as { name?: string; cause?: { code?: string } };
    if (e.name === "TimeoutError") throw new WhatsAppError("La passerelle WhatsApp ne répond pas (délai de 15 s dépassé).");
    throw new WhatsAppError(`Passerelle WhatsApp injoignable (${e.cause?.code ?? "erreur réseau"}). Vérifiez l'adresse de la passerelle sur le serveur.`);
  }
  if (res.ok) return;

  const detail = (await res.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
  if (res.status === 401 || res.status === 403) throw new WhatsAppError(`La passerelle refuse l'accès (${res.status}) : vérifiez la clé ou l'autorisation configurées sur le serveur.`);
  if (res.status === 404) throw new WhatsAppError("Passerelle : adresse ou instance introuvable (404). Vérifiez l'adresse de la passerelle et le nom de l'instance sur le serveur.");
  throw new WhatsAppError(`La passerelle a répondu ${res.status}${detail ? ` : ${detail}` : ""}`);
}
