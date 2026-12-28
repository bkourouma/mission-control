/** Logique pure du dialogue d'envoi : plafond par envoi, insertion de variable. */

/**
 * Copie de `MAX_BATCH` (src/lib/crm/outreach.ts) : ce module-là embarque la base et l'envoi d'e-mails,
 * il ne peut pas être importé côté navigateur.
 */
export const MAX_PER_SEND = 200;
/** Limites de `sendSchema` (src/lib/crm/schemas.ts) : le serveur refuse au-delà. */
export const SUBJECT_MAX = 200;
export const BODY_MAX = 10_000;

/** Ce que le bouton et le récapitulatif annoncent pour `reachable` destinataires. */
export function sendCounts(reachable: number): { button: string; summary: string; capped: boolean } {
  if (reachable > MAX_PER_SEND) {
    return { button: `${MAX_PER_SEND} au maximum par envoi`, summary: `destinataires · ${MAX_PER_SEND} au maximum par envoi`, capped: true };
  }
  return { button: String(reachable), summary: reachable > 1 ? "destinataires au plus" : "destinataire au plus", capped: false };
}

/**
 * Insère `token` à la place de la sélection, ou en fin de texte si le champ n'a jamais eu le focus.
 * Renvoie `null` si le résultat dépasserait `maxLength`.
 */
export function insertToken(input: {
  value: string;
  token: string;
  focused: boolean;
  selectionStart: number | null;
  selectionEnd: number | null;
  maxLength: number;
}): { value: string; caret: number } | null {
  const { value, token, focused, maxLength } = input;
  const start = focused ? (input.selectionStart ?? value.length) : value.length;
  const end = focused ? (input.selectionEnd ?? start) : value.length;
  const next = value.slice(0, start) + token + value.slice(end);
  if (next.length > maxLength) return null;
  return { value: next, caret: start + token.length };
}
