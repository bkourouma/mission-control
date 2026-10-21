/**
 * Proxy local de filtrage pour le rendu JavaScript (lot 1) : TOUT le trafic de Chromium (pages, sous-ressources, WebSocket,
 * service workers, workers, EventSource, balises…) passe par ce proxy, qui applique la même décision que `fetch-guard.ts`.
 *
 * Pourquoi : l'interception de requêtes de Puppeteer ne voit pas tout (WebSocket, service workers) et le verdict DNS pris hors
 * de Chromium n'empêche pas une seconde résolution par le navigateur (« DNS rebinding »). Ici la résolution se fait UNE fois,
 * côté proxy, et la connexion part vers l'adresse validée.
 *
 * Garanties :
 * - écoute sur 127.0.0.1 seulement, sur un port éphémère ;
 * - requêtes HTTP simples (`GET http://hôte/chemin`) : relayées avec `node:http` vers l'adresse validée ;
 * - `CONNECT hôte:port` (https, wss) : tunnel TCP brut vers l'adresse validée, rien n'est déchiffré ;
 * - tout le reste (méthode inconnue, schéma non http, URL illisible, mise à niveau « upgrade ») : 403 ;
 * - l'hôte doit être le domaine du site (avec ou sans « www. »), le port doit être autorisé (80 et 443 par défaut), et si UNE
 *   SEULE des adresses résolues n'est pas publique, tout est refusé ; une IP littérale est jugée directement ;
 * - aucune redirection n'est suivie ici (le navigateur les suit, chaque saut repasse par le proxy) ;
 * - délais bornés (connexion 10 s, inactivité 30 s) ; `close()` ferme tous les sockets, est idempotent et ne lève jamais.
 */
import dns from "node:dns";
import http from "node:http";
import net from "node:net";
import type { Duplex } from "node:stream";
import { normalizeHost } from "@/lib/search";
import { isBlockedAddress } from "./fetch-guard";

export interface FilteringProxyOptions {
  /** Domaine du site (sans protocole). Seul cet hôte (avec ou sans « www. ») est joignable. */
  domain: string;
  /** Réservé à l'extension éventuelle des identifiants (non utilisé ici : le proxy ne transmet aucun identifiant). */
  allowCredentialsHosts?: string[];
  allowedPorts?: number[];
  /** POUR LES TESTS SEULEMENT : mêmes crochets que `fetch-guard.ts`. */
  testHooks?: {
    lookup?: (hostname: string) => Promise<{ address: string; family: 4 | 6 }[]>;
    allowAddress?: (ip: string) => boolean;
    allowPort?: (port: number) => boolean;
  };
}

export interface FilteringProxyStats {
  blocked: number;
  tunnels: number;
  httpRequests: number;
}

export interface FilteringProxy {
  port: number;
  /** Nombre de requêtes refusées depuis le démarrage. */
  readonly blocked: number;
  readonly stats: FilteringProxyStats;
  close(): Promise<void>;
}

const CONNECT_TIMEOUT_MS = 10_000;
const IDLE_TIMEOUT_MS = 30_000;
const REFUSAL_BODY = "Accès refusé par le robot d'audit : cette adresse est hors du site audité.\n";
/** En-têtes propres à la connexion client-proxy, jamais retransmis. */
const HOP_BY_HOP = new Set(["proxy-connection", "proxy-authorization", "proxy-authenticate", "connection", "keep-alive", "te", "trailer", "upgrade", "transfer-encoding"]);

class Refused extends Error {}

export async function startFilteringProxy(opts: FilteringProxyOptions): Promise<FilteringProxy> {
  const siteHost = normalizeHost(opts.domain);
  const allowedPorts = opts.allowedPorts ?? [80, 443];
  const hooks = opts.testHooks;
  const addressBlocked = (ip: string) => (hooks?.allowAddress ? !hooks.allowAddress(ip) : isBlockedAddress(ip));
  const portAllowed = (port: number) => (hooks?.allowPort ? hooks.allowPort(port) : allowedPorts.includes(port));
  const stats: FilteringProxyStats = { blocked: 0, tunnels: 0, httpRequests: 0 };
  const sockets = new Set<net.Socket>();
  let closed = false;

  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy()); // une erreur de socket ne doit jamais remonter comme exception
  };

  /** Décision unique : renvoie l'adresse VALIDÉE à laquelle se connecter, ou lève `Refused`. Une seule résolution DNS. */
  async function decide(hostnameRaw: string, port: number): Promise<{ address: string; family: 4 | 6 }> {
    const hostname = hostnameRaw.replace(/^\[|\]$/g, "").toLowerCase();
    if (!hostname || normalizeHost(hostname) !== siteHost) throw new Refused();
    if (!Number.isInteger(port) || !portAllowed(port)) throw new Refused();
    const family = net.isIP(hostname);
    if (family) {
      if (addressBlocked(hostname)) throw new Refused();
      return { address: hostname, family: family as 4 | 6 };
    }
    let list: { address: string; family: 4 | 6 }[];
    try {
      list = hooks?.lookup ? await hooks.lookup(hostname) : ((await dns.promises.lookup(hostname, { all: true, verbatim: true })) as { address: string; family: 4 | 6 }[]);
    } catch {
      throw new Refused();
    }
    if (!list.length || list.some((a) => addressBlocked(a.address))) throw new Refused();
    return list[0];
  }

  /** Réponse de refus brute (sert aussi pour CONNECT et upgrade, où l'on n'a qu'un socket). */
  function refuseSocket(socket: Duplex) {
    stats.blocked += 1;
    try {
      socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(REFUSAL_BODY)}\r\nConnection: close\r\n\r\n${REFUSAL_BODY}`);
    } catch {
      socket.destroy();
    }
  }

  function refuseResponse(res: http.ServerResponse) {
    stats.blocked += 1;
    try {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(REFUSAL_BODY), Connection: "close" });
      res.end(REFUSAL_BODY);
    } catch {
      res.destroy();
    }
  }

  const server = http.createServer();
  server.on("connection", track);
  server.keepAliveTimeout = 5_000;

  // (a) Requêtes HTTP simples en forme proxy.
  server.on("request", (req, res) => {
    void (async () => {
      let target: URL;
      try {
        if (!req.url || !/^http:\/\//i.test(req.url) || req.method === "CONNECT") throw new Refused();
        target = new URL(req.url);
        if (target.protocol !== "http:" || target.username || target.password) throw new Refused();
        if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(req.method ?? "")) throw new Refused();
      } catch {
        req.resume();
        return refuseResponse(res);
      }
      let dest: { address: string; family: 4 | 6 };
      try {
        dest = await decide(target.hostname, target.port ? Number(target.port) : 80);
      } catch {
        req.resume();
        return refuseResponse(res);
      }
      stats.httpRequests += 1;
      const headers: http.OutgoingHttpHeaders = {};
      for (const [name, value] of Object.entries(req.headers)) {
        if (!HOP_BY_HOP.has(name) && value !== undefined) headers[name] = value;
      }
      headers.host = target.host;
      const upstream = http.request(
        { host: dest.address, family: dest.family, port: target.port ? Number(target.port) : 80, method: req.method, path: target.pathname + target.search, headers, agent: false, timeout: IDLE_TIMEOUT_MS },
        (upRes) => {
          const outHeaders: http.OutgoingHttpHeaders = {};
          for (const [name, value] of Object.entries(upRes.headers)) {
            if (!HOP_BY_HOP.has(name) && value !== undefined) outHeaders[name] = value;
          }
          res.writeHead(upRes.statusCode ?? 502, upRes.statusMessage, outHeaders);
          upRes.pipe(res);
          upRes.on("error", () => res.destroy());
        },
      );
      const connectTimer = setTimeout(() => upstream.destroy(), CONNECT_TIMEOUT_MS);
      upstream.once("socket", (socket) => {
        track(socket);
        const clear = () => clearTimeout(connectTimer);
        if (!socket.connecting) clear();
        else socket.once("connect", clear);
      });
      upstream.on("timeout", () => upstream.destroy());
      upstream.on("close", () => clearTimeout(connectTimer));
      upstream.on("error", () => {
        if (!res.headersSent) {
          try {
            res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
            res.end("Le site n'a pas répondu.\n");
          } catch {
            res.destroy();
          }
        } else res.destroy();
      });
      res.on("close", () => upstream.destroy());
      req.pipe(upstream);
    })().catch(() => res.destroy());
  });

  // (b) Tunnel TCP brut (https, wss).
  server.on("connect", (req, clientSocket: Duplex, head: Buffer) => {
    void (async () => {
      let hostname: string;
      let port: number;
      let dest: { address: string; family: 4 | 6 };
      try {
        const m = /^(\[[^\]]+\]|[^:[\]/@?#\s]+):(\d{1,5})$/.exec(req.url ?? "");
        if (!m) throw new Refused();
        hostname = m[1];
        port = Number(m[2]);
        dest = await decide(hostname, port);
      } catch {
        return refuseSocket(clientSocket);
      }
      if (clientSocket.destroyed) return;
      stats.tunnels += 1;
      const upstream = net.connect({ host: dest.address, family: dest.family, port });
      track(upstream);
      const connectTimer = setTimeout(() => upstream.destroy(), CONNECT_TIMEOUT_MS);
      const end = () => {
        clearTimeout(connectTimer);
        upstream.destroy();
        clientSocket.destroy();
      };
      upstream.once("error", () => {
        if (!clientSocket.destroyed && upstream.connecting) {
          clearTimeout(connectTimer);
          try {
            clientSocket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
          } catch {
            clientSocket.destroy();
          }
        } else end();
      });
      upstream.once("connect", () => {
        clearTimeout(connectTimer);
        upstream.setTimeout(IDLE_TIMEOUT_MS, end);
        (clientSocket as net.Socket).setTimeout?.(IDLE_TIMEOUT_MS, end);
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head?.length) upstream.write(head);
        clientSocket.pipe(upstream);
        upstream.pipe(clientSocket);
      });
      upstream.once("close", end);
      clientSocket.once("close", end);
      clientSocket.on("error", end);
    })().catch(() => clientSocket.destroy());
  });

  // (c) Mises à niveau directes (WebSocket sans CONNECT) : refusées.
  server.on("upgrade", (_req, socket: Duplex) => refuseSocket(socket));
  // Requête illisible ou méthode inconnue pour l'analyseur HTTP : 403 comme tout refus.
  server.on("clientError", (_err, socket) => {
    if (socket.writable && !socket.destroyed) refuseSocket(socket);
    else socket.destroy();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  server.on("error", () => undefined);
  const port = (server.address() as net.AddressInfo).port;

  return {
    port,
    get blocked() {
      return stats.blocked;
    },
    get stats() {
      return { ...stats };
    },
    async close() {
      if (closed) return;
      closed = true;
      try {
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
          for (const socket of sockets) socket.destroy();
          sockets.clear();
        });
      } catch {
        /* déjà fermé */
      }
    },
  };
}
