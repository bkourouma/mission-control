/** Échappement HTML : tout texte venu des données passe par ici avant d'être inséré dans le document. */

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

// Caractères de contrôle invalides en HTML comme en XML (le saut de ligne et la tabulation sont conservés).
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Échappe & < > " ' et retire les caractères de contrôle. Valable dans un texte comme dans un attribut entre guillemets. */
export function escapeHtml(value: string): string {
  return value.replace(CONTROL_CHARS, "").replace(/[&<>"']/g, (c) => ENTITIES[c]);
}
