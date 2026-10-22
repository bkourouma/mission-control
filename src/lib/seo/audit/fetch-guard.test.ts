import http from "node:http";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FetchRequest } from "./crawl-types";
import { buildUserAgent, createGuardedFetcher, FetchGuardError, isBlockedAddress, shouldSendCredentials, type GuardedFetcherOptions } from "./fetch-guard";

// Tous les tests parlent à un serveur local 127.0.0.1 (testHooks) : aucune requête vers Internet.

describe("isBlockedAddress", () => {
  const blocked = [
    "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255", "100.64.0.1", "100.127.255.255", "127.0.0.1", "127.8.8.8", "169.254.169.254", "169.254.0.1",
    "172.16.0.1", "172.31.255.255", "192.0.0.5", "192.0.2.9", "192.168.1.1", "198.18.0.1", "198.19.255.255", "198.51.100.7", "203.0.113.7",
    "224.0.0.1", "239.255.255.250", "240.0.0.1", "255.255.255.255",
    "::", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1", "ff02::1", "2001:db8::1", "64:ff9b::808:808",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.1.2.3", "::ffff:a9fe:a9fe", "[::1]", "0:0:0:0:0:ffff:c0a8:0101", "fe80::1%eth0",
    "64:ff9b:1::1", "64:ff9b:1:ffff::1", "::ffff:0:8.8.8.8", "::ffff:0:808:808",
    "pas-une-ip", "", "999.1.1.1", "1.2.3",
  ];
  const publicIps = ["8.8.8.8", "1.1.1.1", "93.184.216.34", "100.63.255.255", "100.128.0.1", "172.15.255.255", "172.32.0.1", "192.0.1.1", "198.17.0.1", "198.20.0.1", "223.255.255.255", "2606:4700:4700::1111", "2a00:1450:4007:80b::200e", "::ffff:8.8.8.8", "::ffff:808:808", "::ffff:5db8:d822"];

  it.each(blocked)("bloque %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));
  it.each(publicIps)("accepte %s", (ip) => expect(isBlockedAddress(ip)).toBe(false));
});

describe("shouldSendCredentials", () => {
  // Limite : la connexion https n'est pas testée de bout en bout (pas de certificat sans dépendance) ; la décision l'est ici.
  const d = (url: string, allowOverHttp: boolean, sawHttps: boolean) => shouldSendCredentials({ url, allowOverHttp, sawHttps });
  it("https : toujours", () => {
    expect(d("https://exemple.test/", false, false)).toBe(true);
    expect(d("https://exemple.test/", false, true)).toBe(true);
    expect(d("https://exemple.test/", true, true)).toBe(true);
  });
  it("http : seulement avec l'option et sans saut https avant", () => {
    expect(d("http://exemple.test/", false, false)).toBe(false);
    expect(d("http://exemple.test/", true, false)).toBe(true);
    expect(d("http://exemple.test/", true, true)).toBe(false); // retour de https vers http
    expect(d("http://exemple.test/", false, true)).toBe(false);
  });
  it("autre protocole ou adresse illisible : jamais", () => {
    expect(d("ftp://exemple.test/", true, false)).toBe(false);
    expect(d("pas une url", true, false)).toBe(false);
  });
});

describe("buildUserAgent", () => {
  it("ordinateur et mobile contiennent le jeton et l'adresse du tableau de bord", () => {
    const d = buildUserAgent("DESKTOP", "https://tableau.exemple.com");
    expect(d).toBe("Mozilla/5.0 (compatible; MissionControlAudit/1.0; +https://tableau.exemple.com)");
    const m = buildUserAgent("MOBILE", "https://tableau.exemple.com");
    expect(m).toContain("MissionControlAudit/1.0");
    expect(m).toContain("+https://tableau.exemple.com");
    expect(m).toContain("Android 13; Pixel 7");
  });
});

// ───────────── Serveur local ─────────────

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;
let server: http.Server;
let port = 0;
let handler: Handler = (_req, res) => res.end("ok");
const seen: { headers: http.IncomingHttpHeaders; method?: string; url?: string }[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push({ headers: req.headers, method: req.method, url: req.url });
    handler(req, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const url = (path = "/", host = "exemple.test") => `http://${host}:${port}${path}`;

function fetcher(extra: Partial<GuardedFetcherOptions> = {}) {
  return createGuardedFetcher({
    domain: "exemple.test",
    userAgent: "TestBot/1.0",
    testHooks: { lookup: async () => [{ address: "127.0.0.1", family: 4 }], allowAddress: () => true, allowPort: () => true },
    ...extra,
  });
}

const guardCode = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(FetchGuardError);
    return (e as FetchGuardError).code;
  }
  throw new Error("aucune erreur levée");
};

describe("contrôles d'adresse", () => {
  it("refuse un domaine hors du site, accepte www", async () => {
    const f = fetcher();
    expect(await guardCode(f.fetchOnce({ url: url("/", "autre.test") }))).toBe("OUT_OF_SCOPE");
    expect(await guardCode(f.assertAllowed("https://exemple.test.autre.com/"))).toBe("OUT_OF_SCOPE");
    await expect(f.assertAllowed(url("/", "www.exemple.test"))).resolves.toBeUndefined();
  });

  it("refuse les schémas autres que http(s) et les identifiants dans l'URL", async () => {
    const f = fetcher();
    expect(await guardCode(f.assertAllowed("ftp://exemple.test/"))).toBe("BAD_URL");
    expect(await guardCode(f.assertAllowed("javascript:alert(1)"))).toBe("BAD_URL");
    expect(await guardCode(f.assertAllowed("pas une url"))).toBe("BAD_URL");
    expect(await guardCode(f.assertAllowed("https://user:mdp@exemple.test/"))).toBe("BAD_URL");
  });

  it("refuse un port non autorisé (par défaut seuls 80 et 443)", async () => {
    const f = createGuardedFetcher({ domain: "exemple.test", userAgent: "x", testHooks: { lookup: async () => [{ address: "8.8.8.8", family: 4 }] } });
    expect(await guardCode(f.assertAllowed("http://exemple.test:8080/"))).toBe("BAD_PORT");
    expect(await guardCode(f.fetchOnce({ url: "https://exemple.test:22/" }))).toBe("BAD_PORT");
    await expect(f.assertAllowed("https://exemple.test/")).resolves.toBeUndefined();
    await expect(f.assertAllowed("http://exemple.test:80/")).resolves.toBeUndefined();
    const custom = createGuardedFetcher({ domain: "exemple.test", userAgent: "x", allowedPorts: [8080], testHooks: { lookup: async () => [{ address: "8.8.8.8", family: 4 }] } });
    await expect(custom.assertAllowed("http://exemple.test:8080/")).resolves.toBeUndefined();
    expect(await guardCode(custom.assertAllowed("http://exemple.test/"))).toBe("BAD_PORT");
  });

  it("refuse une résolution DNS vers une adresse privée, même parmi plusieurs adresses", async () => {
    const hooks = (list: { address: string; family: 4 | 6 }[]) => ({ lookup: async () => list });
    const priv = createGuardedFetcher({ domain: "exemple.test", userAgent: "x", testHooks: hooks([{ address: "10.0.0.5", family: 4 }]) });
    expect(await guardCode(priv.assertAllowed("https://exemple.test/"))).toBe("PRIVATE_ADDRESS");
    expect(await guardCode(priv.fetchOnce({ url: "https://exemple.test/" }))).toBe("PRIVATE_ADDRESS");
    const mixed = createGuardedFetcher({ domain: "exemple.test", userAgent: "x", testHooks: hooks([{ address: "93.184.216.34", family: 4 }, { address: "169.254.169.254", family: 4 }]) });
    expect(await guardCode(mixed.assertAllowed("https://exemple.test/"))).toBe("PRIVATE_ADDRESS");
    const v6 = createGuardedFetcher({ domain: "exemple.test", userAgent: "x", testHooks: hooks([{ address: "::ffff:7f00:1", family: 6 }]) });
    expect(await guardCode(v6.assertAllowed("https://exemple.test/"))).toBe("PRIVATE_ADDRESS");
    const ok = createGuardedFetcher({ domain: "exemple.test", userAgent: "x", testHooks: hooks([{ address: "93.184.216.34", family: 4 }, { address: "2606:4700:4700::1111", family: 6 }]) });
    await expect(ok.assertAllowed("https://exemple.test/")).resolves.toBeUndefined();
  });

  it("vérifie directement une adresse IP littérale", async () => {
    const f = createGuardedFetcher({ domain: "127.0.0.1", userAgent: "x", testHooks: { allowPort: () => true } });
    expect(await guardCode(f.fetchOnce({ url: `http://127.0.0.1:${port}/` }))).toBe("PRIVATE_ADDRESS");
    const v6 = createGuardedFetcher({ domain: "[::1]", userAgent: "x" });
    expect(await guardCode(v6.assertAllowed("http://[::1]/"))).toBe("PRIVATE_ADDRESS");
    const meta = createGuardedFetcher({ domain: "169.254.169.254", userAgent: "x" });
    expect(await guardCode(meta.assertAllowed("http://169.254.169.254/latest/meta-data"))).toBe("PRIVATE_ADDRESS");
    expect(await guardCode(meta.assertAllowed("http://2852039166/"))).toBe("PRIVATE_ADDRESS"); // forme décimale ramenée par l'analyseur d'URL à 169.254.169.254
  });

  it("erreur DNS", async () => {
    const f = createGuardedFetcher({
      domain: "exemple.test",
      userAgent: "x",
      testHooks: {
        lookup: async () => {
          throw Object.assign(new Error("introuvable"), { code: "ENOTFOUND" });
        },
      },
    });
    expect(await guardCode(f.assertAllowed("https://exemple.test/"))).toBe("DNS");
  });
});

describe("requêtes", () => {
  it("lit une page, envoie le User-Agent et les en-têtes, retire set-cookie", async () => {
    handler = (_req, res) => {
      res.setHeader("Set-Cookie", ["a=1", "b=2"]);
      res.setHeader("Content-Type", "text/html");
      res.end("<html>bonjour</html>");
    };
    const r = await fetcher().fetchOnce({ url: url("/page?x=1") });
    const last = seen[seen.length - 1];
    expect(r.status).toBe(200);
    expect(r.body.toString()).toBe("<html>bonjour</html>");
    expect(r.bodyBytes).toBe(20);
    expect(r.truncated).toBe(false);
    expect(r.headers["content-type"]).toBe("text/html");
    expect(r.headers["set-cookie"]).toBeUndefined();
    expect(r.elapsedMs).toBeGreaterThanOrEqual(r.ttfbMs);
    expect(last.url).toBe("/page?x=1");
    expect(last.headers["user-agent"]).toBe("TestBot/1.0");
    expect(last.headers["accept-encoding"]).toBe("gzip, deflate, br");
    expect(last.headers["accept-language"]).toBe("fr,en;q=0.8");
    expect(last.headers.accept).toBe("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5");
    expect(last.headers.host).toBe(`exemple.test:${port}`);
    expect(last.headers.authorization).toBeUndefined();
    await fetcher().fetchOnce({ url: url("/"), accept: "application/xml" });
    expect(seen[seen.length - 1].headers.accept).toBe("application/xml");
  });

  it("HEAD : pas de corps, Content-Length lu", async () => {
    handler = (_req, res) => {
      res.setHeader("Content-Length", "1234");
      res.end();
    };
    const r = await fetcher().fetchOnce({ url: url("/img.png"), method: "HEAD" });
    expect(seen[seen.length - 1].method).toBe("HEAD");
    expect(r.body.length).toBe(0);
    expect(r.bodyBytes).toBe(0);
    expect(r.contentLength).toBe(1234);
  });

  it("décompresse gzip, deflate (zlib et brut) et brotli", async () => {
    const text = "Voilà un texte accentué éèà ".repeat(200);
    const encode: Record<string, (b: Buffer) => Buffer> = {
      gzip: zlib.gzipSync,
      deflate: zlib.deflateSync,
      "deflate-brut": zlib.deflateRawSync,
      br: zlib.brotliCompressSync,
    };
    for (const [name, fn] of Object.entries(encode)) {
      handler = (_req, res) => {
        res.setHeader("Content-Encoding", name === "deflate-brut" ? "deflate" : name);
        res.end(fn(Buffer.from(text)));
      };
      const r = await fetcher().fetchOnce({ url: url("/") });
      expect(r.body.toString("utf8"), name).toBe(text);
      expect(r.truncated).toBe(false);
    }
  });

  it("coupe à maxBytes (truncated) sans compression", async () => {
    handler = (_req, res) => res.end("a".repeat(10_000));
    const r = await fetcher().fetchOnce({ url: url("/"), maxBytes: 1000 });
    expect(r.truncated).toBe(true);
    expect(r.bodyBytes).toBe(1000);
    expect(r.body.length).toBe(1000);
    const exact = await fetcher().fetchOnce({ url: url("/"), maxBytes: 10_000 });
    expect(exact.truncated).toBe(false);
    expect(exact.bodyBytes).toBe(10_000);
  });

  it("borne une bombe de décompression", async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(30 * 1024 * 1024, 0));
    expect(bomb.length).toBeLessThan(100_000);
    handler = (_req, res) => {
      res.setHeader("Content-Encoding", "gzip");
      res.end(bomb);
    };
    const r = await fetcher().fetchOnce({ url: url("/"), maxBytes: 2048 });
    expect(r.truncated).toBe(true);
    expect(r.bodyBytes).toBe(2048);
    expect(r.body.length).toBe(2048);
  });

  it("délai dépassé : TIMEOUT", async () => {
    handler = () => {
      /* ne répond jamais */
    };
    const t = Date.now();
    expect(await guardCode(fetcher().fetchOnce({ url: url("/lent"), timeoutMs: 250 }))).toBe("TIMEOUT");
    expect(Date.now() - t).toBeLessThan(3000);
    server.closeAllConnections();
  });

  it("connexion refusée : CONNECT, message en français", async () => {
    const closed = http.createServer();
    await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
    const p = (closed.address() as AddressInfo).port;
    await new Promise<void>((r) => closed.close(() => r()));
    const f = fetcher({ credentials: { utilisateur: "marie", motDePasse: "s3cret-mdp" } });
    try {
      await f.fetchOnce({ url: `http://exemple.test:${p}/page?token=abc123` });
      throw new Error("aucune erreur");
    } catch (e) {
      const err = e as FetchGuardError;
      expect(err.code).toBe("CONNECT");
      expect(err.message).toMatch(/Connexion impossible/);
      expect(err.message).not.toContain("s3cret-mdp");
      expect(err.message).not.toContain("abc123");
      expect(err.message).not.toContain(Buffer.from("marie:s3cret-mdp").toString("base64"));
      expect(JSON.stringify(err)).not.toContain("s3cret-mdp");
    }
  });

  it("coupure en cours de lecture : ABORTED", async () => {
    handler = (_req, res) => {
      res.writeHead(200, { "Content-Length": "100000" });
      res.write("début");
      setTimeout(() => res.destroy(), 50);
    };
    expect(await guardCode(fetcher().fetchOnce({ url: url("/coupe") }))).toBe("ABORTED");
  });

  it("envoie Authorization (Basic) au domaine du site", async () => {
    handler = (_req, res) => res.end("ok");
    const f = fetcher({ credentials: { utilisateur: "marie", motDePasse: "s3cret-mdp" }, allowCredentialsOverHttp: true });
    const r = await f.fetchOnce({ url: url("/prive") });
    expect(seen[seen.length - 1].headers.authorization).toBe(`Basic ${Buffer.from("marie:s3cret-mdp").toString("base64")}`);
    expect(JSON.stringify(r)).not.toContain("s3cret-mdp");
    expect(JSON.stringify(r)).not.toContain(Buffer.from("marie:s3cret-mdp").toString("base64"));
    // une adresse hors site est refusée avant tout envoi
    const before = seen.length;
    expect(await guardCode(f.fetchOnce({ url: url("/", "autre.test") }))).toBe("OUT_OF_SCOPE");
    expect(seen.length).toBe(before);
  });
});

describe("identifiants et http", () => {
  const creds = { utilisateur: "marie", motDePasse: "s3cret-mdp" };
  it("jamais envoyés sur une requête http par défaut", async () => {
    handler = (_req, res) => res.end("ok");
    await fetcher({ credentials: creds }).fetchOnce({ url: url("/prive") });
    expect(seen[seen.length - 1].headers.authorization).toBeUndefined();
    await fetcher({ credentials: creds }).fetchFollow({ url: url("/prive") });
    expect(seen[seen.length - 1].headers.authorization).toBeUndefined();
  });
  it("envoyés sur http seulement avec allowCredentialsOverHttp, à chaque saut tant qu'aucun saut n'a été en https", async () => {
    handler = (req, res) => {
      if (req.url === "/a") {
        res.statusCode = 301;
        res.setHeader("Location", "/b");
        return res.end();
      }
      res.end("ok");
    };
    const start = seen.length;
    await fetcher({ credentials: creds, allowCredentialsOverHttp: true }).fetchFollow({ url: url("/a") });
    const hops = seen.slice(start);
    expect(hops.length).toBe(2);
    expect(hops.every((h) => h.headers.authorization === `Basic ${Buffer.from("marie:s3cret-mdp").toString("base64")}`)).toBe(true);
  });
  it("jamais envoyés en mode allowAnyHost", async () => {
    handler = (_req, res) => res.end("ok");
    await fetcher({ credentials: creds, allowAnyHost: true, allowCredentialsOverHttp: true }).fetchOnce({ url: url("/", "autre.test") });
    expect(seen[seen.length - 1].headers.authorization).toBeUndefined();
  });
});

describe("délai global de fetchFollow", () => {
  it("dépassé par une chaîne de redirections lentes : TIMEOUT « délai total »", async () => {
    handler = (req, res) => {
      const n = Number((req.url ?? "/p0").slice(2));
      setTimeout(() => {
        res.statusCode = 302;
        res.setHeader("Location", `/p${n + 1}`);
        res.end();
      }, 120);
    };
    const t = Date.now();
    try {
      await fetcher().fetchFollow({ url: url("/p0"), timeoutMs: 1000, totalTimeoutMs: 400 } as FetchRequest, { maxHops: 50 });
      throw new Error("aucune erreur");
    } catch (e) {
      expect(e).toBeInstanceOf(FetchGuardError);
      expect((e as FetchGuardError).code).toBe("TIMEOUT");
      expect((e as FetchGuardError).message).toContain("Délai total dépassé");
    }
    expect(Date.now() - t).toBeLessThan(2500);
  });
  it("option du récupérateur ; une page rapide n'est pas touchée", async () => {
    handler = (_req, res) => res.end("ok");
    const r = await fetcher({ totalTimeoutMs: 400 }).fetchFollow({ url: url("/") });
    expect(r.response.status).toBe(200);
    handler = () => {
      /* ne répond jamais */
    };
    expect(await guardCode(fetcher({ totalTimeoutMs: 200 }).fetchFollow({ url: url("/lent"), timeoutMs: 5000 }))).toBe("TIMEOUT");
    server.closeAllConnections();
  });
});

describe("fetchFollow", () => {
  const route = (routes: Record<string, { status?: number; location?: string; body?: string }>): Handler => (req, res) => {
    const r = routes[req.url ?? "/"];
    if (!r) {
      res.statusCode = 404;
      return res.end("introuvable");
    }
    res.statusCode = r.status ?? 200;
    if (r.location) res.setHeader("Location", r.location);
    res.end(r.body ?? "");
  };

  it("sans redirection : chaîne vide, URL finale = URL demandée", async () => {
    handler = route({ "/a": { body: "page" } });
    const r = await fetcher().fetchFollow({ url: url("/a") });
    expect(r.chain).toEqual([]);
    expect(r.finalUrl).toBe(url("/a"));
    expect(r.response.status).toBe(200);
    expect(r.loop || r.tooManyRedirects).toBe(false);
    expect(r.leftDomain).toBeNull();
  });

  it("suit 301 puis 302 puis 200 (relatif et absolu)", async () => {
    handler = route({
      "/a": { status: 301, location: "/b" },
      "/b": { status: 302, location: url("/c") },
      "/c": { body: "fin" },
    });
    const r = await fetcher().fetchFollow({ url: url("/a") });
    expect(r.chain).toEqual([
      { url: url("/a"), status: 301 },
      { url: url("/b"), status: 302 },
    ]);
    expect(r.finalUrl).toBe(url("/c"));
    expect(r.response.status).toBe(200);
    expect(r.response.body.toString()).toBe("fin");
  });

  it("ne suit pas une redirection hors domaine (leftDomain)", async () => {
    handler = route({ "/a": { status: 302, location: url("/x", "autre.test") } });
    const before = seen.length;
    const r = await fetcher().fetchFollow({ url: url("/a") });
    expect(r.leftDomain).toBe(url("/x", "autre.test"));
    expect(r.finalUrl).toBe(url("/x", "autre.test"));
    expect(r.chain).toEqual([{ url: url("/a"), status: 302 }]);
    expect(r.response.status).toBe(302);
    expect(seen.length - before).toBe(1);
  });

  it("détecte une boucle", async () => {
    handler = route({ "/a": { status: 301, location: "/b" }, "/b": { status: 301, location: "/a" } });
    const r = await fetcher().fetchFollow({ url: url("/a") });
    expect(r.loop).toBe(true);
    expect(r.tooManyRedirects).toBe(false);
    expect(r.chain.map((h) => h.url)).toEqual([url("/a"), url("/b")]);
  });

  it("s'arrête après maxHops redirections", async () => {
    handler = (req, res) => {
      const n = Number((req.url ?? "/p0").slice(2));
      res.statusCode = 302;
      res.setHeader("Location", `/p${n + 1}`);
      res.end();
    };
    const r = await fetcher().fetchFollow({ url: url("/p0") }, { maxHops: 3 });
    expect(r.tooManyRedirects).toBe(true);
    expect(r.loop).toBe(false);
    expect(r.chain.length).toBe(4);
    const d = await fetcher().fetchFollow({ url: url("/p0") });
    expect(d.tooManyRedirects).toBe(true);
    expect(d.chain.length).toBe(11);
  });

  it("une redirection sans Location est une réponse finale", async () => {
    handler = route({ "/a": { status: 302 } });
    const r = await fetcher().fetchFollow({ url: url("/a") });
    expect(r.chain).toEqual([]);
    expect(r.response.status).toBe(302);
  });

  it("lève sur une adresse de départ hors du site", async () => {
    expect(await guardCode(fetcher().fetchFollow({ url: url("/", "autre.test") }))).toBe("OUT_OF_SCOPE");
  });

  it("envoie Authorization à chaque saut du domaine", async () => {
    handler = (req, res) => {
      if (req.url === "/a") {
        res.statusCode = 301;
        res.setHeader("Location", "/b");
        return res.end();
      }
      res.end("ok");
    };
    const start = seen.length;
    await fetcher({ credentials: { utilisateur: "u", motDePasse: "p" }, allowCredentialsOverHttp: true }).fetchFollow({ url: url("/a") });
    const hops = seen.slice(start);
    expect(hops.length).toBe(2);
    expect(hops.every((h) => h.headers.authorization === `Basic ${Buffer.from("u:p").toString("base64")}`)).toBe(true);
  });
});
