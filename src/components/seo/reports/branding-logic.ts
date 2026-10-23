/**
 * Logique pure du réglage « Structure (logo et couleurs) » : contrôle du fichier choisi, lecture de la data URL,
 * couleurs, construction de la mise à jour envoyée et détection du changement. Aucun accès au navigateur ici.
 */
import type { BrandingState } from "./api-types";
import { brandingUpdateSchema, checkLogoContent, LOGO_MIMES, MAX_LOGO_BYTES, type BrandingUpdate, type LogoMime } from "@/lib/seo/reports/types";

export const LOGO_ACCEPT = LOGO_MIMES.join(",");
export const NAME_MAX_LENGTH = 80;
export const COLOR_ERROR = "Couleur invalide (format #RRGGBB attendu).";

/** Évolution du logo demandée par l'utilisateur depuis le dernier état enregistré. */
export type LogoChange = { kind: "none" } | { kind: "remove" } | { kind: "new"; mime: LogoMime; data: string };

export interface BrandingFormValue {
  name: string;
  primaryColor: string;
  accentColor: string;
  logo: LogoChange;
}

const EXTENSION_MIMES: Record<string, LogoMime> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml" };

/** Type du fichier : celui annoncé par le navigateur, ou à défaut déduit de l'extension (certains systèmes n'en donnent pas). */
export function fileMime(file: { name: string; type: string }): string {
  if (file.type) return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_MIMES[ext] ?? "";
}

/** Contrôle AVANT toute lecture du fichier : la taille d'abord, puis le type. Renvoie le motif du refus ou null. */
export function validateLogoFile(file: { name: string; size: number; type: string }): string | null {
  if (file.size > MAX_LOGO_BYTES) return "L'image dépasse 300 Ko.";
  const mime = fileMime(file);
  if (!(LOGO_MIMES as readonly string[]).includes(mime)) return "Format d'image non pris en charge (PNG, JPEG ou SVG).";
  return null;
}

/** Extrait le type et la partie base64 d'une data URL ; null si ce n'en est pas une (ou si elle n'est pas en base64). */
export function parseDataUrl(dataUrl: string): { mime: string; data: string } | null {
  const m = /^data:([^;,]*)(;[^,]*)?;base64,([\s\S]*)$/.exec(dataUrl);
  if (!m) return null;
  return { mime: m[1], data: m[3] };
}

/** Du résultat de lecture à un logo prêt à l'envoi (le type du fichier prime sur celui, parfois générique, de la data URL). */
export function logoFromDataUrl(dataUrl: string, mime: string): { change: LogoChange; error: string | null } {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) return { change: { kind: "none" }, error: "Le contenu de l'image est illisible." };
  const error = checkLogoContent(mime, parsed.data);
  if (error) return { change: { kind: "none" }, error };
  return { change: { kind: "new", mime: mime as LogoMime, data: parsed.data }, error: null };
}

/** Adresse affichable d'un nouveau logo (aperçu avant enregistrement). */
export function logoDataUrl(change: Extract<LogoChange, { kind: "new" }>): string {
  return `data:${change.mime};base64,${change.data}`;
}

/** Saisie de couleur nettoyée : espaces retirés, # ajouté s'il manque. La casse est conservée (le schéma la normalise). */
export function normalizeColorInput(value: string): string {
  const v = value.trim();
  return v === "" || v.startsWith("#") ? v : `#${v}`;
}

/** Message d'erreur d'une couleur saisie, ou null si elle est valide (règle du schéma du contrat). */
export function colorError(value: string): string | null {
  const r = brandingUpdateSchema.safeParse({ name: "", primaryColor: value, accentColor: "#000000" });
  if (r.success) return null;
  return r.error.issues.find((i) => i.path[0] === "primaryColor")?.message ?? COLOR_ERROR;
}

/** Couleur utilisable pour l'aperçu et le sélecteur natif : la saisie si valide, sinon le repli. */
export function previewColor(value: string, fallback: string): string {
  return colorError(value) === null ? value.toLowerCase() : fallback;
}

/** Réglage à envoyer : `logo` absent si inchangé, objet si nouveau, null si retiré. */
export function buildUpdate(form: BrandingFormValue): BrandingUpdate {
  const update: BrandingUpdate = { name: form.name.trim(), primaryColor: form.primaryColor.trim(), accentColor: form.accentColor.trim() };
  if (form.logo.kind === "new") update.logo = { mime: form.logo.mime, data: form.logo.data };
  else if (form.logo.kind === "remove") update.logo = null;
  return update;
}

/** Premier message d'erreur du formulaire (schéma du contrat), ou null s'il est valide. */
export function validateForm(form: BrandingFormValue): string | null {
  const r = brandingUpdateSchema.safeParse(buildUpdate(form));
  return r.success ? null : (r.error.issues[0]?.message ?? "Réglage invalide.");
}

/** Formulaire initial, d'après l'état enregistré. */
export function formFromState(state: BrandingState): BrandingFormValue {
  const b = state.branding;
  return { name: b.name, primaryColor: b.primaryColor, accentColor: b.accentColor, logo: { kind: "none" } };
}

/** Vrai si le formulaire diffère de l'état enregistré (couleurs comparées sans tenir compte de la casse). */
export function hasChanged(form: BrandingFormValue, state: BrandingState): boolean {
  const b = state.branding;
  if (form.logo.kind === "new") return true;
  if (form.logo.kind === "remove" && b.hasLogo) return true;
  return (
    form.name.trim() !== b.name ||
    form.primaryColor.trim().toLowerCase() !== b.primaryColor.toLowerCase() ||
    form.accentColor.trim().toLowerCase() !== b.accentColor.toLowerCase()
  );
}

/** Adresse du logo à montrer : le nouveau fichier, rien s'il est retiré, sinon le logo enregistré. */
export function shownLogoSrc(form: BrandingFormValue, state: BrandingState): string | null {
  if (form.logo.kind === "new") return logoDataUrl(form.logo);
  if (form.logo.kind === "remove") return null;
  return state.logoSrc;
}
