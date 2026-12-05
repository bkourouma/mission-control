/**
 * Logique pure du formulaire « Alertes par e-mail » : état de saisie, validation côté client (mêmes règles que le serveur) et
 * calcul des seuls champs modifiés à enregistrer.
 */
import { ALERT_EMAIL_INVALID_MESSAGE, mergeEmailSettings, normalizeAlertEmail, type AlertEmailSettings, type AlertEmailUpdate } from "@/lib/seo/alerts/email-logic";

export interface EmailForm {
  enabled: boolean;
  to: string;
}

export const EMAIL_ADDRESS_FORMAT_MESSAGE = "Cette adresse e-mail n'est pas valide. Exemple : nom@exemple.com.";

export function emailToForm(saved: AlertEmailSettings): EmailForm {
  return { enabled: saved.enabled, to: saved.to ?? "" };
}

export interface EmailDiff {
  /** Seuls les champs modifiés ; vide s'il y a une erreur ou rien à enregistrer. */
  update: AlertEmailUpdate | null;
  /** Message près du champ « Adresse du destinataire » (absent quand tout est valide). */
  error: string | null;
  changed: boolean;
  canSave: boolean;
}

export function diffEmail(saved: AlertEmailSettings, form: EmailForm): EmailDiff {
  const typed = form.to.trim();
  const normalized = typed === "" ? null : normalizeAlertEmail(typed);
  let error: string | null = null;
  if (typed !== "" && !normalized) error = EMAIL_ADDRESS_FORMAT_MESSAGE;
  else if (form.enabled && !normalized) error = ALERT_EMAIL_INVALID_MESSAGE;

  // Une saisie invalide compte comme une modification (le bouton reste grisé, l'erreur s'affiche).
  const invalidTyped = typed !== "" && !normalized;
  const changed = form.enabled !== saved.enabled || normalized !== saved.to || invalidTyped;
  if (error || !changed) return { update: null, error, changed, canSave: false };

  const update: AlertEmailUpdate = {};
  if (form.enabled !== saved.enabled) update.enabled = form.enabled;
  if (normalized !== saved.to) update.to = normalized;
  // Même résultat que le serveur : garde-fou contre toute divergence des règles.
  const merged = mergeEmailSettings(saved, update);
  if ("error" in merged) return { update: null, error: merged.error, changed, canSave: false };
  return { update, error: null, changed, canSave: true };
}
