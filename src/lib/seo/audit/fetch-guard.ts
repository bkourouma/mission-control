/**
 * Récupération sûre des pages du site pour le robot d'audit (calquée sur `fetchSiteUrl` de `seo-audits.ts`, mais durcie).
 *
 * Garanties :
 * - seules les adresses du site (même hôte, avec ou sans « www. ») en http(s) sur les ports autorisés sont lues ;
 * - le nom d'hôte est résolu UNE fois, par la fonction `lookup` passée à `node:http(s)` : si UNE des adresses résolues n'est pas
 *   publique, la requête est refusée, et la connexion se fait sur l'adresse validée (aucune re-résolution : pas de « DNS rebinding ») ;
 * - les redirections sont suivies à la main, chaque saut est revérifié ; une redirection hors domaine n'est pas suivie ;
 * - délai total et taille du corps (après décompression) bornés : une bombe de décompression s'arrête à `maxBytes` ;
 * - le certificat HTTPS est toujours vérifié ; aucun cookie n'est conservé ;
 * - les identifiants HTTP (Basic) ne partent que vers le domaine du site, JAMAIS en clair : uniquement sur une requête https (sur http
 *   seulement si `allowCredentialsOverHttp`, et jamais après un passage par https dans la même chaîne de redirections) ; ils ne figurent
 *   ni dans un message ni dans un résultat (voir `shouldSendCredentials`) ;
 * - décompression gzip / deflate / brotli faite en FLUX borné par `maxBytes` (jamais de décompression complète en mémoire) ; tout
 *   `gunzip` synchrone utilisé ailleurs (ex. sitemap.ts) doit être borné par `maxOutputLength`.
 * Aucune file ni limitation de débit ici : le robot s'en charge.
 */
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { performance } from "node:perf_hooks";
import zlib from "node:zlib";
import { normalizeHost } from "@/lib/search";
import type { AuditBotValue } from "./types-settings";
import type { FetchGuardCode, FetchRequest, FetchResponse, FollowResult, GuardedFetcher } from "./crawl-types";
import type { RedirectHop } from "./types";

export class FetchGuardError extends Error {
  readonly code: FetchGuardCode;
  constructor(code: FetchGuardCode, message: string) {
    super(message);
    this.name = "FetchGuardError";
    this.code = code;
  }
}

// ───────────── Adresses non publiques ─────────────

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null;
}

/** IPv6 → 8 groupes de 16 bits (gère « :: », la queue IPv4 pointée et l'identifiant de zone « %eth0 »). */
function parseIPv6(input: string): number[] | null {
  const ip = input.split("%")[0];
  if (!net.isIPv6(ip)) return null;
  let text = ip;
  const dotted = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const v4 = parseIPv4(dotted[1]);
    if (!v4) return null;
    text = text.slice(0, -dotted[1].length) + ((v4[0] << 8) | v4[1]).toString(16) + ":" + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const toGroups = (s: string) => (s === "" ? [] : s.split(":").map((g) => parseInt(g, 16)));
  const head = toGroups(halves[0]);
  const tail = halves.length === 2 ? toGroups(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const groups = [...head, ...new Array<number>(halves.length === 2 ? missing : 0).fill(0), ...tail];
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

function isBlockedIPv4(o: number[]): boolean {
  const [a, b, c] = o;
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10
    a === 127 ||
    (a === 169 && b === 254) || // lien local, dont les métadonnées cloud 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24
    (a === 192 && b === 0 && c === 2) || // 192.0.2.0/24
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224 // multicast 224/4, réservé 240/4, 255.255.255.255
  );
}

/** Vrai pour toute adresse non publique (bouclage, privée, lien local, réservée, multicast…). Une chaîne qui n'est pas une IP : bloquée. */
export function isBlockedAddress(ip: string): boolean {
  const text = ip.trim().replace(/^\[|\]$/g, "");
  if (net.isIPv4(text)) {
    const o = parseIPv4(text);
    return o === null || isBlockedIPv4(o);
  }
  const g = parseIPv6(text);
  if (g === null) return true;
  const v4 = (hi: number, lo: number) => [hi >> 8, hi & 255, lo >> 8, lo & 255];
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isBlockedIPv4(v4(g[6], g[7])); // ::ffff:a.b.c.d
  if (g.slice(0, 4).every((x) => x === 0) && g[4] === 0xffff && g[5] === 0) return true; // ::ffff:0:a.b.c.d (SIIT, ::ffff:0:0:0/96)
  if (g.slice(0, 6).every((x) => x === 0)) return true; // ::, ::1 et ::a.b.c.d (compatible IPv4, obsolète)
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true; // fe80::/10 (et fec0::/10 obsolète)
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return true; // documentation 2001:db8::/32, Teredo 2001::/32
  if (g[0] === 0x0064 && g[1] === 0xff9b) return true; // 64:ff9b::/96 (et NAT64 local 64:ff9b:1::/48)
  if (g[0] === 0x2002) return isBlockedIPv4(v4(g[1], g[2])); // 6to4 : on juge l'IPv4 embarquée
  return false;
}

/**
 * Décision pure : l'en-tête Authorization peut-il partir vers cette URL ?
 * - https : oui ;
 * - http : seulement si `allowOverHttp` (site choisi explicitement en http) ET qu'aucun saut précédent de la chaîne n'était en https
 *   (`sawHttps`) : un retour de https vers http ne reçoit jamais les identifiants.
 */
export function shouldSendCredentials(p: { url: string | URL; allowOverHttp: boolean; sawHttps: boolean }): boolean {
  let protocol: string;
  try {
    protocol = (p.url instanceof URL ? p.url : new URL(p.url)).protocol;
  } catch {
    return false;
  }
  if (protocol === "https:") return true;
  if (protocol === "http:") return p.allowOverHttp && !p.sawHttps;
  return false;
}

// ───────────── User-Agent ─────────────

export function buildUserAgent(bot: AuditBotValue, dashboardUrl: string): string {
  const token = `compatible; MissionControlAudit/1.0; +${dashboardUrl}`;
  return bot === "MOBILE"
    ? `Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (${token})`
    : `Mozilla/5.0 (${token})`;
}

// ───────────── Récupérateur ─────────────

export interface GuardedFetcherOptions {
  /** Domaine du site (sans protocole). Seul cet hôte (avec ou sans « www. ») peut être lu. */
  domain: string;
  userAgent: string;
  /** Identifiants HTTP (Basic), envoyés uniquement au domaine du site. */
  credentials?: { utilisateur: string; motDePasse: string } | null;
  /**
   * Autorise l'envoi des identifiants sur une requête http (défaut faux). À n'activer que si l'adresse de départ du site est
   * explicitement en http (site sans https). Même activée, aucune requête http qui suit un saut https n'en reçoit.
   */
  allowCredentialsOverHttp?: boolean;
  defaultTimeoutMs?: number;
  /** Délai global d'une chaîne de redirections (`fetchFollow`), en plus du délai par saut. Défaut : 45 000 ms. */
  totalTimeoutMs?: number;
  defaultMaxBytes?: number;
  allowedPorts?: number[];
  /**
   * SONDE DE LIENS EXTERNES (HEAD du statut d'une cible hors du site) : accepte tout hôte PUBLIC (adresses privées, de bouclage et
   * link-local toujours refusées, ports 80 et 443 seulement). Les identifiants HTTP ne sont JAMAIS envoyés dans ce mode. Ne jamais
   * l'utiliser pour lire des pages : il ne sert qu'à connaître un code de réponse.
   */
  allowAnyHost?: boolean;
  /**
   * POUR LES TESTS SEULEMENT (serveur local sur 127.0.0.1) : jamais alimenté par des réglages ni par une donnée venue de
   * l'extérieur. Chaque crochet remplace le contrôle correspondant.
   */
  testHooks?: {
    lookup?: (hostname: string) => Promise<{ address: string; family: 4 | 6 }[]>;
    allowAddress?: (ip: string) => boolean;
    allowPort?: (port: number) => boolean;
  };
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 45_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_HOPS = 10;
const DEFAULT_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Adresse sans paramètres ni identifiants, pour les messages d'erreur. */
function safeUrl(u: URL): string {
  return `${u.protocol}//${u.host}${u.pathname}`.slice(0, 200);
}

const TLS_REASONS: Record<string, string> = {
  CERT_HAS_EXPIRED: "certificat expiré",
  CERT_NOT_YET_VALID: "certificat pas encore valide",
  ERR_TLS_CERT_ALTNAME_INVALID: "le nom du site n'est pas couvert par le certificat",
  HOSTNAME_MISMATCH: "le nom du site n'est pas couvert par le certificat",
  DEPTH_ZERO_SELF_SIGNED_CERT: "certificat auto-signé",
  SELF_SIGNED_CERT_IN_CHAIN: "certificat auto-signé dans la chaîne",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "chaîne de certification incomplète",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "autorité de certification inconnue",
  CERT_REVOKED: "certificat révoqué",
};

function isTlsCode(code: string | undefined): boolean {
  return !!code && (code in TLS_REASONS || /^(ERR_TLS|ERR_SSL|ERR_OSSL|CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED)/.test(code) || code === "EPROTO");
}

export function createGuardedFetcher(opts: GuardedFetcherOptions): GuardedFetcher {
  const siteHost = normalizeHost(opts.domain);
  const allowedPorts = opts.allowedPorts ?? [80, 443];
  const defaultTimeout = opts.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const defaultMaxBytes = opts.defaultMaxBytes ?? DEFAULT_MAX_BYTES;
  const defaultTotalTimeout = opts.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS;
  const hooks = opts.testHooks;
  const addressBlocked = (ip: string) => (hooks?.allowAddress ? !hooks.allowAddress(ip) : isBlockedAddress(ip));
  const portAllowed = (port: number) => (hooks?.allowPort ? hooks.allowPort(port) : allowedPorts.includes(port));
  const basic = opts.credentials && !opts.allowAnyHost ? `Basic ${Buffer.from(`${opts.credentials.utilisateur}:${opts.credentials.motDePasse}`, "utf8").toString("base64")}` : null;

  const resolveHost = async (hostname: string) =>
    hooks?.lookup ? hooks.lookup(hostname) : ((await dns.promises.lookup(hostname, { all: true, verbatim: true })) as { address: string; family: 4 | 6 }[]);

  const dnsFailure = (host: string, e: unknown) => {
    const code = (e as { code?: string })?.code;
    return new FetchGuardError("DNS", `Le nom « ${host} » n'a pas pu être résolu${code ? ` (${code})` : ""}.`);
  };

  /** Résout et valide : toutes les adresses doivent être publiques. */
  async function validatedAddresses(hostname: string): Promise<{ address: string; family: 4 | 6 }[]> {
    let list: { address: string; family: 4 | 6 }[];
    try {
      list = await resolveHost(hostname);
    } catch (e) {
      throw dnsFailure(hostname, e);
    }
    if (!list.length) throw dnsFailure(hostname, { code: "ENODATA" });
    if (list.some((a) => addressBlocked(a.address))) {
      throw new FetchGuardError("PRIVATE_ADDRESS", `Le nom « ${hostname} » pointe vers une adresse non publique : lecture refusée.`);
    }
    return list;
  }

  /** Contrôles sans réseau : protocole, identifiants, domaine, port. Renvoie l'URL analysée. */
  function checkUrl(raw: string): URL {
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      throw new FetchGuardError("BAD_URL", "Adresse illisible.");
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new FetchGuardError("BAD_URL", `Protocole refusé (${u.protocol.replace(":", "")}) : seules les adresses http et https sont lues.`);
    if (u.username || u.password) throw new FetchGuardError("BAD_URL", "Adresse refusée : elle contient des identifiants.");
    if (!opts.allowAnyHost && normalizeHost(u.hostname) !== siteHost) throw new FetchGuardError("OUT_OF_SCOPE", `Adresse hors du site refusée (${safeUrl(u)}).`);
    const port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
    if (!portAllowed(port)) throw new FetchGuardError("BAD_PORT", `Port ${port} non autorisé.`);
    return u;
  }

  const bareHost = (u: URL) => u.hostname.replace(/^\[|\]$/g, "");

  async function assertAllowed(raw: string): Promise<void> {
    const u = checkUrl(raw);
    const host = bareHost(u);
    if (net.isIP(host)) {
      if (addressBlocked(host)) throw new FetchGuardError("PRIVATE_ADDRESS", "Adresse IP non publique : lecture refusée.");
      return;
    }
    await validatedAddresses(host);
  }

  async function fetchOnce(req: FetchRequest): Promise<FetchResponse> {
    return fetchHop(req, false);
  }

  /** Une requête. `sawHttps` : un saut précédent de la chaîne était en https (les identifiants ne repartent alors jamais sur http). */
  async function fetchHop(req: FetchRequest, sawHttps: boolean): Promise<FetchResponse> {
    const u = checkUrl(req.url);
    const host = bareHost(u);
    if (net.isIP(host) && addressBlocked(host)) throw new FetchGuardError("PRIVATE_ADDRESS", "Adresse IP non publique : lecture refusée.");

    const method = req.method ?? "GET";
    const maxBytes = req.maxBytes ?? defaultMaxBytes;
    const timeoutMs = req.timeoutMs ?? defaultTimeout;
    const headers: Record<string, string> = {
      "User-Agent": opts.userAgent,
      Accept: req.accept ?? DEFAULT_ACCEPT,
      "Accept-Encoding": "gzip, deflate, br",
      "Accept-Language": "fr,en;q=0.8",
    };
    // Le domaine a été vérifié juste au-dessus ; jamais d'envoi ailleurs, ni en clair (sauf choix explicite d'un site en http).
    if (basic && shouldSendCredentials({ url: u, allowOverHttp: opts.allowCredentialsOverHttp === true, sawHttps })) headers.Authorization = basic;

    return new Promise<FetchResponse>((resolve, reject) => {
      const started = performance.now();
      let ttfbMs = 0;
      let settled = false;
      let gotResponse = false;
      let guardError: FetchGuardError | null = null;
      let decoder: zlib.Gunzip | zlib.Inflate | zlib.InflateRaw | zlib.BrotliDecompress | null = null;
      let request: http.ClientRequest | null = null;

      const cleanup = () => {
        clearTimeout(timer);
        decoder?.destroy();
        request?.destroy();
      };
      const fail = (e: FetchGuardError) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(e);
      };
      const succeed = (r: FetchResponse) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(r);
      };
      const timer = setTimeout(() => fail(new FetchGuardError("TIMEOUT", `Délai dépassé (${Math.round(timeoutMs / 1000)} s) pour ${safeUrl(u)}.`)), timeoutMs);

      // Résolution unique, validée : la connexion se fait sur l'adresse renvoyée ici.
      const lookup = (hostname: string, options: dns.LookupOptions, cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void) => {
        validatedAddresses(hostname).then(
          (list) => {
            const wanted = options.family === 4 || options.family === 6 ? list.filter((a) => a.family === options.family) : list;
            const usable = wanted.length ? wanted : list;
            if (options.all) cb(null, usable.map((a) => ({ address: a.address, family: a.family })));
            else cb(null, usable[0].address, usable[0].family);
          },
          (e: FetchGuardError) => {
            guardError = e;
            cb(e as unknown as NodeJS.ErrnoException, "");
          },
        );
      };

      const onNetworkError = (e: unknown) => {
        if (guardError) return fail(guardError);
        if (e instanceof FetchGuardError) return fail(e);
        const code = (e as { code?: string })?.code;
        if (isTlsCode(code)) {
          const reason = (code && TLS_REASONS[code]) || "connexion sécurisée refusée";
          return fail(new FetchGuardError("TLS", `Certificat HTTPS invalide : ${reason}.`));
        }
        if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA" || code === "EAI_NODATA") return fail(dnsFailure(u.hostname, e));
        if (gotResponse) return fail(new FetchGuardError("ABORTED", `Connexion interrompue pendant la lecture de ${safeUrl(u)}.`));
        return fail(new FetchGuardError("CONNECT", `Connexion impossible à ${u.host}${code ? ` (${code})` : ""}.`));
      };

      const lib = u.protocol === "https:" ? https : http;
      try {
        request = lib.request(
          {
            protocol: u.protocol,
            hostname: host,
            port: u.port || undefined,
            path: u.pathname + u.search,
            method,
            headers,
            agent: false,
            lookup,
          },
          (res) => {
            gotResponse = true;
            ttfbMs = Math.round(performance.now() - started);
            const outHeaders: Record<string, string> = {};
            for (const [k, v] of Object.entries(res.headers)) {
              if (k === "set-cookie" || v === undefined) continue;
              outHeaders[k] = Array.isArray(v) ? v.join(", ") : v;
            }
            const cl = Number.parseInt(outHeaders["content-length"] ?? "", 10);
            const contentLength = Number.isFinite(cl) ? cl : null;
            const finish = (chunks: Buffer[], total: number, truncated: boolean) =>
              succeed({
                url: req.url,
                status: res.statusCode ?? 0,
                headers: outHeaders,
                body: Buffer.concat(chunks, total),
                bodyBytes: total,
                contentLength,
                truncated,
                elapsedMs: Math.round(performance.now() - started),
                ttfbMs,
              });

            if (method === "HEAD") {
              res.resume();
              return finish([], 0, false);
            }

            const chunks: Buffer[] = [];
            let total = 0;
            let over = false;
            /** Ajoute des octets décompressés ; coupe dès que `maxBytes` est dépassé. */
            const take = (buf: Buffer) => {
              if (settled || over) return;
              const room = maxBytes - total;
              if (buf.length > room) {
                if (room > 0) {
                  chunks.push(buf.subarray(0, room));
                  total += room;
                }
                over = true;
                return finish(chunks, total, true);
              }
              chunks.push(buf);
              total += buf.length;
            };

            const encoding = (outHeaders["content-encoding"] ?? "").trim().toLowerCase();
            const makeDecoder = (first: Buffer) => {
              if (encoding === "gzip" || encoding === "x-gzip") return zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
              if (encoding === "br") return zlib.createBrotliDecompress({ finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH });
              if (encoding === "deflate") {
                // « deflate » devrait être au format zlib, mais certains serveurs envoient du deflate brut : on regarde l'en-tête.
                const zlibHeader = first.length >= 2 && (first[0] & 0x0f) === 8 && ((first[0] << 8) | first[1]) % 31 === 0;
                return zlibHeader ? zlib.createInflate({ finishFlush: zlib.constants.Z_SYNC_FLUSH }) : zlib.createInflateRaw({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
              }
              return null;
            };

            res.on("error", onNetworkError);
            res.on("data", (chunk: Buffer) => {
              if (settled) return;
              if (!encoding || !["gzip", "x-gzip", "br", "deflate"].includes(encoding)) return take(chunk);
              if (!decoder) {
                decoder = makeDecoder(chunk);
                decoder!.on("data", (d: Buffer) => take(d));
                decoder!.on("error", () => {
                  if (total > 0 && !settled) finish(chunks, total, false); // flux compressé coupé net : on garde ce qui est lu
                  else fail(new FetchGuardError("CONNECT", `Réponse illisible (compression invalide) pour ${safeUrl(u)}.`));
                });
                decoder!.on("end", () => finish(chunks, total, false));
              }
              if (!decoder!.write(chunk)) {
                res.pause();
                decoder!.once("drain", () => res.resume());
              }
            });
            res.on("end", () => {
              if (decoder) decoder.end();
              else finish(chunks, total, false);
            });
            res.on("close", () => {
              if (!res.complete && !settled) onNetworkError(Object.assign(new Error("aborted"), { code: "ECONNRESET" }));
            });
          },
        );
        request.on("error", onNetworkError);
        request.end();
      } catch (e) {
        onNetworkError(e);
      }
    });
  }

  async function fetchFollow(req: FetchRequest & { totalTimeoutMs?: number }, followOpts?: { maxHops?: number }): Promise<FollowResult> {
    const maxHops = followOpts?.maxHops ?? DEFAULT_MAX_HOPS;
    const totalMs = req.totalTimeoutMs ?? defaultTotalTimeout;
    const deadline = Date.now() + totalMs;
    const hopTimeout = req.timeoutMs ?? defaultTimeout;
    const totalError = () => new FetchGuardError("TIMEOUT", `Délai total dépassé (${Math.round(totalMs / 1000)} s) pour la page et ses redirections.`);
    const chain: RedirectHop[] = [];
    const visited = new Set<string>();
    let current = req.url;
    let sawHttps = false;
    for (;;) {
      visited.add(keyOf(current));
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw totalError();
      let response: FetchResponse;
      try {
        // Le délai du saut est plafonné par ce qui reste du délai global.
        response = await fetchHop({ ...req, url: current, timeoutMs: Math.min(hopTimeout, remaining) }, sawHttps);
      } catch (e) {
        if (e instanceof FetchGuardError && e.code === "TIMEOUT" && remaining < hopTimeout) throw totalError();
        throw e;
      }
      if (current.toLowerCase().startsWith("https:")) sawHttps = true;
      const location = response.headers.location;
      if (!REDIRECT_STATUSES.has(response.status) || !location) {
        return { response, chain, finalUrl: current, loop: false, tooManyRedirects: false, leftDomain: null };
      }
      let target: string;
      try {
        const t = new URL(location, current);
        t.hash = "";
        target = t.href;
      } catch {
        // Location illisible : la réponse reste la dernière obtenue, sans suite.
        return { response, chain, finalUrl: current, loop: false, tooManyRedirects: false, leftDomain: null };
      }
      chain.push({ url: current, status: response.status });
      const stop = { response, chain, finalUrl: target };
      if (!isSameSite(target)) return { ...stop, loop: false, tooManyRedirects: false, leftDomain: target };
      if (visited.has(keyOf(target))) return { ...stop, loop: true, tooManyRedirects: false, leftDomain: null };
      if (chain.length > maxHops) return { ...stop, loop: false, tooManyRedirects: true, leftDomain: null };
      current = target;
    }
  }

  const keyOf = (url: string) => {
    try {
      return new URL(url).href;
    } catch {
      return url;
    }
  };

  /** Même site (http(s), même hôte) ? Les ports et l'adresse IP sont contrôlés à la requête suivante. */
  function isSameSite(url: string): boolean {
    try {
      const u = new URL(url);
      return (u.protocol === "http:" || u.protocol === "https:") && normalizeHost(u.hostname) === siteHost;
    } catch {
      return false;
    }
  }

  return { fetchOnce, fetchFollow, assertAllowed };
}
