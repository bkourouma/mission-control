/** Petites règles d'affichage des écrans de suivi (runs et sessions). PUR : testable sans navigateur. */

/** Les erreurs réseau du navigateur arrivent en anglais : on les dit en français, les messages du serveur passent tels quels. */
export function readErrorText(message: string): string {
  return /failed to fetch|networkerror|load failed|fetch failed/i.test(message) ? "Connexion au serveur impossible" : message.replace(/[.\s]+$/, "");
}
