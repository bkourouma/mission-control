/** Logique pure de l'écran d'envoi vers WordPress (aucun React). */
import type { WordPressErrorCode } from "@/lib/seo/wordpress/types";

export const MAX_NEW_TAGS = 10;

/** Étiquettes saisies à la main : séparées par des virgules ou des retours à la ligne, dédoublonnées sans tenir compte de la casse. */
export function parseNewTagsInput(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(text ?? "").split(/[,;\n\r]+/)) {
    const tag = part.replace(/\s+/g, " ").trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= MAX_NEW_TAGS) break;
  }
  return out;
}

/** Ajoute l'identifiant s'il est absent, le retire sinon (sans modifier le tableau d'origine). */
export function toggleId(ids: number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

export interface SubmitState {
  configured: boolean;
  canSend: boolean;
  /** Raison fournie par le serveur quand l'envoi est impossible. */
  reason?: string | null;
  busy: boolean;
  /** Le texte est-il à jour (aucune modification non enregistrée) ? Défaut : oui. */
  saved?: boolean;
}

export function canSubmit(state: SubmitState): { ok: boolean; reason: string | null } {
  if (state.busy) return { ok: false, reason: "Un envoi est déjà en cours." };
  if (!state.configured) return { ok: false, reason: "Reliez d'abord le site à WordPress dans les réglages." };
  if (!state.canSend) {
    return { ok: false, reason: state.reason?.trim() || "Ce texte ne peut pas être envoyé pour le moment." };
  }
  if (state.saved === false) return { ok: false, reason: "Enregistrez vos modifications avant l'envoi." };
  return { ok: true, reason: null };
}

const STATUS_LABELS: Record<string, string> = {
  draft: "Brouillon",
  pending: "En attente de relecture",
  publish: "Publié",
  future: "Planifié",
  private: "Privé",
  trash: "Corbeille",
};

export function describeStatus(status: string | null): string {
  if (!status) return "Statut inconnu";
  return STATUS_LABELS[status.trim().toLowerCase()] ?? "Statut inconnu";
}

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

/**
 * « envoyé le 24 octobre 2026 à 14 h 05 » ; « envoyé aujourd'hui à 14 h 05 » si `now` est donné et tombe le même jour.
 * `options.timeZone` fixe le fuseau (par défaut : fuseau local).
 */
export function formatSentAt(iso: string | null, now?: Date, options: { timeZone?: string } = {}): string {
  if (!iso) return "jamais envoyé";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "date d'envoi inconnue";
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: options.timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = (d: Date) => {
    const p: Record<string, string> = {};
    for (const x of fmt.formatToParts(d)) p[x.type] = x.value;
    return p;
  };
  const p = parts(date);
  const time = `${Number(p.hour)} h ${p.minute}`;
  if (now) {
    const n = parts(now);
    if (n.year === p.year && n.month === p.month && n.day === p.day) return `envoyé aujourd'hui à ${time}`;
  }
  const day = Number(p.day);
  return `envoyé le ${day === 1 ? "1er" : day} ${MONTHS[Number(p.month) - 1]} ${p.year} à ${time}`;
}

const HINTS: Record<WordPressErrorCode, string> = {
  INVALID_URL: "Vérifiez l'adresse du site dans les réglages WordPress.",
  INSECURE_URL: "Utilisez l'adresse en https : les identifiants ne sont jamais envoyés en clair.",
  BLOCKED_ADDRESS: "Cette adresse n'est pas publique : indiquez l'adresse publique du site.",
  BAD_PORT: "Le port de l'adresse n'est pas accepté : utilisez l'adresse habituelle du site.",
  DNS: "Le nom de domaine du site est introuvable : vérifiez l'adresse.",
  CONNECT: "Le site ne répond pas : réessayez dans quelques minutes.",
  TIMEOUT: "Le site met trop de temps à répondre : réessayez dans quelques minutes.",
  TLS: "Le certificat de sécurité du site pose problème : vérifiez-le auprès de votre hébergeur.",
  TOO_LARGE: "La réponse du site est trop volumineuse : contactez le support.",
  REDIRECT: "L'adresse redirige vers un autre site : indiquez l'adresse finale dans les réglages.",
  UNAUTHORIZED:
    "WordPress refuse les identifiants : recréez un mot de passe d'application et enregistrez-le dans les réglages.",
  FORBIDDEN: "Ce compte WordPress n'a pas le droit de créer des articles : utilisez un compte auteur ou éditeur.",
  APP_PASSWORDS_DISABLED:
    "Les mots de passe d'application sont désactivés sur ce site : activez-les ou contactez votre hébergeur.",
  REST_DISABLED: "L'API REST de WordPress est bloquée : vérifiez vos extensions de sécurité.",
  NOT_WORDPRESS: "Cette adresse ne semble pas être un site WordPress : vérifiez-la.",
  NOT_FOUND: "Une catégorie ou une étiquette n'existe plus : actualisez la liste et réessayez.",
  POST_GONE: "L'article n'existe plus dans WordPress : utilisez « Envoyer comme nouvel article ».",
  ALREADY_LIVE: "L'article est déjà en ligne dans WordPress : modifiez-le directement depuis WordPress.",
  RATE_LIMITED: "WordPress limite les requêtes : patientez une minute avant de réessayer.",
  SERVER_ERROR: "Le site WordPress a rencontré une erreur : réessayez plus tard.",
  BAD_RESPONSE: "La réponse de WordPress est illisible : réessayez, ou vérifiez les extensions du site.",
  INVALID_DATA: "WordPress a refusé le contenu : vérifiez le titre, le texte et l'extrait.",
};

export function publishErrorHint(code: string | undefined): string | null {
  if (!code) return null;
  return Object.prototype.hasOwnProperty.call(HINTS, code) ? HINTS[code as WordPressErrorCode] : null;
}
