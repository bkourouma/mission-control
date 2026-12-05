/**
 * Format de l'envoi du script public/mc-vitals.js et sa validation STRICTE — logique PURE.
 *
 * Corps (texte JSON, envoyé en `text/plain` par `navigator.sendBeacon` pour rester une requête « simple » sans pré-vol CORS) :
 *
 *   {"v":1,"p":"/tarifs","d":"mobile","m":{"LCP":2140,"INP":96,"CLS":0.031,"FCP":1210,"TTFB":380}}
 *
 *   v : version du format, toujours 1 ;
 *   p : chemin de la page (normalisé ci-dessous) ;
 *   d : appareil, « desktop » | « mobile » | « tablet » ;
 *   m : 1 à 5 métriques parmi LCP, INP, CLS, FCP, TTFB ; millisecondes, sauf CLS (score sans unité) ; bornes : VITAL_BOUNDS.
 *
 * Toute autre clé, tout type inattendu, toute valeur hors bornes fait refuser l'envoi ENTIER (pas de tri partiel : un envoi
 * malformé ne vient pas du script). Le corps fait au plus WEB_VITALS_MAX_BODY_BYTES octets.
 */
import { isVitalDevice, isVitalMetric, isVitalValueInBounds, VITAL_METRICS, type VitalDevice, type VitalMetric } from "./metrics";

/** Version du format d'envoi. */
export const WEB_VITALS_PAYLOAD_VERSION = 1;
/** Plafond du corps, en octets (un envoi complet avec un chemin de 200 caractères fait environ 300 octets). */
export const WEB_VITALS_MAX_BODY_BYTES = 512;
/** Longueur maximale d'un chemin enregistré, après normalisation (les chemins plus longs sont tronqués). */
export const WEB_VITALS_MAX_PATH_LENGTH = 200;
/** Clé publique : 24 octets aléatoires en base64 « URL-sûre » = 32 caractères [A-Za-z0-9_-]. */
export const WEB_VITALS_KEY_RE = /^[A-Za-z0-9_-]{32}$/;

export const isWebVitalsKeyFormat = (key: unknown): key is string => typeof key === "string" && WEB_VITALS_KEY_RE.test(key);

export interface VitalsBeacon {
  path: string;
  device: VitalDevice;
  metrics: { metric: VitalMetric; value: number }[];
}

/** Longueur brute acceptée avant normalisation (au-delà : refus, pas de troncature d'un texte manifestement forgé). */
const MAX_RAW_PATH_LENGTH = 400;
/** ASCII imprimable seulement (0x21-0x7E) : un navigateur encode en %XX tout le reste du chemin (espaces, accents, contrôles). */
const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;
/** Caractères qu'un navigateur encode toujours dans un chemin : leur présence en clair trahit un envoi forgé. */
const NEVER_RAW_IN_PATH = /["<>\\^`{|}]/;

/**
 * Normalise un chemin de page : commence par « / », sans paramètres (?…) ni ancre (#…), barres obliques répétées fusionnées,
 * barre finale retirée (sauf « / » seul : « /tarifs/ » et « /tarifs » sont la même page), ASCII imprimable seulement,
 * tronqué à WEB_VITALS_MAX_PATH_LENGTH caractères (sans couper une séquence %XX). Retourne null si le chemin est inacceptable.
 * Idempotente : normaliser un chemin déjà normalisé le rend tel quel.
 */
export function normalizeVitalsPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_RAW_PATH_LENGTH) return null;
  let path = raw;
  const cut = path.search(/[?#]/);
  if (cut >= 0) path = path.slice(0, cut);
  if (!path.startsWith("/")) return null;
  if (!PRINTABLE_ASCII.test(path) || NEVER_RAW_IN_PATH.test(path)) return null;
  path = path.replace(/\/{2,}/g, "/");
  if (path.length > WEB_VITALS_MAX_PATH_LENGTH) path = path.slice(0, WEB_VITALS_MAX_PATH_LENGTH).replace(/%[0-9A-Fa-f]?$/, "");
  if (path.length > 1) path = path.replace(/\/+$/, "") || "/";
  return path;
}

const ALLOWED_TOP_KEYS = new Set(["v", "p", "d", "m"]);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** Valide un objet déjà décodé ; null au moindre écart. */
export function validateVitalsBeacon(input: unknown): VitalsBeacon | null {
  if (!isPlainObject(input)) return null;
  const keys = Object.keys(input);
  if (keys.length !== ALLOWED_TOP_KEYS.size || keys.some((k) => !ALLOWED_TOP_KEYS.has(k))) return null;
  if (input.v !== WEB_VITALS_PAYLOAD_VERSION) return null;
  const path = normalizeVitalsPath(input.p);
  if (!path) return null;
  if (!isVitalDevice(input.d)) return null;
  const m = input.m;
  if (!isPlainObject(m)) return null;
  const metricKeys = Object.keys(m);
  if (metricKeys.length === 0 || metricKeys.length > VITAL_METRICS.length) return null;
  const metrics: VitalsBeacon["metrics"] = [];
  for (const key of metricKeys) {
    if (!isVitalMetric(key)) return null;
    const value = m[key];
    if (!isVitalValueInBounds(key, value)) return null;
    metrics.push({ metric: key, value });
  }
  // Ordre stable (celui de VITAL_METRICS) : les écritures d'un même envoi se font toujours dans le même ordre.
  metrics.sort((a, b) => VITAL_METRICS.indexOf(a.metric) - VITAL_METRICS.indexOf(b.metric));
  return { path, device: input.d, metrics };
}

/** Décode et valide le texte du corps ; null si ce n'est pas du JSON ou si le contenu est refusé. */
export function parseVitalsBeacon(text: string): VitalsBeacon | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch {
    return null;
  }
  return validateVitalsBeacon(decoded);
}
