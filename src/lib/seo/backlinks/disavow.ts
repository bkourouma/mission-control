/**
 * Liste de désaveu : validation des entrées et construction du fichier au format de l'outil de désaveu de Google.
 * Module PUR (aucun import serveur).
 *
 * Désavouer demande à Google d'ignorer certains liens. L'application n'envoie RIEN à Google : elle tient la liste et
 * produit le fichier, que l'utilisateur dépose lui-même dans la Search Console.
 *
 * Format du fichier (texte UTF-8) : une entrée par ligne ; `domain:exemple.com` pour tout un domaine, l'adresse complète
 * pour une seule page ; les lignes qui commencent par `#` sont des commentaires.
 */
import { normalizeDomain } from "@/lib/dataforseo/domain";

export const DISAVOW_TYPES = ["domain", "url"] as const;
export type DisavowType = (typeof DISAVOW_TYPES)[number];

export const DISAVOW_TYPE_LABELS: Record<DisavowType, string> = {
  domain: "Domaine entier",
  url: "Page précise",
};

/** Longueur maximale d'une adresse (limite usuelle des navigateurs et de Google). */
export const DISAVOW_URL_MAX_LENGTH = 2048;
/** Longueur maximale d'une note (au-delà, elle est coupée). */
export const DISAVOW_NOTE_MAX_LENGTH = 500;

/** Adresse de l'outil de désaveu de Google. */
export const GOOGLE_DISAVOW_TOOL_URL = "https://search.google.com/search-console/disavow-links";

/** Rappel de prudence affiché avant tout ajout. */
export const DISAVOW_WARNING =
  "Le désaveu demande à Google d'ignorer ces liens. À réserver aux liens manifestement artificiels : un désaveu mal utilisé peut faire perdre des liens utiles.";

/** Entrée validée, prête à être enregistrée. */
export interface DisavowEntryInput {
  type: DisavowType;
  /** Domaine normalisé (sans protocole ni « www. ») ou adresse http(s) complète. */
  value: string;
  note: string | null;
}

/** Ce qu'il faut pour écrire le fichier (une ligne de base de données convient). */
export interface DisavowFileEntry {
  type: string;
  value: string;
  note?: string | null;
}

export type DisavowValidation<T> = { ok: true } & T;
export type DisavowFailure = { ok: false; error: string };

// ─────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────

/** Nom de domaine : étiquettes de 1 à 63 caractères (lettres, chiffres, tirets), extension alphabétique ou « xn-- ». */
const DOMAIN_RE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

export function isValidDomain(domain: string): boolean {
  return DOMAIN_RE.test(domain);
}

/** Note : sauts de ligne et caractères de contrôle remplacés par une espace, espaces réduites, coupée à 500 caractères ; vide = null. */
export function sanitizeDisavowNote(note: string): string | null {
  const flat = note.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!flat) return null;
  return flat.length > DISAVOW_NOTE_MAX_LENGTH ? flat.slice(0, DISAVOW_NOTE_MAX_LENGTH).trimEnd() : flat;
}

/** Note reçue d'un formulaire ou d'une API : texte, ou null / absente pour « pas de note ». */
export function validateDisavowNote(raw: unknown): DisavowValidation<{ note: string | null }> | DisavowFailure {
  if (raw === undefined || raw === null) return { ok: true, note: null };
  if (typeof raw !== "string") return { ok: false, error: "La note doit être un texte." };
  return { ok: true, note: sanitizeDisavowNote(raw) };
}

/** Nom d'hôte en ASCII (accents → punycode « xn-- ») et en minuscules ; l'entrée est rendue telle quelle si elle est illisible. */
function toAsciiHost(host: string): string {
  if (!host || /[\s/?#@:]/.test(host)) return host;
  try {
    return new URL(`http://${host}`).hostname || host;
  } catch {
    return host;
  }
}

/** Domaine normalisé, accents convertis en punycode. */
function normalizeAsciiDomain(input: string): string {
  return toAsciiHost(normalizeDomain(input));
}

function hostOfUrl(value: string): string {
  try {
    return normalizeDomain(new URL(value).hostname);
  } catch {
    return "";
  }
}

/**
 * Adresse dont SEUL l'hôte est normalisé (minuscules, punycode) : le schéma passe en minuscules, le chemin, la requête et
 * l'ancre gardent leur casse. Deux adresses qui ne diffèrent que par la casse de l'hôte donnent la même chaîne.
 */
function normalizeUrlHost(value: string): string {
  const m = /^(https?):\/\/([^/?#]*)(.*)$/is.exec(value);
  if (!m) return value;
  try {
    const u = new URL(`${m[1]!.toLowerCase()}://${m[2]}`);
    return `${u.protocol}//${u.host}${m[3]}`;
  } catch {
    return value;
  }
}

/** `siteDomain` : refuse de désavouer son propre site (erreur classique et lourde de conséquences). */
export function validateDisavowEntry(
  input: { type: unknown; value: unknown; note?: unknown },
  opts: { siteDomain?: string } = {},
): DisavowValidation<{ entry: DisavowEntryInput }> | DisavowFailure {
  if (input.type !== "domain" && input.type !== "url") return { ok: false, error: "Le type doit être « domain » (domaine entier) ou « url » (page précise)." };
  if (typeof input.value !== "string" || !input.value.trim()) return { ok: false, error: "Indiquez le domaine ou l'adresse à désavouer." };

  const note = validateDisavowNote(input.note);
  if (!note.ok) return note;

  const own = normalizeAsciiDomain(opts.siteDomain ?? "");
  const ownError = "Vous ne pouvez pas désavouer votre propre site.";

  if (input.type === "domain") {
    const raw = input.value.trim();
    if (/\s/.test(raw)) return { ok: false, error: "Le domaine ne doit pas contenir d'espace ni de saut de ligne." };
    const domain = normalizeAsciiDomain(raw);
    if (!isValidDomain(domain)) return { ok: false, error: "Ce domaine n'est pas valide (exemple attendu : exemple.com)." };
    if (own && (domain === own || domain.endsWith(`.${own}`))) return { ok: false, error: ownError };
    return { ok: true, entry: { type: "domain", value: domain, note: note.note } };
  }

  const url = input.value.trim();
  if (/[\s\u0000-\u001f\u007f]/.test(url)) return { ok: false, error: "L'adresse ne doit pas contenir d'espace ni de saut de ligne." };
  if (url.length > DISAVOW_URL_MAX_LENGTH) return { ok: false, error: `L'adresse est trop longue (${DISAVOW_URL_MAX_LENGTH} caractères au plus).` };
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: "L'adresse doit commencer par http:// ou https://." };
  const host = hostOfUrl(url);
  if (!isValidDomain(host)) return { ok: false, error: "Cette adresse n'est pas valide." };
  if (own && (host === own || host.endsWith(`.${own}`))) return { ok: false, error: ownError };
  return { ok: true, entry: { type: "url", value: normalizeUrlHost(url), note: note.note } };
}

// ─────────────────────────────────────────────────────────────
// Fichier
// ─────────────────────────────────────────────────────────────

const day = (d: Date): string => d.toISOString().slice(0, 10);

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Nom du fichier : `desaveu-<domaine>-<AAAA-MM-JJ>.txt` (domaine réduit aux caractères sûrs). */
export function disavowFilename(siteDomain: string, date: Date): string {
  const safe = normalizeDomain(siteDomain).replace(/[^a-z0-9.-]/g, "-") || "site";
  return `desaveu-${safe}-${day(date)}.txt`;
}

/**
 * Fichier de désaveu : en-tête de commentaires (outil, site, date, nombre d'entrées), puis les domaines, puis les pages,
 * triés, sans doublon. La note d'une entrée est un commentaire `# …` sur la ligne au-dessus. Fin de ligne `\n`.
 * Les entrées invalides (type inconnu, valeur vide) sont ignorées.
 */
export function buildDisavowFile(input: { siteDomain: string; entries: DisavowFileEntry[]; generatedAt: Date }): string {
  const domains = new Map<string, string | null>();
  const urls = new Map<string, string | null>();
  for (const e of input.entries) {
    const note = typeof e.note === "string" ? sanitizeDisavowNote(e.note) : null;
    if (e.type === "domain") {
      const v = normalizeAsciiDomain(e.value);
      if (v && !domains.has(v)) domains.set(v, note);
    } else if (e.type === "url") {
      const v = normalizeUrlHost(e.value.trim());
      if (v && !/[\s\u0000-\u001f\u007f]/.test(v) && !urls.has(v)) urls.set(v, note);
    }
  }

  const lines: string[] = [
    "# Fichier de désaveu généré par ACC Dashboard",
    `# Site : ${normalizeDomain(input.siteDomain) || input.siteDomain.replace(/[\r\n]+/g, " ").trim()}`,
    `# Date : ${day(input.generatedAt)}`,
    `# Nombre d'entrées : ${domains.size + urls.size}`,
  ];
  const push = (value: string, note: string | null, prefix: string) => {
    if (note) lines.push(`# ${note}`);
    lines.push(`${prefix}${value}`);
  };
  if (domains.size + urls.size > 0) lines.push("");
  for (const d of [...domains.keys()].sort(byCodePoint)) push(d, domains.get(d) ?? null, "domain:");
  for (const u of [...urls.keys()].sort(byCodePoint)) push(u, urls.get(u) ?? null, "");
  return `${lines.join("\n")}\n`;
}
