/** Logique pure de l'éditeur Markdown du document (fenêtre ouverte depuis l'écran Rédaction). */

export const LIBELLES_MARKDOWN = {
  ouvrir: "Markdown",
  titre: "Éditeur Markdown",
  description: "Modifiez le texte en Markdown ; l'aperçu montre ce que l'éditeur gardera (titres, listes, gras, italique, liens). Enregistrer crée une nouvelle version : rien n'est écrasé.",
  champ: "Texte en Markdown",
  apercu: "Aperçu",
  apercuVide: "Rien à afficher pour le moment.",
  chargement: "Chargement du texte…",
  enregistrer: "Enregistrer comme nouvelle version",
  importer: "Importer un fichier (.md, .txt, .docx)",
  fermer: "Fermer",
  enregistrerD: "Enregistrement…",
  importerD: "Import en cours…",
  inchange: "Aucune modification à enregistrer.",
  enregistreOk: "Nouvelle version enregistrée.",
  importeOk: "Fichier importé comme nouvelle version.",
  ouvrirBloque: "Enregistrez d'abord vos modifications de l'éditeur : le Markdown reprend la dernière version enregistrée.",
  erreurChargement: "Le texte n'a pas pu être chargé.",
  erreurApercu: "L'aperçu n'est pas disponible pour le moment.",
  erreurEnregistrement: "L'enregistrement a échoué. Réessayez dans un instant.",
  formatImport: "Seuls les fichiers .md, .txt et .docx peuvent être importés.",
} as const;

export const ACCEPT_IMPORT = ".md,.txt,.docx";

export function importPossible(nom: string): boolean {
  return /\.(md|txt|docx)$/i.test(nom.trim());
}

/** Le bouton d'enregistrement n'est actif que si le texte a changé et n'est pas vide. */
export function peutEnregistrerMarkdown(courant: string, initial: string | null): boolean {
  if (initial === null) return false;
  if (courant.trim() === "") return false;
  return courant !== initial;
}
