import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFetchTransport,
  createPagespeedClient,
  getPagespeedKeyState,
  redactSecret,
  runPagespeed,
} from "./pagespeed-client";
import type { PsiTransport, PsiTransportRequest, PsiTransportResponse } from "./types";

const KEY = "AIzaSyTESTSECRET-1234567890";
const URL_PAGE = "https://exemple.test/page";

const ok = (body: unknown = { lighthouseResult: {} }): PsiTransportResponse => ({ status: 200, body, retryAfterMs: null });
const reply = (status: number, body: unknown = null, retryAfterMs: number | null = null): PsiTransportResponse => ({
  status,
  body,
  retryAfterMs,
});

/** Transport simulé : renvoie les réponses dans l'ordre (la dernière se répète), ou lève si c'est une Error. */
function scripted(steps: Array<PsiTransportResponse | Error>) {
  const calls: PsiTransportRequest[] = [];
  const transport: PsiTransport = async (req) => {
    calls.push(req);
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (step instanceof Error) throw step;
    return step;
  };
  return { transport, calls };
}

function makeSleep() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
}

const envBefore = process.env.PAGESPEED_API_KEY;
beforeEach(() => {
  delete process.env.PAGESPEED_API_KEY;
});
afterEach(() => {
  if (envBefore === undefined) delete process.env.PAGESPEED_API_KEY;
  else process.env.PAGESPEED_API_KEY = envBefore;
  vi.restoreAllMocks();
});

describe("createPagespeedClient", () => {
  it("renvoie le corps en cas de succès", async () => {
    const { transport, calls } = scripted([ok({ a: 1 })]);
    const client = createPagespeedClient({ transport, apiKey: null, sleep: makeSleep().sleep });
    expect(await client.run(URL_PAGE, "MOBILE")).toEqual({ ok: true, body: { a: 1 } });
    expect(calls).toHaveLength(1);
  });

  it("transmet la stratégie, la page, la langue et le délai", async () => {
    const { transport, calls } = scripted([ok()]);
    const client = createPagespeedClient({ transport, apiKey: null, sleep: makeSleep().sleep, timeoutMs: 1234 });
    await client.run(URL_PAGE, "MOBILE");
    await client.run(URL_PAGE, "DESKTOP");
    expect(calls.map((c) => c.strategy)).toEqual(["mobile", "desktop"]);
    expect(calls[0]).toMatchObject({ pageUrl: URL_PAGE, locale: "fr", timeoutMs: 1234 });
  });

  it("sérialise les appels lancés ensemble et applique la pause (pas avant le premier)", async () => {
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];
    const transport: PsiTransport = async (req) => {
      active++;
      maxActive = Math.max(maxActive, active);
      order.push(`debut ${req.pageUrl}`);
      await new Promise((r) => setTimeout(r, 5));
      order.push(`fin ${req.pageUrl}`);
      active--;
      return ok();
    };
    const { waits, sleep } = makeSleep();
    const client = createPagespeedClient({ transport, apiKey: null, sleep, pauseMs: 700 });
    const results = await Promise.all([
      client.run("https://a.test/", "MOBILE"),
      client.run("https://b.test/", "MOBILE"),
      client.run("https://c.test/", "DESKTOP"),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(maxActive).toBe(1);
    expect(order).toEqual([
      "debut https://a.test/",
      "fin https://a.test/",
      "debut https://b.test/",
      "fin https://b.test/",
      "debut https://c.test/",
      "fin https://c.test/",
    ]);
    expect(waits).toEqual([700, 700]);
  });

  it("réessaie un 429 sans indication de quota puis réussit", async () => {
    const { transport, calls } = scripted([reply(429, { error: { message: "Trop de requêtes" } }), ok()]);
    const { waits, sleep } = makeSleep();
    const client = createPagespeedClient({ transport, apiKey: null, sleep, baseRetryDelayMs: 100 });
    expect((await client.run(URL_PAGE, "MOBILE")).ok).toBe(true);
    expect(calls).toHaveLength(2);
    expect(waits).toEqual([100]);
  });

  it("réessaie un 5xx puis réussit, avec un délai croissant", async () => {
    const { transport, calls } = scripted([reply(503), reply(500), ok()]);
    const { waits, sleep } = makeSleep();
    const client = createPagespeedClient({ transport, apiKey: null, sleep, baseRetryDelayMs: 100 });
    expect((await client.run(URL_PAGE, "MOBILE")).ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([100, 200]);
  });

  it("abandonne un 5xx persistant après 1 + maxRetries appels", async () => {
    const { transport, calls } = scripted([reply(502, { error: { message: "Bad gateway" } })]);
    const client = createPagespeedClient({ transport, apiKey: null, sleep: makeSleep().sleep, maxRetries: 3 });
    const res = await client.run(URL_PAGE, "MOBILE");
    expect(calls).toHaveLength(4);
    expect(res).toMatchObject({ ok: false, reason: "failed" });
    expect(res.ok === false && res.message).toContain("502");
  });

  it("un 429 persistant sans indication de quota finit en quota", async () => {
    const { transport, calls } = scripted([reply(429)]);
    const client = createPagespeedClient({ transport, apiKey: null, sleep: makeSleep().sleep, maxRetries: 2 });
    const res = await client.run(URL_PAGE, "MOBILE");
    expect(calls).toHaveLength(3);
    expect(res).toMatchObject({ ok: false, reason: "quota" });
  });

  it("arrête tout de suite sur un 429 de quota (RESOURCE_EXHAUSTED), message selon la clé", async () => {
    const body = { error: { status: "RESOURCE_EXHAUSTED", message: "Limite atteinte" } };
    const sans = scripted([reply(429, body)]);
    const sansCle = await createPagespeedClient({ transport: sans.transport, apiKey: null, sleep: makeSleep().sleep }).run(
      URL_PAGE,
      "MOBILE",
    );
    expect(sans.calls).toHaveLength(1);
    expect(sansCle).toMatchObject({ ok: false, reason: "quota" });
    expect(sansCle.ok === false && sansCle.message).toContain("PAGESPEED_API_KEY");

    const avec = scripted([reply(429, { error: { message: "Quota exceeded for quota metric" } })]);
    const avecCle = await createPagespeedClient({ transport: avec.transport, apiKey: KEY, sleep: makeSleep().sleep }).run(
      URL_PAGE,
      "MOBILE",
    );
    expect(avec.calls).toHaveLength(1);
    expect(avecCle).toMatchObject({ ok: false, reason: "quota" });
    expect(avecCle.ok === false && avecCle.message).toContain("quota journalier");
    expect(avecCle.ok === false && avecCle.message).not.toContain(KEY);
  });

  it("respecte Retry-After et le plafonne à 60 s", async () => {
    const { transport } = scripted([reply(503, null, 7_000), reply(503, null, 600_000), ok()]);
    const { waits, sleep } = makeSleep();
    const client = createPagespeedClient({ transport, apiKey: null, sleep, baseRetryDelayMs: 100 });
    expect((await client.run(URL_PAGE, "MOBILE")).ok).toBe(true);
    expect(waits).toEqual([7_000, 60_000]);
  });

  it("ne réessaie pas un 400 et reprend le message de Google nettoyé et tronqué", async () => {
    const long = "x".repeat(500);
    const { transport, calls } = scripted([reply(400, { error: { message: `Page   injoignable ${long}` } })]);
    const res = await createPagespeedClient({ transport, apiKey: null, sleep: makeSleep().sleep }).run(URL_PAGE, "MOBILE");
    expect(calls).toHaveLength(1);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res).toMatchObject({ reason: "failed" });
    expect(res.message).toContain("(code 400)");
    expect(res.message).toContain("Page injoignable");
    expect(res.message.length).toBeLessThan(330);
  });

  it("traite un 403 « limite dépassée » comme un quota, sans réessai", async () => {
    const s = scripted([reply(403, { error: { message: "Daily Limit Exceeded" } })]);
    const r = await createPagespeedClient({ transport: s.transport, apiKey: KEY, sleep: makeSleep().sleep }).run(URL_PAGE, "MOBILE");
    expect(s.calls).toHaveLength(1);
    expect(r.ok === false && r.reason).toBe("quota");
  });

  it("signale une clé refusée sur 403 et une page absente sur 404, sans réessai", async () => {
    const s403 = scripted([reply(403, { error: { message: "API key not valid" } })]);
    const r403 = await createPagespeedClient({ transport: s403.transport, apiKey: KEY, sleep: makeSleep().sleep }).run(
      URL_PAGE,
      "MOBILE",
    );
    expect(s403.calls).toHaveLength(1);
    expect(r403.ok === false && r403.message).toContain("La clé PageSpeed est refusée par Google");
    const s404 = scripted([reply(404)]);
    const r404 = await createPagespeedClient({ transport: s404.transport, apiKey: null, sleep: makeSleep().sleep }).run(
      URL_PAGE,
      "MOBILE",
    );
    expect(s404.calls).toHaveLength(1);
    expect(r404).toMatchObject({ ok: false, reason: "failed" });
  });

  it("traite un statut 200 dont le corps n'est pas un objet JSON comme un échec", async () => {
    for (const body of [null, "texte", [1, 2]]) {
      const { transport } = scripted([ok(body)]);
      const res = await createPagespeedClient({ transport, apiKey: null, sleep: makeSleep().sleep }).run(URL_PAGE, "MOBILE");
      expect(res).toMatchObject({ ok: false, reason: "failed" });
    }
  });

  it("réessaie une erreur du transport puis échoue sans lever d'exception", async () => {
    const retry = scripted([new Error("Délai de 90 s dépassé"), ok()]);
    const reussi = await createPagespeedClient({ transport: retry.transport, apiKey: null, sleep: makeSleep().sleep }).run(
      URL_PAGE,
      "MOBILE",
    );
    expect(reussi.ok).toBe(true);
    expect(retry.calls).toHaveLength(2);

    const dead = scripted([new Error("Délai de 90 s dépassé")]);
    const echec = await createPagespeedClient({ transport: dead.transport, apiKey: null, sleep: makeSleep().sleep }).run(
      URL_PAGE,
      "MOBILE",
    );
    expect(dead.calls).toHaveLength(3);
    expect(echec).toMatchObject({ ok: false, reason: "failed" });
    expect(echec.ok === false && echec.message).toContain("Délai de 90 s dépassé");
  });

  it("une erreur non prévue du transport (non Error) ne fait pas lever run", async () => {
    const transport: PsiTransport = async () => {
      throw "boum";
    };
    const res = await createPagespeedClient({ transport, apiKey: null, sleep: makeSleep().sleep, maxRetries: 0 }).run(
      URL_PAGE,
      "MOBILE",
    );
    expect(res).toMatchObject({ ok: false, reason: "failed" });
  });

  it("une file en échec n'empêche pas l'appel suivant", async () => {
    const { transport } = scripted([reply(400), ok()]);
    const client = createPagespeedClient({ transport, apiKey: null, sleep: makeSleep().sleep });
    const [a, b] = await Promise.all([client.run(URL_PAGE, "MOBILE"), client.run(URL_PAGE, "DESKTOP")]);
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(true);
  });
});

describe("clé d'API", () => {
  it("absente : null est passée au transport et l'état indique un quota réduit", async () => {
    const { transport, calls } = scripted([ok()]);
    const client = createPagespeedClient({ transport, sleep: makeSleep().sleep });
    await client.run(URL_PAGE, "MOBILE");
    expect(calls[0].apiKey).toBeNull();
    const state = getPagespeedKeyState();
    expect(state.configured).toBe(false);
    expect(state.message).toContain("PAGESPEED_API_KEY");
  });

  it("une valeur vide ou blanche est considérée absente", async () => {
    process.env.PAGESPEED_API_KEY = "   ";
    expect(getPagespeedKeyState().configured).toBe(false);
    const { transport, calls } = scripted([ok()]);
    await createPagespeedClient({ transport, sleep: makeSleep().sleep }).run(URL_PAGE, "MOBILE");
    expect(calls[0].apiKey).toBeNull();
  });

  it("présente : lue à chaque appel dans l'environnement, état sans message ni valeur", async () => {
    const { transport, calls } = scripted([ok()]);
    const client = createPagespeedClient({ transport, sleep: makeSleep().sleep });
    await client.run(URL_PAGE, "MOBILE");
    process.env.PAGESPEED_API_KEY = KEY;
    await client.run(URL_PAGE, "MOBILE");
    expect(calls.map((c) => c.apiKey)).toEqual([null, KEY]);
    const state = getPagespeedKeyState();
    expect(state).toEqual({ configured: true, message: null });
    expect(JSON.stringify(state)).not.toContain(KEY);
  });

  it("la clé passée en option prime sur l'environnement", async () => {
    process.env.PAGESPEED_API_KEY = "autre";
    const { transport, calls } = scripted([ok()]);
    await createPagespeedClient({ transport, apiKey: KEY, sleep: makeSleep().sleep }).run(URL_PAGE, "MOBILE");
    expect(calls[0].apiKey).toBe(KEY);
  });

  it("redactSecret masque la clé et les sous-chaînes key=…", () => {
    expect(redactSecret(`erreur ${KEY} ici`, KEY)).toBe("erreur *** ici");
    const masque = redactSecret("GET https://x.test/run?url=a&key=Abc123&strategy=mobile", null);
    expect(masque).not.toContain("Abc123");
    expect(masque).toContain("strategy=mobile");
    expect(redactSecret("rien", null)).toBe("rien");
  });

  it("la clé n'apparaît dans aucun résultat, console ni exception, même renvoyée par Google ou le transport", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const url = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=a&key=${KEY}`;
    const scenarios: Array<Array<PsiTransportResponse | Error>> = [
      [reply(400, { error: { message: `Bad request ${url}` } })],
      [reply(403, { error: { message: `Key ${KEY} refused` } })],
      [reply(429, { error: { status: "RESOURCE_EXHAUSTED", message: `Quota for ${KEY}` } })],
      [reply(429, { error: { message: `Slow down ${KEY}` } })],
      [reply(500, { error: { message: `Oups key=${KEY}` } })],
      [new Error(`fetch failed ${url}`)],
      [new Error(KEY)],
    ];
    for (const steps of scenarios) {
      const { transport } = scripted(steps);
      const res = await createPagespeedClient({ transport, apiKey: KEY, sleep: makeSleep().sleep }).run(URL_PAGE, "MOBILE");
      expect(res.ok).toBe(false);
      expect(JSON.stringify(res)).not.toContain(KEY);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("runPagespeed", () => {
  it("avec options, utilise un client neuf", async () => {
    const { transport, calls } = scripted([ok({ z: 1 })]);
    const res = await runPagespeed(URL_PAGE, "DESKTOP", { transport, apiKey: null, sleep: makeSleep().sleep });
    expect(res).toEqual({ ok: true, body: { z: 1 } });
    expect(calls[0].strategy).toBe("desktop");
  });
});

describe("createFetchTransport (serveur HTTP local)", () => {
  let server: Server;
  let endpoint: string;
  let handler: (req: IncomingMessage, res: import("node:http").ServerResponse) => void;
  const received: URL[] = [];
  const receivedHeaders: IncomingMessage["headers"][] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      received.push(new URL(req.url ?? "/", "http://127.0.0.1"));
      receivedHeaders.push(req.headers);
      handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/runPagespeed`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  beforeEach(() => {
    received.length = 0;
    receivedHeaders.length = 0;
  });

  const baseReq = (over: Partial<PsiTransportRequest> = {}): PsiTransportRequest => ({
    pageUrl: "https://exemple.test/a?b=1",
    strategy: "mobile",
    locale: "fr",
    apiKey: KEY,
    timeoutMs: 5000,
    ...over,
  });

  it("envoie les bons paramètres et décode le JSON", async () => {
    handler = (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ hello: "monde" }));
    };
    const out = await createFetchTransport({ endpoint })(baseReq());
    expect(out).toEqual({ status: 200, body: { hello: "monde" }, retryAfterMs: null });
    const p = received[0].searchParams;
    expect(p.get("url")).toBe("https://exemple.test/a?b=1");
    expect(p.get("strategy")).toBe("mobile");
    expect(p.get("category")).toBe("performance");
    expect(p.get("locale")).toBe("fr");
    expect(p.has("key")).toBe(false);
    expect(received[0].href).not.toContain(KEY);
    expect(receivedHeaders[0]["x-goog-api-key"]).toBe(KEY);
  });

  it("n'envoie ni paramètre key ni en-tête de clé sans clé", async () => {
    handler = (_req, res) => res.end("{}");
    await createFetchTransport({ endpoint })(baseReq({ apiKey: null, strategy: "desktop" }));
    expect(received[0].searchParams.has("key")).toBe(false);
    expect(receivedHeaders[0]["x-goog-api-key"]).toBeUndefined();
    expect(received[0].searchParams.get("strategy")).toBe("desktop");
  });

  it("renvoie body null pour un corps non JSON et convertit Retry-After (secondes puis date)", async () => {
    handler = (_req, res) => {
      res.writeHead(429, { "retry-after": "12" });
      res.end("pas du json");
    };
    const secondes = await createFetchTransport({ endpoint })(baseReq());
    expect(secondes).toEqual({ status: 429, body: null, retryAfterMs: 12_000 });

    handler = (_req, res) => {
      res.writeHead(503, { "retry-after": new Date(Date.now() + 30_000).toUTCString() });
      res.end("{}");
    };
    const date = await createFetchTransport({ endpoint })(baseReq());
    expect(date.retryAfterMs).toBeGreaterThan(20_000);
    expect(date.retryAfterMs).toBeLessThanOrEqual(30_000);
  });

  it("lève un message français sans clé ni adresse sur un délai dépassé", async () => {
    handler = () => {
      /* ne répond jamais */
    };
    const err = await createFetchTransport({ endpoint })(baseReq({ timeoutMs: 60 })).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err?.message).toBe("Délai de 1 s dépassé");
    expect(receivedHeaders[0]["x-goog-api-key"]).toBe(KEY);
    expect(err?.message).not.toContain(KEY);
    expect(err?.message).not.toContain("127.0.0.1");
    server.closeAllConnections();
  });

  it("lève « Connexion impossible » sans clé quand rien n'écoute", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const err = await createFetchTransport({ endpoint: `http://127.0.0.1:${port}/x` })(baseReq()).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err?.message).toBe("Connexion impossible à PageSpeed");
    expect(err?.message).not.toContain(KEY);
  });

  it("intégré au client : 429 avec Retry-After réessayé, clé jamais dans le message final", async () => {
    let n = 0;
    handler = (_req, res) => {
      n++;
      if (n === 1) {
        res.writeHead(429, { "retry-after": "3", "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `Trop vite ${KEY}` } }));
      } else {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: `Refusé key=${KEY}` } }));
      }
    };
    const { waits, sleep } = makeSleep();
    const res = await createPagespeedClient({ transport: createFetchTransport({ endpoint }), apiKey: KEY, sleep }).run(
      URL_PAGE,
      "MOBILE",
    );
    expect(waits).toEqual([3000]);
    expect(receivedHeaders.every((h) => h["x-goog-api-key"] === KEY)).toBe(true);
    expect(received.every((u) => !u.href.includes(KEY))).toBe(true);
    expect(res).toMatchObject({ ok: false, reason: "failed" });
    expect(JSON.stringify(res)).not.toContain(KEY);
  });
});
