import { ZodError, type ZodType } from "zod";
import { HttpError } from "@/lib/http";
import { PolitiqueInvalide } from "@/lib/seo/autopilote/politique";

/** Erreurs des routes de réglage : tout est traduit en français, sans détail technique. */

export const AUCUN_REGLAGE = "Aucun réglage à enregistrer.";

const ENGLISH_DEFAULT = /^(Invalid|Too (small|big)|Unrecognized|Expected|Required|Input )/i;

interface Issue {
  code: string;
  message: string;
  path: PropertyKey[];
  keys?: string[];
}

/** Message français d'un problème de validation (les clés inconnues, absentes des messages du schéma, sont traduites ici). */
export function messageForIssue(issue: Issue): string {
  if (issue.code === "unrecognized_keys") return `Réglage inconnu : ${(issue.keys ?? []).join(", ")}.`;
  if (issue.path.length === 0 && issue.code === "invalid_type") return "Le corps de la requête doit être un objet JSON.";
  if (ENGLISH_DEFAULT.test(issue.message)) return "Valeur invalide.";
  return issue.message;
}

/** Valide un corps ; la première erreur devient un 400 en français. */
export function parsePatch<T>(schema: ZodType<T>, raw: unknown): T {
  const res = schema.safeParse(raw);
  if (res.success) return res.data;
  throw new HttpError(400, messageForIssue(res.error.issues[0] as Issue));
}

/** Convertit PolitiqueInvalide (et une éventuelle erreur de validation) en HttpError ; le reste est relancé (500 générique). */
export async function traduireErreurs<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof PolitiqueInvalide) throw new HttpError(err.message === "Site introuvable." ? 404 : 400, err.message);
    if (err instanceof ZodError) throw new HttpError(400, err.issues[0] ? messageForIssue(err.issues[0] as Issue) : "Données invalides.");
    throw err;
  }
}

/** Un site archivé n'est plus géré : ses réglages d'autopilote restent lisibles mais ne se modifient plus. */
export const SITE_ARCHIVE = "Ce site est archivé : ses réglages d'autopilote ne peuvent plus être modifiés. Désarchivez-le d'abord.";
