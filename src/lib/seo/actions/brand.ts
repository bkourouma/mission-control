/**
 * Requêtes de marque (fonctions PURES) : le nom du site ou son domaine, écrits avec ou sans espace, tiret, accent, extension.
 * Une requête de marque ne donne jamais une idée « Créer un contenu » : celui qui la tape cherche déjà le site. Si la
 * requête est mal classée, le travail utile porte sur la page d'accueil.
 *
 * Règle prudente : une requête est « de marque » si, une fois les accents, espaces, tirets et ponctuation retirés, elle est
 * égale au nom du site ou au domaine (avec ou sans extension, avec ou sans « www »), éventuellement accompagnée d'un mot de
 * navigation (« site », « officiel », « avis », « contact », « connexion »…). Une marque de moins de 4 caractères
 * ne sert jamais de repère (trop de faux positifs).
 */

/** Mots qui, accolés à la marque, gardent une requête « de marque ». */
export const BRAND_NAVIGATION_WORDS: readonly string[] = ["site", "officiel", "avis", "contact", "connexion", "login", "inscription", "web", "com", "net", "www"];

const MIN_BRAND_LENGTH = 4;
/** Extensions à deux niveaux courantes (« .co.ci », « .com.fr »…). */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "or", "asso"]);

/** Minuscules, sans accent, lettres et chiffres seulement. */
export function compactText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .replace(/[^a-z0-9]+/g, "");
}

/** Mots d'un texte : minuscules, sans accent, séparés par tout ce qui n'est pas lettre ou chiffre. */
export function textWords(raw: string): string[] {
  return raw
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Hôte d'un domaine ou d'une adresse : sans schéma, sans « www. », sans chemin. */
function hostOf(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/^www\./, "");
}

/** Formes compactes de la marque d'un site : nom, domaine entier, domaine sans extension. Sans doublon, 4 caractères au moins. */
export function brandForms(site: { name?: string | null; domain?: string | null }): string[] {
  const forms = new Set<string>();
  const add = (s: string) => {
    const c = compactText(s);
    if (c.length >= MIN_BRAND_LENGTH) forms.add(c);
  };
  if (site.name) add(site.name);
  if (site.domain) {
    const host = hostOf(site.domain);
    add(host);
    const labels = host.split(".").filter(Boolean);
    if (labels.length >= 2) {
      // Retire l'extension (« .net », « .co.ci »), garde le nom enregistré : « blog.ecoledigitale.net » → « ecoledigitale ».
      const rest = labels.slice(0, -1);
      if (rest.length >= 2 && SECOND_LEVEL.has(rest[rest.length - 1])) rest.pop();
      add(rest[rest.length - 1]);
    }
  }
  return [...forms];
}

const NAV = new Set(BRAND_NAVIGATION_WORDS);

/** Vrai si la requête est une requête de marque du site (voir l'en-tête). */
export function isBrandQuery(query: string, site: { name?: string | null; domain?: string | null }): boolean {
  const forms = brandForms(site);
  if (forms.length === 0) return false;
  const compact = compactText(query);
  if (compact.length < MIN_BRAND_LENGTH) return false;
  if (forms.includes(compact)) return true;
  // Marque + mots de navigation : on retire les mots de navigation (en début ou en fin) puis on compare.
  const words = textWords(query);
  let start = 0;
  let end = words.length;
  while (start < end && NAV.has(words[start])) start++;
  while (end > start && NAV.has(words[end - 1])) end--;
  if (start === 0 && end === words.length) return false;
  return forms.includes(words.slice(start, end).join(""));
}
