/**
 * Adresse d'un site WordPress : normalisation sûre et construction des adresses de l'API REST.
 * Aucun accès réseau ici ; la garde réseau (DNS, ports, adresses) est dans `transport.ts`.
 */
import net from "node:net";
import { isBlockedAddress } from "@/lib/seo/audit/fetch-guard";
import { WP_LIMITS, WordPressError } from "./types";

/** Nom d'hôte sans crochets IPv6, en minuscules, sans point final. */
function bareHostname(hostname: string): string {
  return hostname.trim().replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
}

/** Vrai pour localhost, *.localhost, 127.0.0.1 (127.0.0.0/8) et [::1]. */
export function isLocalHost(hostname: string): boolean {
  const h = bareHostname(hostname);
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h === "::1") return true;
  return net.isIPv4(h) && h.split(".")[0] === "127";
}

export function normalizeSiteUrl(input: string, opts?: { allowLocal?: boolean }): string {
  const allowLocal = opts?.allowLocal === true;
  let text = typeof input === "string" ? input.trim() : "";
  if (!text) throw new WordPressError("INVALID_URL", "Indiquez l'adresse du site WordPress (par exemple https://exemple.com).");
  if (text.length > WP_LIMITS.siteUrlMax) {
    throw new WordPressError("INVALID_URL", `L'adresse du site est trop longue (${WP_LIMITS.siteUrlMax} caractères au maximum).`);
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    // Un autre schéma sans « // » (mailto:, javascript:, file:) n'est pas une adresse de site.
    if (/^(?:mailto|javascript|data|file|ftp|tel|blob):/i.test(text)) {
      throw new WordPressError("INVALID_URL", "Seules les adresses http et https sont acceptées.");
    }
    text = `https://${text.replace(/^\/\//, "")}`;
  }

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new WordPressError("INVALID_URL", "Adresse du site illisible. Exemple attendu : https://exemple.com");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new WordPressError("INVALID_URL", "Seules les adresses http et https sont acceptées.");
  }
  if (url.username || url.password) {
    throw new WordPressError("INVALID_URL", "L'adresse ne doit pas contenir d'identifiants : saisissez-les dans les champs prévus.");
  }
  if (!url.hostname) throw new WordPressError("INVALID_URL", "Adresse du site illisible. Exemple attendu : https://exemple.com");

  const host = bareHostname(url.hostname);
  const local = isLocalHost(host);
  if (local) {
    if (!allowLocal) throw new WordPressError("BLOCKED_ADDRESS", "Les adresses locales ne sont pas autorisées.");
  } else {
    if (net.isIP(host) && isBlockedAddress(host)) {
      throw new WordPressError("BLOCKED_ADDRESS", "Cette adresse IP n'est pas publique : elle n'est pas autorisée.");
    }
    if (url.protocol === "http:") {
      throw new WordPressError("INSECURE_URL", "Utilisez une adresse en https:// : les identifiants ne doivent jamais circuler en clair.");
    }
  }

  let path = url.pathname.replace(/\/+$/, "");
  path = path.replace(/\/(?:wp-json(?:\/.*)?|wp-admin(?:\/.*)?|wp-login\.php)$/i, "").replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

type QueryValue = string | number | boolean | undefined | null;

/** https://base/wp-json/wp/v2/<route>?<query> (route sans slash initial ; paramètres encodés, valeurs vides ignorées). */
export function wpApiUrl(baseUrl: string, route: string, query?: Record<string, QueryValue>): string {
  const base = baseUrl.replace(/\/+$/, "");
  const r = route.replace(/^\/+/, "");
  return `${base}/wp-json/wp/v2/${r}${buildQuery(query)}`;
}

/** Variante sans « permaliens propres » : `<base>/?rest_route=/wp/v2/<route>&…`. */
export function wpRestRouteUrl(baseUrl: string, route: string, query?: Record<string, QueryValue>): string {
  const base = baseUrl.replace(/\/+$/, "");
  const r = route.replace(/^\/+/, "");
  const params = new URLSearchParams();
  params.set("rest_route", `/wp/v2/${r}`);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  return `${base}/?${params.toString()}`;
}

function buildQuery(query?: Record<string, QueryValue>): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  const s = params.toString();
  return s ? `?${s}` : "";
}
