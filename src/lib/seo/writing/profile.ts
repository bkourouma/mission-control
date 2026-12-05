/**
 * Fiche de rédaction d'un site (activité, public, ton, mots à éviter, consignes, auteur par défaut) : une seule fiche par site.
 * La colonne `avoidWords` stocke une liste JSON ; tout ce qui est illisible en base est ignoré à la relecture.
 */
import { notFound } from "@/lib/http";
import { DEFAULT_TONE, isToneLevel, parseStoredAvoidWords, siteWritingProfileSchema, type SiteWritingProfile } from "./types";

/** Ligne du modèle `SeoWritingProfile` telle que lue en base. */
export interface StoredProfileRow {
  activity: string;
  audience: string;
  tone: number;
  avoidWords: string;
  instructions: string;
  /** Auteur par défaut (null = non renseigné). Facultatifs pour les lignes simulées des tests. */
  authorName?: string | null;
  authorBio?: string | null;
  updatedAt: Date;
}

/** Fiche enregistrée avec sa date de dernière modification. */
export interface SiteProfileRecord {
  profile: SiteWritingProfile;
  updatedAt: Date;
}

/** Retire les doublons d'une liste de mots, sans tenir compte de la casse ; la première graphie est conservée. */
export function dedupeAvoidWords(words: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of words) {
    const word = raw.trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key)) continue;
    seen.add(key);
    out.push(word);
  }
  return out;
}

/** Ligne de base → fiche : ton invalide ramené au ton par défaut, mots à éviter relus avec tolérance. */
export function profileFromRow(row: StoredProfileRow): SiteWritingProfile {
  const authorName = row.authorName?.trim();
  const authorBio = row.authorBio?.trim();
  return {
    activity: row.activity,
    audience: row.audience,
    tone: isToneLevel(row.tone) ? row.tone : DEFAULT_TONE,
    avoidWords: dedupeAvoidWords(parseStoredAvoidWords(row.avoidWords)),
    instructions: row.instructions,
    // Côté fiche, un auteur non renseigné (null en base) est absent : jamais de chaîne vide inventée.
    ...(authorName ? { authorName } : {}),
    ...(authorBio ? { authorBio } : {}),
  };
}

async function db() {
  return (await import("@/lib/db")).prisma;
}

/** Fiche du site avec sa date de modification ; null tant qu'aucune fiche n'a été enregistrée. */
export async function getSiteProfileRecord(siteId: string): Promise<SiteProfileRecord | null> {
  const row = await (await db()).seoWritingProfile.findUnique({ where: { siteId } });
  if (!row) return null;
  return { profile: profileFromRow(row), updatedAt: row.updatedAt };
}

/** Fiche du site ; null tant qu'aucune fiche n'a été enregistrée. */
export async function getSiteProfile(siteId: string): Promise<SiteWritingProfile | null> {
  return (await getSiteProfileRecord(siteId))?.profile ?? null;
}

/**
 * Valide (ZodError en cas d'erreur), vérifie que le site existe (404 sinon), enregistre la fiche entière
 * et renvoie la fiche enregistrée avec sa date de modification.
 * Auteur par défaut : `authorName` / `authorBio` absents de la demande = valeur déjà enregistrée conservée ;
 * chaîne vide = effacée (null en base).
 */
export async function saveSiteProfileRecord(siteId: string, input: unknown): Promise<SiteProfileRecord> {
  const parsed = siteWritingProfileSchema.parse(input);
  const prisma = await db();
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
  const data = {
    activity: parsed.activity,
    audience: parsed.audience,
    tone: parsed.tone,
    avoidWords: JSON.stringify(dedupeAvoidWords(parsed.avoidWords)),
    instructions: parsed.instructions,
    ...(parsed.authorName !== undefined ? { authorName: parsed.authorName || null } : {}),
    ...(parsed.authorBio !== undefined ? { authorBio: parsed.authorBio || null } : {}),
  };
  const row = await prisma.seoWritingProfile.upsert({
    where: { siteId },
    create: { siteId, ...data },
    update: data,
  });
  return { profile: profileFromRow(row), updatedAt: row.updatedAt };
}

/** Comme `saveSiteProfileRecord`, en ne renvoyant que la fiche. */
export async function saveSiteProfile(siteId: string, input: unknown): Promise<SiteWritingProfile> {
  return (await saveSiteProfileRecord(siteId, input)).profile;
}
