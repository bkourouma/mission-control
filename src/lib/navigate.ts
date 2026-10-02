/**
 * Navigation complète (rechargement de la page), pas une navigation Next.js : nécessaire quand le cookie de session
 * vient d'être posé ou supprimé, pour que le serveur et les caches du navigateur repartent d'un état propre.
 */
export function hardNavigate(url: string): void {
  window.location.href = url;
}
