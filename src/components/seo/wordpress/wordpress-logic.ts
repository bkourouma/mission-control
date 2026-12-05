/** Logique pure des écrans WordPress (aucun React). */
import type { WordPressConnectionInput, WordPressPublishRequest, WordPressPublishStateDto } from "@/lib/seo/wordpress/types";
import { WP_LIMITS } from "@/lib/seo/wordpress/types";
import { formatSentAt, parseNewTagsInput } from "./publish-logic";

export interface ConnectionFormValues {
  siteUrl: string;
  username: string;
  appPassword: string;
  /** Identifiant de catégorie ("" = aucune). */
  categoryId: string;
}

export interface ConnectionSaved {
  configured: boolean;
  siteUrl: string | null;
}

const normUrl = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();

export function isHttpUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

/** Les identifiants sont-ils obligatoires ? (première configuration ou changement d'adresse) */
export function credentialsRequired(saved: ConnectionSaved, siteUrl: string): boolean {
  return !saved.configured || normUrl(saved.siteUrl ?? "") !== normUrl(siteUrl);
}

export interface ConnectionValidation {
  ok: boolean;
  errors: { siteUrl?: string; username?: string; appPassword?: string };
  input: WordPressConnectionInput | null;
}

export function validateConnectionForm(saved: ConnectionSaved, values: ConnectionFormValues): ConnectionValidation {
  const errors: ConnectionValidation["errors"] = {};
  const siteUrl = values.siteUrl.trim();
  const username = values.username.trim();
  const appPassword = values.appPassword.trim();
  if (!siteUrl) errors.siteUrl = "Indiquez l'adresse du site WordPress.";
  else if (!isHttpUrl(siteUrl)) errors.siteUrl = "L'adresse doit commencer par https://";
  else if (siteUrl.length > WP_LIMITS.siteUrlMax) errors.siteUrl = "L'adresse est trop longue.";
  const required = credentialsRequired(saved, siteUrl);
  if (username.length > WP_LIMITS.usernameMax) errors.username = "Le nom d'utilisateur est trop long.";
  else if ((required || appPassword) && !username) errors.username = "Indiquez l'utilisateur WordPress.";
  if (appPassword.length > WP_LIMITS.appPasswordMax) errors.appPassword = "Le mot de passe d'application est trop long.";
  else if ((required || username) && !appPassword) {
    errors.appPassword = required
      ? "Indiquez le mot de passe d'application."
      : "Indiquez aussi le mot de passe d'application, ou videz l'utilisateur.";
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors, input: null };
  const input: WordPressConnectionInput = {
    siteUrl,
    defaultCategoryId: values.categoryId ? Number(values.categoryId) : null,
  };
  if (username && appPassword) {
    input.username = username;
    input.appPassword = appPassword;
  }
  return { ok: true, errors, input };
}

export type TestPlan =
  | { kind: "typed"; input: { siteUrl: string; username: string; appPassword: string } }
  | { kind: "saved" }
  | { kind: "none"; reason: string };

/** Teste les valeurs saisies si les trois champs sont remplis, sinon la connexion enregistrée. */
export function planTest(saved: ConnectionSaved, values: ConnectionFormValues): TestPlan {
  const siteUrl = values.siteUrl.trim();
  const username = values.username.trim();
  const appPassword = values.appPassword.trim();
  if (siteUrl && username && appPassword) return { kind: "typed", input: { siteUrl, username, appPassword } };
  if (saved.configured) return { kind: "saved" };
  return { kind: "none", reason: "Renseignez l'adresse, l'utilisateur et le mot de passe d'application pour tester la connexion." };
}

/** « testée le 24 octobre 2026 à 14 h 05 » */
export function formatTestAt(iso: string | null, now?: Date): string {
  if (!iso) return "jamais testée";
  return formatSentAt(iso, now).replace(/^envoyé/, "testée").replace("date d'envoi inconnue", "date de test inconnue");
}

export interface DialogFormState {
  excerpt: string;
  categoryIds: number[];
  tagIds: number[];
  newTagsText: string;
  /** Ajoute les données structurées (JSON-LD) à l'article : absent ou faux = décochée (défaut). */
  includeStructuredData?: boolean;
}

/** État initial du dialogue d'envoi : extrait suggéré, catégorie par défaut cochée pour un premier envoi. */
export function initialDialogState(state: WordPressPublishStateDto): DialogFormState {
  return {
    excerpt: (state.suggestedExcerpt ?? "").slice(0, WP_LIMITS.excerptMax),
    categoryIds: !state.previous && state.defaultCategoryId != null ? [state.defaultCategoryId] : [],
    tagIds: [],
    newTagsText: "",
    includeStructuredData: false,
  };
}

export function publishButtonLabel(state: Pick<WordPressPublishStateDto, "previous">): string {
  return state.previous ? "Mettre à jour dans WordPress" : "Envoyer vers WordPress";
}

/** Corps de la requête d'envoi. Les données structurées ne partent que si la case est cochée ET que le texte en a de valides. */
export function buildPublishRequest(form: DialogFormState, state: Pick<WordPressPublishStateDto, "hasStructuredData"> & Partial<Pick<WordPressPublishStateDto, "structuredDataBlockedByAutopublish">>, createNew: boolean): WordPressPublishRequest {
  return {
    categoryIds: form.categoryIds,
    tagIds: form.tagIds,
    newTags: parseNewTagsInput(form.newTagsText),
    excerpt: form.excerpt.trim(),
    ...(state.hasStructuredData && !state.structuredDataBlockedByAutopublish && form.includeStructuredData ? { includeStructuredData: true } : {}),
    ...(createNew ? { createNew: true } : {}),
  };
}
