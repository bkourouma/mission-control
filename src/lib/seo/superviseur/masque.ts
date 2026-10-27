import { redactSecrets } from "@/lib/claude-run-events";

/**
 * Masquage commun des textes stockés par le superviseur (journaux, erreurs, motifs) : secrets courants de `redactSecrets`,
 * identifiants incrustés dans une adresse (`https://utilisateur:motdepasse@hôte`) et mot de passe en français.
 * À appliquer AVANT de borner : une coupe ne doit jamais laisser un secret à moitié visible.
 */
const FRENCH_PASSWORD = /\b(MOT[_ ]DE[_ ]PASSE)(\s*[=:]\s*)(["']?)[^\s"']+\3/gi;
// Identifiants = tout ce qui précède le DERNIER « @ » avant l'hôte (le mot de passe peut contenir « @ » ou « / »). L'hôte est une suite
// de [^\s/@]+ suivie de « / » ou de la fin ; le quantificateur gourmand s'arrête à l'espace, donc une autre adresse du texte reste intacte.
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:\S*@(?=[^\s/@]+(?:\/|$|\s))/gi;

export function maskSecrets(text: string): string {
  // Les identifiants d'adresse d'abord : sinon « x-access-token: » est pris pour une affectation et avale le nom d'hôte.
  return redactSecrets(text.replace(URL_CREDENTIALS, (_m, scheme: string) => `${scheme}[masqué]@`))
    .replace(FRENCH_PASSWORD, (_m, name: string, sep: string, quote: string) => `${name}${sep}${quote}[masqué]${quote}`);
}

/** Masque puis borne à `max` caractères (début conservé). */
export function maskAndClip(text: string, max: number): string {
  const masked = maskSecrets(text);
  return masked.length > max ? masked.slice(0, max) : masked;
}
