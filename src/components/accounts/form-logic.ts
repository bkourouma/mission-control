/** Logique pure des formulaires et des messages de l'écran Comptes. */

export type FieldErrors = Record<string, string>;

/** Message en français par champ : les messages de validation d'origine sont parfois en anglais ou trop techniques. */
const FIELD_MESSAGES: Record<string, string> = {
  label: "Donnez un nom au compte.",
  email: "Indiquez une adresse email valide (ex. moi@entreprise.com).",
  username: "Identifiant trop long (200 caractères au maximum).",
  password: "Indiquez le mot de passe.",
  "imap.host": "Indiquez le serveur de réception (ex. imap.exemple.com).",
  "imap.port": "Le port doit être un nombre entre 1 et 65535 (993 en général).",
  "smtp.host": "Indiquez le serveur d'envoi (ex. smtp.exemple.com).",
  "smtp.port": "Le port doit être un nombre entre 1 et 65535 (465 ou 587 en général).",
};

/** Range les erreurs de validation par champ (`imap.host`…), une seule par champ, dans l'ordre reçu. */
export function fieldErrorsFrom(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of issues) {
    const key = issue.path.map(String).join(".");
    out[key] ??= FIELD_MESSAGES[key] ?? issue.message;
  }
  return out;
}

export function isValidPort(value: string): boolean {
  const p = Number(value);
  return Number.isInteger(p) && p >= 1 && p <= 65535;
}

/**
 * Erreur d'un compte, telle qu'on la montre : les pannes de chiffrement deviennent une consigne claire,
 * le texte d'origine reste disponible dans `detail` (pour la personne technique).
 */
export function describeAccountError(raw: string | null | undefined): { message: string; detail?: string } {
  if (!raw) return { message: "La dernière synchronisation a échoué." };
  if (/ENCRYPTION_KEY|déchiffrement|secret chiffré/i.test(raw)) {
    return {
      message:
        "Le mot de passe enregistré pour ce compte ne peut plus être lu. Reconnectez le compte. Si plusieurs comptes sont touchés, prévenez d'abord la personne qui gère l'installation.",
      detail: raw,
    };
  }
  return { message: raw };
}
