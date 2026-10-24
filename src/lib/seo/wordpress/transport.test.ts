import { afterEach, describe, expect, it } from "vitest";
import { startFakeWordPress, type FakeWordPress } from "./fake-wordpress-server";
import { createWordPressTransport } from "./transport";
import { WordPressError, type WordPressErrorCode } from "./types";

const PASSWORD = "abcd efgh ijkl mnop";
const AUTH = `Basic ${Buffer.from(`editeur:${PASSWORD}`, "utf8").toString("base64")}`;

const servers: FakeWordPress[] = [];
async function fake(opts?: Parameters<typeof startFakeWordPress>[0]) {
  const s = await startFakeWordPress(opts);
  servers.push(s);
  return s;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

async function failure(p: Promise<unknown>): Promise<WordPressError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(WordPressError);
    return e as WordPressError;
  }
  throw new Error("Une erreur était attendue.");
}
const codeOf = async (p: Promise<unknown>): Promise<WordPressErrorCode> => (await failure(p)).code;

const local = () => createWordPressTransport({ allowLocal: true });

describe("transport : requêtes de base", () => {
  it("GET avec Authorization sur un hôte local autorisé", async () => {
    const wp = await fake();
    const res = await local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/wp/v2/users/me`, headers: { Authorization: AUTH } });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).name).toBe("Éditeur");
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["set-cookie"]).toBeUndefined();
    const sent = wp.requests[0];
    expect(sent.headers.accept).toBe("application/json");
    expect(sent.headers["user-agent"]).toBe("MissionControl-WordPress/1.0");
    expect(sent.headers.authorization).toBe(AUTH);
    expect(sent.headers.cookie).toBeUndefined();
  });

  it("POST JSON reçu intact (UTF-8, Content-Length exact)", async () => {
    const wp = await fake();
    const payload = { title: "Été à Abidjan « test »", content: "<p>Café ☕ — 日本</p>", excerpt: "", categories: [1], tags: [2, 3] };
    const body = JSON.stringify(payload);
    const res = await local().send({ method: "POST", url: `${wp.baseUrl}/wp-json/wp/v2/posts`, headers: { Authorization: AUTH }, body });
    expect(res.status).toBe(201);
    const sent = wp.requests[0];
    expect(sent.body).toEqual(payload);
    expect(sent.headers["content-type"]).toBe("application/json");
    expect(sent.headers["content-length"]).toBe(String(Buffer.byteLength(body, "utf8")));
    const created = JSON.parse(res.body);
    expect(created.status).toBe("draft");
    expect(created.title.raw).toBe(payload.title);
    expect(created.link).toBe(`${wp.baseUrl}/?p=${created.id}`);
  });

  it("ne transmet pas un en-tête Cookie fourni par l'appelant", async () => {
    const wp = await fake();
    await local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/`, headers: { Cookie: "a=b" } });
    expect(wp.requests[0].headers.cookie).toBeUndefined();
  });

  it("ne suit jamais une redirection", async () => {
    const target = await fake();
    const wp = await fake({ redirectTo: `${target.baseUrl}/wp-json/` });
    const res = await local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/wp/v2/users/me`, headers: { Authorization: AUTH } });
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(`${target.baseUrl}/wp-json/`);
    expect(target.requests).toHaveLength(0);
  });

  it("renvoie les statuts d'erreur tels quels", async () => {
    const wp = await fake({ forceStatus: { posts: 429 } });
    const res = await local().send({ method: "POST", url: `${wp.baseUrl}/wp-json/wp/v2/posts`, headers: { Authorization: AUTH }, body: "{}" });
    expect(res.status).toBe(429);
  });
});

describe("transport : garde réseau", () => {
  it("hôte local refusé sans allowLocal", async () => {
    const wp = await fake();
    const t = createWordPressTransport();
    expect(await codeOf(t.send({ method: "GET", url: `${wp.baseUrl}/wp-json/` }))).toBe("BLOCKED_ADDRESS");
    expect(wp.requests).toHaveLength(0);
  });

  it.each(["10.0.0.1", "169.254.169.254", "::1", "192.168.0.10"])("hôte public résolu vers %s : BLOCKED_ADDRESS sans connexion", async (address) => {
    const wp = await fake();
    let calls = 0;
    const t = createWordPressTransport({
      allowLocal: true,
      testHooks: {
        lookup: async () => {
          calls++;
          return [{ address, family: address.includes(":") ? 6 : 4 }];
        },
      },
    });
    const err = await failure(t.send({ method: "GET", url: "https://site-public.test/wp-json/", headers: { Authorization: AUTH } }));
    expect(err.code).toBe("BLOCKED_ADDRESS");
    expect(calls).toBe(1);
    expect(wp.requests).toHaveLength(0);
  });

  it("une seule adresse non publique parmi plusieurs suffit à refuser", async () => {
    const t = createWordPressTransport({
      testHooks: { lookup: async () => [{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.1", family: 4 }] },
    });
    expect(await codeOf(t.send({ method: "GET", url: "https://rebind.test/wp-json/" }))).toBe("BLOCKED_ADDRESS");
  });

  it("DNS rebinding : une seule résolution, connexion sur l'adresse validée", async () => {
    const wp = await fake();
    const port = new URL(wp.baseUrl).port;
    let calls = 0;
    const t = createWordPressTransport({
      allowLocal: true,
      testHooks: {
        lookup: async () => {
          calls++;
          // Première résolution : bouclage valide ; une seconde renverrait une adresse interne.
          return calls === 1 ? [{ address: "127.0.0.1", family: 4 }] : [{ address: "169.254.169.254", family: 4 }];
        },
      },
    });
    const res = await t.send({ method: "GET", url: `http://localhost:${port}/wp-json/` });
    expect(res.status).toBe(200);
    expect(calls).toBe(1);
    expect(wp.requests).toHaveLength(1);
  });

  it("hôte local : toutes les adresses doivent être de bouclage", async () => {
    const t = createWordPressTransport({
      allowLocal: true,
      testHooks: { lookup: async () => [{ address: "127.0.0.1", family: 4 }, { address: "10.0.0.5", family: 4 }] },
    });
    expect(await codeOf(t.send({ method: "GET", url: "http://localhost:8080/wp-json/" }))).toBe("BLOCKED_ADDRESS");
  });

  it("IP littérale non publique refusée sans résolution", async () => {
    const t = createWordPressTransport({ allowLocal: true });
    expect(await codeOf(t.send({ method: "GET", url: "https://10.1.2.3/wp-json/" }))).toBe("BLOCKED_ADDRESS");
    expect(await codeOf(t.send({ method: "GET", url: "https://[fd00::1]/wp-json/" }))).toBe("BLOCKED_ADDRESS");
  });

  it("hôte public : seuls les ports 80 et 443", async () => {
    let calls = 0;
    const t = createWordPressTransport({ testHooks: { lookup: async () => (calls++, [{ address: "93.184.216.34", family: 4 as const }]) } });
    expect(await codeOf(t.send({ method: "GET", url: "https://exemple.test:8443/wp-json/" }))).toBe("BAD_PORT");
    expect(await codeOf(t.send({ method: "GET", url: "http://exemple.test:22/" }))).toBe("BAD_PORT");
    expect(calls).toBe(0);
  });

  it("Authorization jamais envoyé sur http public (INSECURE_URL avant toute connexion)", async () => {
    let calls = 0;
    const t = createWordPressTransport({ allowLocal: true, testHooks: { lookup: async () => (calls++, [{ address: "93.184.216.34", family: 4 as const }]) } });
    const err = await failure(t.send({ method: "GET", url: "http://exemple.test/wp-json/", headers: { authorization: AUTH } }));
    expect(err.code).toBe("INSECURE_URL");
    expect(calls).toBe(0);
    expect(err.message).not.toContain(PASSWORD);
    expect(err.message).not.toContain("Basic");
  });

  it("refuse protocole inconnu, identifiants dans l'adresse et adresse illisible", async () => {
    const t = local();
    expect(await codeOf(t.send({ method: "GET", url: "ftp://exemple.test/" }))).toBe("INVALID_URL");
    expect(await codeOf(t.send({ method: "GET", url: "https://u:p@exemple.test/" }))).toBe("INVALID_URL");
    expect(await codeOf(t.send({ method: "GET", url: "pas une adresse" }))).toBe("INVALID_URL");
  });

  it("erreur DNS", async () => {
    const t = createWordPressTransport({
      testHooks: {
        lookup: async () => {
          throw Object.assign(new Error("x"), { code: "ENOTFOUND" });
        },
      },
    });
    expect(await codeOf(t.send({ method: "GET", url: "https://introuvable.test/" }))).toBe("DNS");
  });

  it("connexion impossible (port fermé)", async () => {
    const wp = await fake();
    const url = `${wp.baseUrl}/wp-json/`;
    await wp.close();
    servers.splice(servers.indexOf(wp), 1);
    expect(await codeOf(local().send({ method: "GET", url }))).toBe("CONNECT");
  });
});

describe("transport : délais et tailles", () => {
  it("TIMEOUT quand le serveur est trop lent", async () => {
    const wp = await fake({ slowMs: 1500 });
    const started = Date.now();
    const err = await failure(local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/`, timeoutMs: 200 }));
    expect(err.code).toBe("TIMEOUT");
    expect(Date.now() - started).toBeLessThan(1200);
  });

  it("TOO_LARGE quand le corps dépasse maxBytes (sans troncature)", async () => {
    const wp = await fake({ bigBody: 50_000 });
    expect(await codeOf(local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/`, maxBytes: 10_000 }))).toBe("TOO_LARGE");
  });

  it("TOO_LARGE avec la borne par défaut (3 Mo > 2 Mo)", async () => {
    const wp = await fake({ bigBody: true });
    expect(await codeOf(local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/` }))).toBe("TOO_LARGE");
  });

  it("une réponse sous la borne passe", async () => {
    const wp = await fake({ bigBody: 5_000 });
    const res = await local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/`, maxBytes: 100_000 });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).pad).toHaveLength(5_000);
  });

  it("bombe gzip : arrêtée à maxBytes après décompression", async () => {
    const wp = await fake({ bigBody: 20_000_000, gzipBody: true });
    // Quelques Ko compressés, 20 Mo décompressés : la borne s'applique au flux décompressé.
    expect(await codeOf(local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/`, maxBytes: 100_000 }))).toBe("TOO_LARGE");
  });

  it("gzip valide sous la borne : décodé", async () => {
    const wp = await fake({ bigBody: 3_000, gzipBody: true });
    const res = await local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/`, maxBytes: 100_000 });
    expect(JSON.parse(res.body).pad).toHaveLength(3_000);
  });
});

describe("transport : aucun secret dans les erreurs", () => {
  it("ni mot de passe, ni en-tête, ni query dans les messages", async () => {
    const wp = await fake({ slowMs: 800 });
    const secretQuery = "secret_token=SUPERSECRET";
    const attempts: Promise<unknown>[] = [
      local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/?${secretQuery}`, headers: { Authorization: AUTH }, timeoutMs: 100 }),
      createWordPressTransport().send({ method: "GET", url: `${wp.baseUrl}/wp-json/?${secretQuery}`, headers: { Authorization: AUTH } }),
      createWordPressTransport().send({ method: "GET", url: `http://exemple.test/?${secretQuery}`, headers: { Authorization: AUTH } }),
      createWordPressTransport().send({ method: "GET", url: `https://exemple.test:99/?${secretQuery}`, headers: { Authorization: AUTH } }),
      local().send({ method: "GET", url: `${wp.baseUrl}/wp-json/?${secretQuery}`, headers: { Authorization: AUTH }, maxBytes: 1, timeoutMs: 3000 }),
    ];
    const errors = await Promise.all(attempts.map((p) => failure(p)));
    for (const e of errors) {
      const text = `${e.message} ${e.name} ${String(e.stack ?? "").split("\n")[0]}`;
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(AUTH);
      expect(text).not.toContain("Basic ");
      expect(text).not.toContain("SUPERSECRET");
    }
  });
});

describe("notations d'adresse IP (SSRF)", () => {
  it.each(["https://2130706433/wp-json/", "https://0177.0.0.1/wp-json/", "https://0x7f.1/wp-json/", "https://127.1/wp-json/", "https://[::ffff:127.0.0.1]/wp-json/"])(
    "%s : refusée en production, sans aucune connexion",
    async (url) => {
      const t = createWordPressTransport({ allowLocal: false });
      expect(await codeOf(t.send({ method: "GET", url }))).toBe("BLOCKED_ADDRESS");
    },
  );
  it.each(["https://0xa9fea9fe/wp-json/", "https://2852039166/wp-json/", "https://[::ffff:10.0.0.1]/wp-json/"])("%s : refusée même avec allowLocal", async (url) => {
    expect(await codeOf(local().send({ method: "GET", url }))).toBe("BLOCKED_ADDRESS");
  });
});
