/**
 * Données structurées (JSON-LD) stockées sur un document : relecture défensive et sérialisation sûre pour une balise
 * `<script type="application/ld+json">`. Fonctions pures. Partagé par l'export HTML et l'envoi WordPress.
 */

/** Taille maximale acceptée pour un bloc JSON-LD (au-delà, il est ignoré). */
export const JSON_LD_MAX_CHARS = 100_000;

/**
 * JSON-LD valide (un objet, ou un tableau d'objets) re-sérialisé, ou `null` si le texte n'est pas un JSON-LD exploitable.
 * Tout « < » est écrit « \u003c » : le contenu reste du JSON identique pour les lecteurs, mais ne peut jamais fermer la balise
 * (« </script> ») ni ouvrir un commentaire (« <!-- »).
 */
export function normalizeJsonLd(raw: string | null | undefined): string | null {
  if (typeof raw !== "string" || !raw.trim() || raw.length > JSON_LD_MAX_CHARS) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const isObject = (v: unknown): boolean => v !== null && typeof v === "object" && !Array.isArray(v);
  const valid = Array.isArray(value) ? value.length > 0 && value.every(isObject) : isObject(value);
  if (!valid) return null;
  const text = JSON.stringify(value);
  if (!text || text.length > JSON_LD_MAX_CHARS) return null;
  return text.replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/** Balise `<script type="application/ld+json">` prête à insérer, ou `null` si le JSON-LD n'est pas valide. */
export function jsonLdScriptTag(raw: string | null | undefined): string | null {
  const text = normalizeJsonLd(raw);
  return text ? `<script type="application/ld+json">${text}</script>` : null;
}

/**
 * Retire le bloc JSON-LD ajouté en fin de contenu par `appendStructuredData`, s'il vaut EXACTEMENT
 * `"\n" + jsonLdScriptTag(structuredData)` (la forme écrite à l'envoi). Dans tous les autres cas (bloc différent, absent, au
 * milieu du texte, données nulles ou invalides) le contenu est renvoyé tel quel. Fonction pure.
 */
export function stripTrailingJsonLd(content: string, structuredData: string | null | undefined): string {
  const tag = jsonLdScriptTag(structuredData);
  if (!tag) return content;
  const suffix = `\n${tag}`;
  return content.endsWith(suffix) ? content.slice(0, content.length - suffix.length) : content;
}
