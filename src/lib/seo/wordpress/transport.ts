/**
 * Transport HTTP du client WordPress (GET et POST JSON), calqué sur les garanties de `audit/fetch-guard.ts` :
 * - résolution DNS UNIQUE, faite par la fonction `lookup` passée à `node:http(s)` ; TOUTES les adresses sont validées et la connexion
 *   se fait sur l'adresse validée (pas de « DNS rebinding ») ; `agent: false` ; certificat toujours vérifié ; aucun cookie ;
 * - ne suit JAMAIS une redirection (la réponse 3xx est renvoyée telle quelle) ;
 * - hôte public : ports 80 et 443 seulement, toute adresse non publique refusée ; hôte local : accepté seulement avec `allowLocal`
 *   et si toutes les adresses résolues sont des adresses de bouclage ;
 * - l'en-tête Authorization ne part que sur https (ou sur un hôte local avec `allowLocal`), sinon INSECURE_URL avant toute connexion ;
 *   il n'apparaît jamais dans un message d'erreur ni dans un log ;
 * - décompression gzip / deflate / brotli en FLUX borné par `maxBytes` ; un corps plus grand lève TOO_LARGE (jamais de troncature).
 */
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";
import { isBlockedAddress } from "@/lib/seo/audit/fetch-guard";
import { isLocalHost } from "./site-url";
import { WP_LIMITS, WordPressError, type WpHttpRequest, type WpHttpResponse, type WpTransport } from "./types";

export interface WordPressTransportOptions {
  /** Autorise les hôtes locaux (localhost, 127.0.0.1, [::1]) : pour le développement et les tests seulement. */
  allowLocal?: boolean;
  /** POUR LES TESTS SEULEMENT : remplace la résolution DNS. Jamais alimenté par une donnée venue de l'extérieur. */
  testHooks?: {
    lookup?: (hostname: string) => Promise<{ address: string; family: 4 | 6 }[]>;
  };
}

type Resolved = { address: string; family: 4 | 6 };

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

/** Adresse sans paramètres ni identifiants, pour les messages d'erreur. */
function safeUrl(u: URL): string {
  return `${u.protocol}//${u.host}${u.pathname}`.slice(0, 200);
}

function isLoopbackAddress(ip: string): boolean {
  const text = ip.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIPv4(text)) return text.split(".")[0] === "127";
  if (text === "::1" || text === "0:0:0:0:0:0:0:1") return true;
  const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return !!mapped && mapped[1].split(".")[0] === "127";
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const n = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === n);
}

export function createWordPressTransport(opts: WordPressTransportOptions = {}): WpTransport {
  const allowLocal = opts.allowLocal === true;
  const hooks = opts.testHooks;

  const resolveHost = async (hostname: string): Promise<Resolved[]> =>
    hooks?.lookup ? hooks.lookup(hostname) : ((await dns.promises.lookup(hostname, { all: true, verbatim: true })) as Resolved[]);

  const dnsFailure = (host: string, e: unknown) => {
    const code = (e as { code?: string })?.code;
    return new WordPressError("DNS", `Le nom « ${host} » n'a pas pu être résolu${code ? ` (${code})` : ""}.`);
  };

  /** Résout et valide : adresses toutes publiques (hôte public) ou toutes de bouclage (hôte local autorisé). */
  async function validatedAddresses(hostname: string, local: boolean): Promise<Resolved[]> {
    let list: Resolved[];
    try {
      list = await resolveHost(hostname);
    } catch (e) {
      throw dnsFailure(hostname, e);
    }
    if (!list.length) throw dnsFailure(hostname, { code: "ENODATA" });
    if (local) {
      if (list.some((a) => !isLoopbackAddress(a.address))) {
        throw new WordPressError("BLOCKED_ADDRESS", `Le nom « ${hostname} » ne pointe pas vers l'adresse locale : connexion refusée.`);
      }
    } else if (list.some((a) => isBlockedAddress(a.address))) {
      throw new WordPressError("BLOCKED_ADDRESS", `Le nom « ${hostname} » pointe vers une adresse non publique : connexion refusée.`);
    }
    return list;
  }

  async function send(req: WpHttpRequest): Promise<WpHttpResponse> {
    // ───── Contrôles sans réseau ─────
    let u: URL;
    try {
      u = new URL(req.url);
    } catch {
      throw new WordPressError("INVALID_URL", "Adresse illisible.");
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      throw new WordPressError("INVALID_URL", `Protocole refusé (${u.protocol.replace(":", "")}) : seules les adresses http et https sont acceptées.`);
    }
    if (u.username || u.password) throw new WordPressError("INVALID_URL", "Adresse refusée : elle contient des identifiants.");

    const host = u.hostname.replace(/^\[|\]$/g, "");
    const local = isLocalHost(host);
    if (local && !allowLocal) throw new WordPressError("BLOCKED_ADDRESS", "Les adresses locales ne sont pas autorisées.");
    const port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
    if (!local && port !== 80 && port !== 443) throw new WordPressError("BAD_PORT", `Port ${port} non autorisé : seuls les ports 80 et 443 sont acceptés.`);
    if (net.isIP(host)) {
      if (local ? !isLoopbackAddress(host) : isBlockedAddress(host)) {
        throw new WordPressError("BLOCKED_ADDRESS", "Adresse IP non publique : connexion refusée.");
      }
    }

    const method = req.method;
    const maxBytes = req.maxBytes ?? WP_LIMITS.maxResponseBytes;
    const timeoutMs = req.timeoutMs ?? WP_LIMITS.requestTimeoutMs;

    const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "MissionControl-WordPress/1.0", "Accept-Encoding": "gzip, deflate, br" };
    for (const [k, v] of Object.entries(req.headers ?? {})) {
      if (/^(cookie|host|content-length|transfer-encoding|connection)$/i.test(k)) continue;
      // Un en-tête fourni par l'appelant remplace la valeur par défaut de même nom.
      for (const existing of Object.keys(headers)) if (existing.toLowerCase() === k.toLowerCase()) delete headers[existing];
      headers[k] = v;
    }
    if (hasHeader(headers, "authorization") && u.protocol !== "https:" && !(local && allowLocal)) {
      throw new WordPressError("INSECURE_URL", "Les identifiants ne sont envoyés qu'en https : connexion refusée.");
    }
    let payload: Buffer | null = null;
    if (req.body !== undefined && method === "POST") {
      payload = Buffer.from(req.body, "utf8");
      if (!hasHeader(headers, "content-type")) headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(payload.length);
    } else if (method === "POST") {
      headers["Content-Length"] = "0";
    }

    // ───── Requête ─────
    return new Promise<WpHttpResponse>((resolve, reject) => {
      let settled = false;
      let gotResponse = false;
      let guardError: WordPressError | null = null;
      let decoder: zlib.Gunzip | zlib.Inflate | zlib.InflateRaw | zlib.BrotliDecompress | null = null;
      let request: http.ClientRequest | null = null;

      const cleanup = () => {
        clearTimeout(timer);
        decoder?.destroy();
        request?.destroy();
      };
      const fail = (e: WordPressError) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(e);
      };
      const succeed = (r: WpHttpResponse) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(r);
      };
      const timer = setTimeout(
        () => fail(new WordPressError("TIMEOUT", `Le site n'a pas répondu dans le délai imparti (${Math.max(1, Math.round(timeoutMs / 1000))} s) : ${safeUrl(u)}.`)),
        timeoutMs,
      );
      const tooLarge = () =>
        new WordPressError("TOO_LARGE", `La réponse du site dépasse la taille autorisée (${Math.round(maxBytes / 1024)} Ko) : ${safeUrl(u)}.`);

      // Résolution unique, validée : la connexion se fait sur l'adresse renvoyée ici.
      const lookup = (
        hostname: string,
        options: dns.LookupOptions,
        cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void,
      ) => {
        validatedAddresses(hostname, local).then(
          (list) => {
            const wanted = options.family === 4 || options.family === 6 ? list.filter((a) => a.family === options.family) : list;
            const usable = wanted.length ? wanted : list;
            if (options.all) cb(null, usable.map((a) => ({ address: a.address, family: a.family })));
            else cb(null, usable[0].address, usable[0].family);
          },
          (e: WordPressError) => {
            guardError = e;
            cb(e as unknown as NodeJS.ErrnoException, "");
          },
        );
      };

      const onNetworkError = (e: unknown) => {
        if (guardError) return fail(guardError);
        if (e instanceof WordPressError) return fail(e);
        const code = (e as { code?: string })?.code;
        if (isTlsCode(code)) {
          const reason = (code && TLS_REASONS[code]) || "connexion sécurisée refusée";
          return fail(new WordPressError("TLS", `Certificat HTTPS invalide : ${reason}.`));
        }
        if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA" || code === "EAI_NODATA") return fail(dnsFailure(u.hostname, e));
        if (gotResponse) return fail(new WordPressError("CONNECT", `Connexion interrompue pendant la lecture de la réponse de ${safeUrl(u)}.`));
        return fail(new WordPressError("CONNECT", `Connexion impossible à ${u.host}${code ? ` (${code})` : ""}.`));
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
            const outHeaders: Record<string, string> = {};
            for (const [k, v] of Object.entries(res.headers)) {
              if (k === "set-cookie" || v === undefined) continue;
              outHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : v;
            }
            const declared = Number.parseInt(outHeaders["content-length"] ?? "", 10);
            const encoding = (outHeaders["content-encoding"] ?? "").trim().toLowerCase();
            const compressed = ["gzip", "x-gzip", "br", "deflate"].includes(encoding);
            // Corps non compressé annoncé trop grand : inutile de le lire.
            if (!compressed && Number.isFinite(declared) && declared > maxBytes) return fail(tooLarge());

            const chunks: Buffer[] = [];
            let total = 0;
            const finish = () => succeed({ status: res.statusCode ?? 0, headers: outHeaders, body: Buffer.concat(chunks, total).toString("utf8") });
            const take = (buf: Buffer) => {
              if (settled) return;
              total += buf.length;
              if (total > maxBytes) return fail(tooLarge());
              chunks.push(buf);
            };
            const makeDecoder = (first: Buffer) => {
              if (encoding === "gzip" || encoding === "x-gzip") return zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
              if (encoding === "br") return zlib.createBrotliDecompress({ finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH });
              // « deflate » devrait être au format zlib, mais certains serveurs envoient du deflate brut : on regarde l'en-tête.
              const zlibHeader = first.length >= 2 && (first[0] & 0x0f) === 8 && ((first[0] << 8) | first[1]) % 31 === 0;
              return zlibHeader ? zlib.createInflate({ finishFlush: zlib.constants.Z_SYNC_FLUSH }) : zlib.createInflateRaw({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
            };

            res.on("error", onNetworkError);
            res.on("data", (chunk: Buffer) => {
              if (settled) return;
              if (!compressed) return take(chunk);
              if (!decoder) {
                const d = makeDecoder(chunk);
                decoder = d;
                d.on("data", (b: Buffer) => take(b));
                d.on("error", () => fail(new WordPressError("BAD_RESPONSE", `Réponse illisible (compression invalide) : ${safeUrl(u)}.`)));
                d.on("end", finish);
              }
              if (!decoder.write(chunk)) {
                res.pause();
                decoder.once("drain", () => res.resume());
              }
            });
            res.on("end", () => {
              if (decoder) decoder.end();
              else finish();
            });
            res.on("close", () => {
              if (!res.complete && !settled) onNetworkError(Object.assign(new Error("aborted"), { code: "ECONNRESET" }));
            });
          },
        );
        request.on("error", onNetworkError);
        request.end(payload ?? undefined);
      } catch (e) {
        onNetworkError(e);
      }
    });
  }

  return { send };
}
