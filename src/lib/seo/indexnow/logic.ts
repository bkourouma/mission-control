/**
 * Règles pures d'IndexNow (aucun accès réseau ni base) : clé, adresses à envoyer, lecture défensive de la réponse.
 *
 * Bornes : l'API IndexNow accepte jusqu'à 10 000 adresses par envoi ; l'écran en limite 100 par envoi (prudence, et lecture
 * humaine possible). Format de clé IndexNow : 8 à 128 caractères parmi a-z, A-Z, 0-9 et « - ».
 */
import { randomBytes } from "node:crypto";
import { normalizeHost } from "@/lib/search";

export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
export const INDEXNOW_API_MAX_URLS = 10_000;
export const INDEXNOW_SCREEN_MAX_URLS = 100;
export const INDEXNOW_SAMPLE_SIZE = 20;
export const INDEXNOW_ERROR_MAX_CHARS = 300;
export const INDEXNOW_HISTORY_SIZE = 20;

const KEY_PATTERN = /^[a-zA-Z0-9-]{8,128}$/;

/** Clé aléatoire cryptographique : 32 caractères hexadécimaux. */
export function generateIndexNowKey(): string {
  return randomBytes(16).toString("hex");
}

export function isValidIndexNowKey(key: unknown): key is string {
  return typeof key === "string" && KEY_PATTERN.test(key);
}

export function keyFileName(key: string): string {
  return `${key}.txt`;
}

/** Adresse du fichier de clé sur l'hôte donné (https). */
export function keyFileUrl(host: string, key: string): string {
  return `https://${host}/${keyFileName(key)}`;
}

export type UrlCheck = { ok: true; urls: string[]; host: string } | { ok: false; error: string };

/**
 * Valide les adresses à envoyer : absolues en http(s), sur l'hôte du site (avec ou sans « www. », rien d'autre), sans identifiants,
 * dédoublonnées (le fragment « # » est retiré), 1 à `max` adresses. Toutes doivent utiliser la même variante d'hôte
 * (avec ou sans « www. ») : IndexNow rattache l'envoi à un seul hôte. Les lignes vides sont ignorées.
 */
export function validateIndexNowUrls(raw: readonly string[], siteDomain: string, max: number = INDEXNOW_SCREEN_MAX_URLS): UrlCheck {
  const site = normalizeHost(siteDomain);
  const seen = new Set<string>();
  const urls: string[] = [];
  const hosts = new Set<string>();
  for (const item of raw) {
    const text = typeof item === "string" ? item.trim() : "";
    if (!text) continue;
    let u: URL;
    try {
      u = new URL(text);
    } catch {
      return { ok: false, error: `Adresse illisible : « ${shorten(text)} ». Indiquez des adresses complètes, par exemple https://${site}/page.` };
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: `Adresse refusée (seules les adresses http et https sont acceptées) : « ${shorten(text)} ».` };
    if (u.username || u.password) return { ok: false, error: `Adresse refusée (elle contient des identifiants) : « ${shorten(text)} ».` };
    if (normalizeHost(u.hostname) !== site) return { ok: false, error: `Adresse d'un autre site : « ${shorten(text)} ». Seules les pages de ${site} peuvent être envoyées.` };
    u.hash = "";
    hosts.add(u.hostname.toLowerCase());
    if (seen.has(u.href)) continue;
    seen.add(u.href);
    urls.push(u.href);
  }
  if (urls.length === 0) return { ok: false, error: "Indiquez au moins une adresse à envoyer." };
  if (urls.length > max) return { ok: false, error: `Trop d'adresses : ${urls.length} pour ${max} au plus par envoi.` };
  if (hosts.size > 1) return { ok: false, error: `Mélange d'adresses avec et sans « www. » : faites un envoi pour chaque variante.` };
  return { ok: true, urls, host: [...hosts][0] };
}

function shorten(text: string): string {
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}

export interface IndexNowOutcome {
  ok: boolean;
  httpStatus: number | null;
  /** Phrase en français, sans corps brut ni secret. */
  message: string;
}

/**
 * Lecture DÉFENSIVE de la réponse de l'API (formes à confirmer au premier appel réel) : 200 et 202 = accepté ; le reste est traduit
 * en français. `httpStatus` nul = aucune réponse (réseau en échec). Le corps n'est jamais repris.
 */
export function interpretIndexNowResponse(httpStatus: number | null): IndexNowOutcome {
  if (httpStatus === null) return { ok: false, httpStatus, message: "Le service IndexNow n'a pas répondu (réseau ou délai dépassé). Réessayez plus tard." };
  if (httpStatus === 200) return { ok: true, httpStatus, message: "Envoi accepté par IndexNow." };
  if (httpStatus === 202) return { ok: true, httpStatus, message: "Envoi reçu par IndexNow ; la clé sera vérifiée de leur côté." };
  const refused = (m: string): IndexNowOutcome => ({ ok: false, httpStatus, message: m });
  switch (httpStatus) {
    case 400:
      return refused("IndexNow a refusé la demande (400) : format invalide.");
    case 403:
      return refused("IndexNow n'a pas pu valider la clé (403) : vérifiez que le fichier de clé est en ligne et que son contenu est exact.");
    case 422:
      return refused("IndexNow a refusé les adresses (422) : elles ne correspondent pas à l'hôte ou la clé ne correspond pas.");
    case 429:
      return refused("Trop d'envois (429) : IndexNow demande d'attendre. Réessayez plus tard.");
    default:
      return refused(
        httpStatus >= 500 ? `IndexNow est momentanément indisponible (${httpStatus}). Réessayez plus tard.` : `Réponse inattendue d'IndexNow (${httpStatus}).`,
      );
  }
}

/** Texte d'erreur à journaliser : borné, une seule ligne. */
export function boundedError(message: string | null): string | null {
  if (!message) return null;
  const one = message.replace(/\s+/g, " ").trim();
  return one.length > INDEXNOW_ERROR_MAX_CHARS ? `${one.slice(0, INDEXNOW_ERROR_MAX_CHARS - 1)}…` : one;
}

/** Contenu d'un fichier de clé conforme : la clé seule (espaces et fin de ligne autour tolérés). */
export function keyFileMatches(body: string, key: string): boolean {
  return body.replace(/^\uFEFF/, "").trim() === key;
}
