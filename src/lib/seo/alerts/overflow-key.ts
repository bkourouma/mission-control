/**
 * Clé de débordement des alertes SEO envoyées par WhatsApp : module PUR (aucun accès à la base), partagé entre la collecte
 * et ses tests. Format : `seo:more:<n>:<id>.<id>…` (identifiants de SeoAlert, 100 au plus, caractères [a-z0-9] seulement).
 * La clé porte la liste exacte des alertes résumées par la ligne « et N autres » : quand elle est journalisée comme envoyée,
 * seules ces alertes sont marquées notifiées.
 */

export const MORE_PREFIX = "seo:more:";

/** Identifiants listés dans la clé d'un débordement (les suivants attendent un cycle ultérieur). */
export const MAX_OVERFLOW_IDS = 100;

export function overflowKey(ids: readonly string[]): string {
  const listed = ids.slice(0, MAX_OVERFLOW_IDS);
  return `${MORE_PREFIX}${listed.length}:${listed.join(".")}`;
}

/** Identifiants listés dans une clé de débordement ; vide si la clé n'a pas la forme attendue. */
export function overflowIds(key: string): string[] {
  if (!key.startsWith(MORE_PREFIX)) return [];
  const [count, list] = key.slice(MORE_PREFIX.length).split(":");
  if (!list || !/^[0-9]+$/.test(count ?? "")) return [];
  const ids = list.split(".").filter((id) => /^[a-z0-9]+$/i.test(id));
  return ids.length === Number(count) ? ids : [];
}
