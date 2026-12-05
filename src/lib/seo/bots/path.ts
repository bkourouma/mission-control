/** Longueur maximale d'un chemin stocké. */
export const BOT_PATH_MAX = 300;

/**
 * Chemin d'une requête, prêt à être stocké : sans paramètres ni ancre, commence par « / », 300 caractères au plus.
 * Accepte aussi une adresse complète (http/https). `null` si la valeur ne ressemble pas à un chemin (ex. « * », vide).
 */
export function normalizeBotPath(raw: string): string | null {
  let value = raw.trim();
  if (!value) return null;
  // Caractères de contrôle : une ligne de journal corrompue n'est pas un chemin.
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const absolute = /^https?:\/\/[^/?#]*/i.exec(value);
  if (absolute) value = value.slice(absolute[0].length) || "/";
  const cut = value.search(/[?#]/);
  if (cut >= 0) value = value.slice(0, cut);
  if (!value.startsWith("/")) return null;
  return value.slice(0, BOT_PATH_MAX);
}

/** Clé de comparaison entre un chemin de journal et une adresse Search Console : sans barre finale, en minuscules. */
export function comparablePath(path: string): string {
  const trimmed = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return (trimmed || "/").toLowerCase();
}

/** Chemin d'une adresse complète (Search Console) ; `null` si l'adresse est illisible. */
export function pathOfUrl(url: string): string | null {
  try {
    return normalizeBotPath(new URL(url).pathname);
  } catch {
    return normalizeBotPath(url);
  }
}
