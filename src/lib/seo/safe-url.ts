/**
 * Liens externes issus de sources non maîtrisées (résultats DataForSEO, rapports de l'Agent SEO) : seules les adresses
 * http(s) sont des liens. `javascript:`, `data:`, `file:` et les adresses relatives ou illisibles sont refusés.
 * PUR : utilisable côté navigateur comme côté serveur.
 */

/** Renvoie l'adresse normalisée si c'est une URL http(s) valide, sinon null. */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > 2048) return null;
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
