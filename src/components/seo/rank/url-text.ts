/** Chemin lisible d'une page pour l'affichage : « https://exemple.com/a/b?x=1 » → « /a/b?x=1 » ; texte inchangé si ce n'est pas une URL absolue. PUR. */
export function pageLabel(url: string | null | undefined): string {
  if (!url) return "";
  try {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`;
    return path === "" ? "/" : path;
  } catch {
    return url;
  }
}
