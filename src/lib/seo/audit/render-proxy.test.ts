import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { startFilteringProxy, type FilteringProxy, type FilteringProxyOptions } from "./render-proxy";

// Aucun Chromium ici : un client node:http / node:net parle directement au proxy. Serveurs locaux 127.0.0.1 uniquement.

const SITE = "site-fictif.test";
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

async function startProxy(opts: Partial<FilteringProxyOptions> & { allowPort?: (p: number) => boolean } = {}) {
  const { allowPort, ...rest } = opts;
  const proxy = await startFilteringProxy({
    domain: SITE,
    testHooks: { lookup: async () => [{ address: "127.0.0.1", family: 4 }], allowAddress: () => true, allowPort: allowPort ?? (() => true) },
    ...rest,
  });
  cleanups.push(() => proxy.close());
  return proxy;
}

/** Envoie une requête CONNECT brute et renvoie la ligne d'état + ce qui suit. */
function connect(proxy: FilteringProxy, target: string): Promise<{ status: string; socket: net.Socket; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(proxy.port, "127.0.0.1", () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    cleanups.push(() => void socket.destroy());
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end >= 0) {
        socket.off("data", onData);
        resolve({ status: buf.subarray(0, buf.indexOf("\r\n")).toString(), socket, rest: buf.subarray(end + 4) });
      }
    };
    socket.on("data", onData);
    socket.on("error", reject);
  });
}

/** Requête HTTP en forme proxy (URL absolue). */
function proxied(proxy: FilteringProxy, method: string, url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: proxy.port, method, path: url, headers: { host: new URL(url).host }, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("startFilteringProxy", () => {
  it("écoute sur 127.0.0.1 seulement, sur un port éphémère", async () => {
    const proxy = await startFilteringProxy({ domain: SITE });
    cleanups.push(() => proxy.close());
    expect(proxy.port).toBeGreaterThan(0);
    // Joignable en bouclage, et le serveur est lié à 127.0.0.1 (pas à toutes les interfaces).
    await new Promise<void>((resolve, reject) => {
      const s = net.connect(proxy.port, "127.0.0.1", () => {
        s.destroy();
        resolve();
      });
      s.on("error", reject);
    });
    const { networkInterfaces } = await import("node:os");
    const external = Object.values(networkInterfaces()).flat().find((i) => i && !i.internal && i.family === "IPv4");
    if (external) {
      await expect(
        new Promise<void>((resolve, reject) => {
          const s = net.connect({ port: proxy.port, host: external.address, timeout: 2000 }, () => {
            s.destroy();
            resolve();
          });
          s.on("error", reject);
          s.on("timeout", () => reject(new Error("délai")));
        }),
      ).rejects.toBeDefined();
    }
  });

  it("refuse CONNECT vers un hôte hors du site", async () => {
    const proxy = await startProxy();
    const r = await connect(proxy, "autre-site.test:443");
    expect(r.status).toBe("HTTP/1.1 403 Forbidden");
    expect(proxy.blocked).toBe(1);
    expect(r.rest.toString()).not.toMatch(/ENOTFOUND|EADDR|stack/i);
  });

  it("tunnel CONNECT vers le site autorisé : relaie les octets dans les deux sens", async () => {
    const echo = net.createServer((s) => {
      s.on("data", (d) => s.write(Buffer.concat([Buffer.from("echo:"), d])));
      s.on("error", () => undefined);
    });
    const port = await listen(echo);
    cleanups.push(() => {
      echo.close();
    });
    const proxy = await startProxy({ allowPort: (p) => p === port });
    const r = await connect(proxy, `${SITE}:${port}`);
    expect(r.status).toBe("HTTP/1.1 200 Connection Established");
    const reply = new Promise<string>((resolve) => r.socket.once("data", (d) => resolve(d.toString())));
    r.socket.write("bonjour");
    expect(await reply).toBe("echo:bonjour");
    expect(proxy.blocked).toBe(0);
    expect(proxy.stats.tunnels).toBe(1);
  });

  it("accepte aussi « www. » devant le domaine du site", async () => {
    const echo = net.createServer((s) => s.end("ok"));
    const port = await listen(echo);
    cleanups.push(() => {
      echo.close();
    });
    const proxy = await startProxy({ allowPort: (p) => p === port });
    expect((await connect(proxy, `www.${SITE}:${port}`)).status).toBe("HTTP/1.1 200 Connection Established");
  });

  it("refuse un port non autorisé (liste par défaut 80 et 443)", async () => {
    const proxy = await startFilteringProxy({ domain: SITE, testHooks: { lookup: async () => [{ address: "93.184.216.34", family: 4 }] } });
    cleanups.push(() => proxy.close());
    expect((await connect(proxy, `${SITE}:6379`)).status).toBe("HTTP/1.1 403 Forbidden");
    expect((await connect(proxy, `${SITE}:22`)).status).toBe("HTTP/1.1 403 Forbidden");
    expect(proxy.blocked).toBe(2);
  });

  it("refuse une IP privée littérale et un nom qui résout vers une IP privée (sans crochets de test)", async () => {
    const literal = await startFilteringProxy({ domain: "127.0.0.1" });
    cleanups.push(() => literal.close());
    expect((await connect(literal, "127.0.0.1:80")).status).toBe("HTTP/1.1 403 Forbidden");
    expect((await proxied(literal, "GET", "http://127.0.0.1/")).status).toBe(403);

    const named = await startFilteringProxy({ domain: SITE, testHooks: { lookup: async () => [{ address: "10.0.0.5", family: 4 }] } });
    cleanups.push(() => named.close());
    expect((await connect(named, `${SITE}:443`)).status).toBe("HTTP/1.1 403 Forbidden");
    expect((await proxied(named, "GET", `http://${SITE}/`)).status).toBe(403);
    expect(named.blocked).toBe(2);
  });

  it("refuse si UNE SEULE adresse résolue est privée", async () => {
    const proxy = await startFilteringProxy({
      domain: SITE,
      testHooks: {
        lookup: async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "192.168.1.10", family: 4 },
        ],
      },
    });
    cleanups.push(() => proxy.close());
    expect((await connect(proxy, `${SITE}:443`)).status).toBe("HTTP/1.1 403 Forbidden");
    expect(proxy.blocked).toBe(1);
  });

  it("épingle l'adresse : une seule résolution par connexion, et la connexion va à l'adresse validée", async () => {
    const good = net.createServer((s) => s.end("bon"));
    const evil = net.createServer((s) => s.end("mauvais"));
    const port = await listen(good);
    cleanups.push(() => {
      good.close();
    });
    // « Second appel » hypothétique : renverrait une autre adresse (même port) ; il ne doit jamais avoir lieu.
    let calls = 0;
    const proxy = await startFilteringProxy({
      domain: SITE,
      testHooks: {
        lookup: async () => {
          calls += 1;
          return [{ address: calls === 1 ? "127.0.0.1" : "127.0.0.2", family: 4 }];
        },
        allowAddress: () => true,
        allowPort: (p) => p === port,
      },
    });
    cleanups.push(() => proxy.close());
    void evil;
    const r = await connect(proxy, `${SITE}:${port}`);
    expect(r.status).toBe("HTTP/1.1 200 Connection Established");
    const data = await new Promise<string>((resolve) => {
      let text = r.rest.toString();
      r.socket.on("data", (d) => (text += d.toString()));
      r.socket.on("close", () => resolve(text));
    });
    expect(data).toBe("bon");
    expect(calls).toBe(1);
    await proxied(proxy, "GET", `http://${SITE}:${port}/`).catch(() => undefined);
    expect(calls).toBe(2); // exactement une résolution par connexion
  });

  it("relaie une requête HTTP vers le site local autorisé (chemin, en-tête Host, statut, corps)", async () => {
    let seen: { url?: string; host?: string; method?: string } = {};
    const origin = http.createServer((req, res) => {
      seen = { url: req.url, host: req.headers.host, method: req.method };
      res.writeHead(302, { location: "/ailleurs", "content-type": "text/plain" });
      res.end("corps du site");
    });
    const port = await listen(origin);
    cleanups.push(() => {
      origin.closeAllConnections();
      origin.close();
    });
    const proxy = await startProxy({ allowPort: (p) => p === port });
    const r = await proxied(proxy, "GET", `http://${SITE}:${port}/page?x=1`);
    expect(seen).toEqual({ url: "/page?x=1", host: `${SITE}:${port}`, method: "GET" });
    expect(r).toEqual({ status: 302, body: "corps du site" }); // la redirection n'est pas suivie
    expect(proxy.blocked).toBe(0);
  });

  it("refuse l'hôte hors du site en HTTP simple, la méthode inconnue, le schéma non http et l'URL illisible", async () => {
    const proxy = await startProxy();
    expect((await proxied(proxy, "GET", "http://autre.test/")).status).toBe(403);
    expect((await proxied(proxy, "TRACE", `http://${SITE}/`)).status).toBe(403);
    expect((await proxied(proxy, "FOO", `http://${SITE}/`)).status).toBe(403);
    const raw = (line: string) =>
      new Promise<string>((resolve) => {
        const s = net.connect(proxy.port, "127.0.0.1", () => s.write(`${line} HTTP/1.1\r\nHost: x\r\n\r\n`));
        cleanups.push(() => void s.destroy());
        let text = "";
        s.on("data", (d) => (text += d.toString()));
        s.on("close", () => resolve(text));
        s.on("error", () => resolve(text));
      });
    expect(await raw("GET ftp://site-fictif.test/f")).toMatch(/^HTTP\/1\.1 403/);
    expect(await raw("GET /chemin-relatif")).toMatch(/^HTTP\/1\.1 403/);
    expect(await raw("GET http://[")).toMatch(/^HTTP\/1\.1 403/);
    expect(await raw("CONNECT n-importe-quoi")).toMatch(/^HTTP\/1\.1 403/);
    expect(proxy.blocked).toBe(7);
  });

  it("refuse une mise à niveau directe (upgrade) hors CONNECT", async () => {
    const proxy = await startProxy();
    const text = await new Promise<string>((resolve) => {
      const s = net.connect(proxy.port, "127.0.0.1", () => s.write(`GET http://${SITE}/ws HTTP/1.1\r\nHost: ${SITE}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`));
      cleanups.push(() => void s.destroy());
      let t = "";
      s.on("data", (d) => (t += d.toString()));
      s.on("close", () => resolve(t));
      s.on("error", () => resolve(t));
    });
    expect(text).toMatch(/^HTTP\/1\.1 403/);
  });

  it("close() est idempotent, ferme les tunnels ouverts et libère le port", async () => {
    const hold = net.createServer((s) => s.on("error", () => undefined));
    const port = await listen(hold);
    cleanups.push(() => {
      hold.close();
    });
    const proxy = await startProxy({ allowPort: (p) => p === port });
    const r = await connect(proxy, `${SITE}:${port}`);
    const closed = new Promise<void>((resolve) => r.socket.once("close", () => resolve()));
    await proxy.close();
    await proxy.close();
    await closed;
    await expect(
      new Promise<void>((resolve, reject) => {
        const s = net.connect(proxy.port, "127.0.0.1", () => {
          s.destroy();
          resolve();
        });
        s.on("error", reject);
      }),
    ).rejects.toBeDefined();
  });
});
