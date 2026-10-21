/**
 * Inspection du certificat HTTPS d'un site (lot 1 « seo-audit »). On ouvre une connexion TLS vers `<hôte>:443` pour LIRE le
 * certificat, même invalide (`rejectUnauthorized: false`) : aucune donnée n'est envoyée. La résolution DNS refuse les adresses
 * non publiques. Aucune erreur n'est levée : le résultat porte un champ `error` en français.
 */
import dns from "node:dns";
import net from "node:net";
import tls from "node:tls";
import { isBlockedAddress } from "./fetch-guard";
import type { AuditSiteFactsExtended } from "./crawl-types";

export type CertificateInfo = NonNullable<AuditSiteFactsExtended["certificate"]>;

/** Partie du certificat dont la décision a besoin (compatible avec `tls.PeerCertificate`, simulable dans les tests). */
export type CertificateLike = {
  subject?: { CN?: string | string[] } | null;
  issuer?: { CN?: string | string[]; O?: string | string[] } | null;
  subjectaltname?: string;
  valid_to?: string;
};

export interface InspectOptions {
  timeoutMs?: number;
  port?: number;
  /** Date de référence pour l'expiration (tests). */
  now?: Date;
}

const DEFAULT_TIMEOUT_MS = 10_000;

const first = (v: string | string[] | undefined): string | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/** Noms couverts : entrées DNS du SAN puis nom courant (CN), sans doublon. */
export function certificateNames(cert: CertificateLike): string[] {
  const names: string[] = [];
  const add = (n: string | null | undefined) => {
    const v = n?.trim();
    if (v && !names.includes(v)) names.push(v);
  };
  for (const part of (cert.subjectaltname ?? "").split(/,\s*/)) {
    const m = /^DNS:(.+)$/i.exec(part.trim());
    if (m) add(m[1].replace(/^"|"$/g, ""));
  }
  const cn = cert.subject?.CN;
  for (const v of Array.isArray(cn) ? cn : [cn]) add(v);
  return names;
}

const AUTH_MESSAGES: Record<string, string> = {
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "La chaîne de certification est incomplète : un certificat intermédiaire manque.",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "L'autorité de certification n'est pas reconnue.",
  SELF_SIGNED_CERT_IN_CHAIN: "Le certificat repose sur une autorité non reconnue (auto-signée).",
  DEPTH_ZERO_SELF_SIGNED_CERT: "Le certificat est auto-signé.",
  CERT_HAS_EXPIRED: "Le certificat a expiré.",
  CERT_NOT_YET_VALID: "Le certificat n'est pas encore valide.",
  CERT_REVOKED: "Le certificat a été révoqué.",
  ERR_TLS_CERT_ALTNAME_INVALID: "Le certificat ne couvre pas ce domaine.",
};

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Décision pure à partir du certificat lu. `authorized` : le magasin de confiance de Node a validé la chaîne ;
 * `authorizationError` : son code d'erreur sinon. valide = autorisé ET non expiré ET nom couvert.
 */
export function evaluateCertificate(
  host: string,
  cert: CertificateLike | null,
  authorized: boolean,
  authorizationError: string | null,
  now: Date = new Date(),
): CertificateInfo {
  if (!cert || (!cert.valid_to && !cert.subjectaltname && !cert.subject)) {
    return { valid: false, validUntil: null, hostnameMatch: null, subjectNames: [], issuer: null, error: "Aucun certificat n'a été présenté par le serveur." };
  }
  const parsedEnd = cert.valid_to ? new Date(cert.valid_to) : null;
  const validUntil = parsedEnd && !Number.isNaN(parsedEnd.getTime()) ? parsedEnd : null;
  const expired = validUntil !== null && validUntil.getTime() < now.getTime();
  const hostnameMatch = tls.checkServerIdentity(host, cert as tls.PeerCertificate) === undefined;
  const issuer = first(cert.issuer?.O) ?? first(cert.issuer?.CN);
  const subjectNames = certificateNames(cert);
  const valid = authorized && !expired && hostnameMatch && validUntil !== null;

  let error: string | null = null;
  if (!valid) {
    if (expired && validUntil) error = `Le certificat a expiré le ${formatDate(validUntil)}.`;
    else if (!hostnameMatch) error = "Le certificat ne couvre pas ce domaine.";
    else if (!authorized) error = (authorizationError && AUTH_MESSAGES[authorizationError]) || "Le certificat n'est pas approuvé par les autorités reconnues.";
    else error = "La date de fin de validité du certificat est illisible.";
  }
  return { valid, validUntil, hostnameMatch, subjectNames, issuer, error };
}

/** Résolution DNS qui refuse toute adresse non publique (même garde que le récupérateur). */
function guardedLookup(hostname: string, options: dns.LookupOptions, callback: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void): void {
  dns.lookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err, "", undefined);
    const list = addresses as dns.LookupAddress[];
    if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
      const refused = Object.assign(new Error("Adresse réseau non publique refusée."), { code: "PRIVATE_ADDRESS" }) as NodeJS.ErrnoException;
      return callback(refused, "", undefined);
    }
    if (options.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

function connectionMessage(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  switch (code) {
    case "PRIVATE_ADDRESS":
      return "Connexion refusée : le domaine pointe vers une adresse réseau non publique.";
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return "Le nom de domaine n'a pas pu être résolu.";
    case "ECONNREFUSED":
      return "Connexion refusée sur le port 443 : le site ne répond pas en HTTPS.";
    case "ETIMEDOUT":
    case "TIMEOUT":
      return "Délai dépassé lors de la connexion HTTPS.";
    default:
      return "La connexion HTTPS a échoué avant la lecture du certificat.";
  }
}

/** Lit le certificat présenté par `<hôte>:443`. Ne lève jamais. */
export function inspectCertificate(host: string, opts: InspectOptions = {}): Promise<CertificateInfo> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fail = (error: string): CertificateInfo => ({ valid: false, validUntil: null, hostnameMatch: null, subjectNames: [], issuer: null, error });

  if (net.isIP(host) && isBlockedAddress(host)) return Promise.resolve(fail(connectionMessage({ code: "PRIVATE_ADDRESS" })));

  return new Promise<CertificateInfo>((resolve) => {
    let done = false;
    let socket: tls.TLSSocket | null = null;
    const finish = (info: CertificateInfo) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket?.destroy();
      resolve(info);
    };
    const timer = setTimeout(() => finish(fail("Délai dépassé lors de la connexion HTTPS.")), timeoutMs);

    try {
      socket = tls.connect({
        host,
        port: opts.port ?? 443,
        servername: net.isIP(host) ? undefined : host,
        rejectUnauthorized: false, // on LIRE le certificat, valide ou non ; aucune donnée applicative n'est envoyée
        lookup: guardedLookup as unknown as net.LookupFunction,
      });
      socket.once("secureConnect", () => {
        try {
          const cert = socket!.getPeerCertificate();
          const err = socket!.authorizationError;
          finish(evaluateCertificate(host, cert as CertificateLike, socket!.authorized, err ? String(err) : null, opts.now));
        } catch {
          finish(fail("Le certificat n'a pas pu être lu."));
        }
      });
      socket.once("error", (error) => finish(fail(connectionMessage(error))));
    } catch (error) {
      finish(fail(connectionMessage(error)));
    }
  });
}
