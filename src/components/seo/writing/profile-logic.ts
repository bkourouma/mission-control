/**
 * Fiche du site : logique pure du formulaire (conversion fiche ↔ champs, mots à éviter, compteurs, validation,
 * modifications non enregistrées). Testée dans `profile-logic.test.ts`.
 */
import { DEFAULT_TONE, PROFILE_LIMITS, PUBLICATION_LIMITS, siteWritingProfileSchema, type SiteWritingProfile, type ToneLevel } from "@/lib/seo/writing/types";

export interface ProfileFormValues {
  activity: string;
  audience: string;
  tone: ToneLevel;
  avoidWords: string[];
  instructions: string;
  /** Auteur par défaut des nouveaux documents ; vide = aucun. */
  authorName: string;
  authorBio: string;
}

export type ProfileField = keyof ProfileFormValues;
export type ProfileErrors = Partial<Record<ProfileField, string>>;

export function profileToForm(profile: SiteWritingProfile): ProfileFormValues {
  return {
    activity: profile.activity,
    audience: profile.audience,
    tone: profile.tone,
    avoidWords: [...profile.avoidWords],
    instructions: profile.instructions,
    authorName: profile.authorName ?? "",
    authorBio: profile.authorBio ?? "",
  };
}

/** Fiche à envoyer : textes nettoyés, mots à éviter sans doublon (ordre de saisie conservé). */
export function formToProfile(form: ProfileFormValues): SiteWritingProfile {
  return {
    activity: form.activity.trim(),
    audience: form.audience.trim(),
    tone: form.tone ?? DEFAULT_TONE,
    avoidWords: dedupeWords(form.avoidWords),
    instructions: form.instructions.trim(),
    // Chaîne vide envoyée telle quelle : elle efface l'auteur côté serveur.
    authorName: (form.authorName ?? "").trim(),
    authorBio: (form.authorBio ?? "").trim(),
  };
}

/* -------------------------------------------------------------------------- */
/* Mots à éviter                                                               */
/* -------------------------------------------------------------------------- */

function wordKey(word: string): string {
  return word.normalize("NFC").toLowerCase();
}

/** Retire les mots vides et les doublons (sans tenir compte de la casse) ; garde la première forme saisie. */
export function dedupeWords(words: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of words) {
    const word = raw.replace(/\s+/g, " ").trim();
    if (!word) continue;
    const key = wordKey(word);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return out;
}

/** Découpe une saisie : séparateurs virgule, point-virgule et saut de ligne. */
export function splitAvoidInput(input: string): string[] {
  return input.split(/[,;\n\r]+/).map((w) => w.replace(/\s+/g, " ").trim()).filter(Boolean);
}

export interface AddAvoidResult {
  words: string[];
  /** Message à afficher sous le champ si certains mots ont été refusés ; `null` sinon. */
  notice: string | null;
}

/**
 * Ajoute les mots d'une saisie à la liste. Les doublons sont ignorés sans bruit ; les mots trop longs et
 * ceux qui dépasseraient la limite de la liste sont refusés avec un message.
 */
export function addAvoidWords(current: readonly string[], input: string): AddAvoidResult {
  const words = dedupeWords(current);
  const keys = new Set(words.map(wordKey));
  const tooLong: string[] = [];
  let overflow = false;
  for (const candidate of splitAvoidInput(input)) {
    const key = wordKey(candidate);
    if (keys.has(key)) continue;
    if (candidate.length > PROFILE_LIMITS.avoidWordLength) {
      tooLong.push(candidate);
      continue;
    }
    if (words.length >= PROFILE_LIMITS.avoidWords) {
      overflow = true;
      continue;
    }
    keys.add(key);
    words.push(candidate);
  }
  const messages: string[] = [];
  if (tooLong.length > 0) {
    messages.push(
      tooLong.length === 1
        ? `Un mot à éviter ne peut pas dépasser ${PROFILE_LIMITS.avoidWordLength} caractères.`
        : `${tooLong.length} mots dépassent ${PROFILE_LIMITS.avoidWordLength} caractères et n'ont pas été ajoutés.`,
    );
  }
  if (overflow) messages.push(`Vous pouvez indiquer ${PROFILE_LIMITS.avoidWords} mots à éviter au plus.`);
  return { words, notice: messages.length > 0 ? messages.join(" ") : null };
}

export function removeAvoidWord(current: readonly string[], word: string): string[] {
  return current.filter((w) => w !== word);
}

/** Texte du compteur de mots à éviter : « 3 / 50 ». */
export function avoidCountText(count: number): string {
  return `${count} / ${PROFILE_LIMITS.avoidWords}`;
}

/* -------------------------------------------------------------------------- */
/* Compteurs                                                                   */
/* -------------------------------------------------------------------------- */

export type CountedField = "activity" | "audience" | "instructions" | "authorName" | "authorBio";

export interface CharCounter {
  used: number;
  limit: number;
  /** Négatif quand la limite est dépassée. */
  remaining: number;
  over: boolean;
  /** « 312 / 500 ». */
  text: string;
  /** Phrase lue par les lecteurs d'écran. */
  announce: string;
}

export function charCounter(value: string, limit: number): CharCounter {
  const used = value.trim().length;
  const remaining = limit - used;
  const over = remaining < 0;
  return {
    used,
    limit,
    remaining,
    over,
    text: `${used} / ${limit}`,
    announce: over
      ? `${-remaining} caractère${-remaining > 1 ? "s" : ""} en trop`
      : `${remaining} caractère${remaining > 1 ? "s" : ""} restant${remaining > 1 ? "s" : ""}`,
  };
}

export function fieldCounter(form: ProfileFormValues, field: CountedField): CharCounter {
  const limit = field === "authorName" || field === "authorBio" ? PUBLICATION_LIMITS[field] : PROFILE_LIMITS[field];
  return charCounter(form[field], limit);
}

/* -------------------------------------------------------------------------- */
/* Validation et modifications                                                 */
/* -------------------------------------------------------------------------- */

export type ProfileValidation = { ok: true; profile: SiteWritingProfile } | { ok: false; errors: ProfileErrors };

const FIELDS: readonly ProfileField[] = ["activity", "audience", "tone", "avoidWords", "instructions", "authorName", "authorBio"];

export function validateProfile(form: ProfileFormValues): ProfileValidation {
  const parsed = siteWritingProfileSchema.safeParse(formToProfile(form));
  if (parsed.success) return { ok: true, profile: parsed.data };
  const errors: ProfileErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && (FIELDS as readonly string[]).includes(field) && !errors[field as ProfileField]) {
      errors[field as ProfileField] = issue.message;
    }
  }
  return { ok: false, errors };
}

/** Vrai si le formulaire diffère de la dernière fiche enregistrée (espaces de bord et doublons ignorés). */
export function isProfileDirty(form: ProfileFormValues, saved: SiteWritingProfile): boolean {
  const a = formToProfile(form);
  const b = formToProfile(profileToForm(saved));
  return (
    a.activity !== b.activity ||
    a.audience !== b.audience ||
    a.tone !== b.tone ||
    a.instructions !== b.instructions ||
    a.authorName !== b.authorName ||
    a.authorBio !== b.authorBio ||
    a.avoidWords.length !== b.avoidWords.length ||
    a.avoidWords.some((w, i) => w !== b.avoidWords[i])
  );
}

/** « Fiche enregistrée à 14:32 » (heure locale de l'appareil). */
export function savedMessage(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `Fiche enregistrée à ${hh}:${mm}`;
}
