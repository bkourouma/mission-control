import { createServer, type IncomingMessage, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildGatewayRequest, normalizeRecipient, readGatewayConfig, sendWhatsApp, WhatsAppError, type HttpGatewayConfig } from "@/lib/alerts/whatsapp";

describe("normalizeRecipient", () => {
  it("accepte les écritures usuelles", () => {
    expect(normalizeRecipient("+224 62 00 00 00")).toBe("+22462000000");
    expect(normalizeRecipient("00224620000000")).toBe("+224620000000");
    expect(normalizeRecipient("(224) 620-000-000")).toBe("+224620000000");
  });
  it("refuse ce qui n'est pas un numéro international", () => {
    for (const bad of ["", "abc", "12345", "+1234567890123456", null, undefined]) expect(normalizeRecipient(bad)).toBeNull();
  });
});

describe("readGatewayConfig", () => {
  const env = (o: Record<string, string | undefined>) => ({ ...o }) as never;
  it("dit précisément ce qui manque", () => {
    expect(readGatewayConfig(env({})).status).toMatchObject({ configured: false, provider: null });
    expect(readGatewayConfig(env({ WHATSAPP_PROVIDER: "evolution", WHATSAPP_URL: "https://evo" })).status.missing).toEqual(["WHATSAPP_TOKEN", "WHATSAPP_INSTANCE"]);
    expect(readGatewayConfig(env({ WHATSAPP_PROVIDER: "twilio" })).status.missing).toEqual(["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_WHATSAPP_FROM"]);
  });
  it("openclaw : aucune URL ni jeton requis, toujours configuré", () => {
    const { config, status } = readGatewayConfig(env({ WHATSAPP_PROVIDER: "openclaw" }));
    expect(config).toEqual({ provider: "openclaw" });
    expect(status).toEqual({ configured: true, provider: "openclaw", missing: [] });
  });
  it("la liste des fournisseurs possibles cite openclaw quand rien n'est réglé", () => {
    expect(readGatewayConfig(env({})).status.missing[0]).toContain("openclaw");
  });
  it("renvoie la configuration quand tout est présent (slash final retiré)", () => {
    const { config, status } = readGatewayConfig(env({ WHATSAPP_PROVIDER: "evolution", WHATSAPP_URL: "https://evo.exemple.com/", WHATSAPP_TOKEN: "k", WHATSAPP_INSTANCE: "main" }));
    expect(status.configured).toBe(true);
    expect(config).toEqual({ provider: "evolution", url: "https://evo.exemple.com", apiKey: "k", instance: "main" });
  });
});

describe("buildGatewayRequest", () => {
  it("Evolution API : chemin, clé API, numéro sans « + »", () => {
    const r = buildGatewayRequest({ provider: "evolution", url: "https://evo.x", apiKey: "K", instance: "ma instance" }, "+224620000000", "Salut");
    expect(r.url).toBe("https://evo.x/message/sendText/ma%20instance");
    expect(r.init.headers.apikey).toBe("K");
    expect(JSON.parse(r.init.body)).toEqual({ number: "224620000000", text: "Salut" });
  });
  it("Twilio : URL du compte, Basic auth, préfixe whatsapp:", () => {
    const r = buildGatewayRequest({ provider: "twilio", accountSid: "AC123", authToken: "tok", from: "+14155238886" }, "+224620000000", "Salut & à toi");
    expect(r.url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json");
    expect(r.init.headers.Authorization).toBe(`Basic ${Buffer.from("AC123:tok").toString("base64")}`);
    const body = new URLSearchParams(r.init.body);
    expect(body.get("From")).toBe("whatsapp:+14155238886");
    expect(body.get("To")).toBe("whatsapp:+224620000000");
    expect(body.get("Body")).toBe("Salut & à toi");
  });
  it("Twilio accepte un « from » déjà préfixé", () => {
    const r = buildGatewayRequest({ provider: "twilio", accountSid: "AC", authToken: "t", from: "whatsapp:+14155238886" }, "+224620000000", "x");
    expect(new URLSearchParams(r.init.body).get("From")).toBe("whatsapp:+14155238886");
  });
  it("Webhook : JSON { to, message, source } et Bearer facultatif", () => {
    const withToken = buildGatewayRequest({ provider: "webhook", url: "https://h/x", token: "T" }, "+224620000000", "Yo");
    expect(withToken.init.headers.Authorization).toBe("Bearer T");
    expect(JSON.parse(withToken.init.body)).toEqual({ to: "+224620000000", message: "Yo", source: "mission-control" });
    expect(buildGatewayRequest({ provider: "webhook", url: "https://h/x" }, "+224620000000", "Yo").init.headers.Authorization).toBeUndefined();
  });
});

describe("sendWhatsApp (contre un vrai serveur HTTP local)", () => {
  let server: Server;
  let base: string;
  const seen: { path: string; headers: IncomingMessage["headers"]; body: string }[] = [];
  let respond: { status: number; body: string } = { status: 200, body: "{}" };

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        seen.push({ path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString() });
        res.writeHead(respond.status, { "Content-Type": "application/json" }).end(respond.body);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const evo = (): HttpGatewayConfig => ({ provider: "evolution", url: base, apiKey: "K", instance: "main" });

  it("envoie réellement la requête attendue", async () => {
    respond = { status: 201, body: "{}" };
    seen.length = 0;
    await sendWhatsApp("+224 620 000 000", "Bonjour", evo());
    expect(seen).toHaveLength(1);
    expect(seen[0].path).toBe("/message/sendText/main");
    expect(seen[0].headers.apikey).toBe("K");
    expect(JSON.parse(seen[0].body)).toEqual({ number: "224620000000", text: "Bonjour" });
  });

  it("explique les refus : clé invalide, instance inconnue, erreur serveur", async () => {
    respond = { status: 401, body: "unauthorized" };
    await expect(sendWhatsApp("+224620000000", "x", evo())).rejects.toThrow(/refuse l'accès \(401\)/);
    respond = { status: 404, body: "" };
    await expect(sendWhatsApp("+224620000000", "x", evo())).rejects.toThrow(/introuvable \(404\)/);
    respond = { status: 500, body: "boom interne" };
    await expect(sendWhatsApp("+224620000000", "x", evo())).rejects.toThrow(/répondu 500 : boom interne/);
  });

  it("openclaw : n'appelle aucun serveur (file d'attente) et refuse un numéro invalide avant d'enfiler", async () => {
    seen.length = 0;
    await expect(sendWhatsApp("pas un numéro", "x", { provider: "openclaw" })).rejects.toThrow(/Numéro de destinataire invalide/);
    expect(seen).toHaveLength(0);
  });

  it("passerelle injoignable, numéro invalide, pas de configuration", async () => {
    await expect(sendWhatsApp("+224620000000", "x", { provider: "webhook", url: "http://127.0.0.1:9/none" })).rejects.toThrow(/injoignable/);
    await expect(sendWhatsApp("pas un numéro", "x", evo())).rejects.toThrow(/Numéro de destinataire invalide/);
    await expect(sendWhatsApp("+224620000000", "x", null)).rejects.toBeInstanceOf(WhatsAppError);
  });
});
