/**
 * Normalisation des adresses de pages pour croiser Search Console (URL complètes : « https://www.exemple.com/Tarifs/?utm=x#haut »)
 * et GA4 (chemins : « /tarifs »). Logique PURE : aucun import de Node ni de Next.
 */

/** Clé stable des pages sans adresse (GA4 : « (not set) »). */
export const NOT_SET_PAGE = "(not set)";

/** Vrai si la clé désigne une page inconnue de GA4. */
export function isNotSetPage(key: string): boolean {
  return key === NOT_SET_PAGE;
}

// Extensions de fichiers courantes : « page.html/… » n'est pas un nom d'hôte.
const FILE_EXTENSIONS = new Set([
  "html", "htm", "php", "asp", "aspx", "jsp", "cgi", "pdf", "xml", "txt", "json", "css", "js", "jpg", "jpeg", "png", "gif", "svg", "webp", "ico", "zip", "doc", "docx", "xls", "xlsx",
]);

/** « exemple.com », « www.exemple.com:8080 », « localhost:3000 » : premier segment d'une adresse sans protocole qui est un hôte. */
function looksLikeHost(segment: string): boolean {
  const seg = segment.toLowerCase();
  if (/^localhost(:\d+)?$/.test(seg)) return true;
  const m = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.([a-z]{2,24})(:\d+)?$/.exec(seg);
  if (!m) return false;
  if (seg.startsWith("www.")) return true;
  return !FILE_EXTENSIONS.has(m[1]);
}

/** Décode les %XX sans jamais lever d'exception : une séquence invalide reste telle quelle, les autres sont décodées. */
function safeDecode(text: string): string {
  if (!text.includes("%")) return text;
  try {
    return decodeURIComponent(text);
  } catch {
    // Décodage par paquets d'octets consécutifs (un caractère accentué = plusieurs %XX).
    return text.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        // Séquence UTF-8 invalide : on ne décode que l'ASCII, le reste est laissé tel quel.
        return run.replace(/%([0-7][0-9a-fA-F])/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
      }
    });
  }
}

/**
 * Chemin décodé, avec sa casse d'origine : sans protocole, hôte, port, paramètres, fragment, « index.html / index.php »
 * ni barre finale (la racine reste « / »). Renvoie « (not set) » pour une adresse vide ou « (not set) ».
 */
function extractPath(raw: string): string {
  const trimmed = (typeof raw === "string" ? raw : "").trim();
  if (trimmed === "" || trimmed.toLowerCase() === NOT_SET_PAGE) return NOT_SET_PAGE;

  let rest = trimmed;
  const proto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.exec(rest);
  if (proto) {
    rest = rest.slice(proto[0].length);
    rest = rest.replace(/^[^/?#]*/, ""); // hôte (avec port, identifiants éventuels)
  } else if (rest.startsWith("//")) {
    rest = rest.replace(/^\/\/[^/?#]*/, ""); // adresse relative au protocole
  } else if (!rest.startsWith("/")) {
    const first = /^[^/?#]*/.exec(rest)?.[0] ?? "";
    if (looksLikeHost(first)) rest = rest.slice(first.length); // « exemple.com/page »
  }

  // Paramètres et fragment (avant le décodage : un « %3F » encodé fait partie du chemin).
  const cut = rest.search(/[?#]/);
  if (cut >= 0) rest = rest.slice(0, cut);

  rest = safeDecode(rest).normalize("NFC");
  rest = rest.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  if (!rest.startsWith("/")) rest = `/${rest}`;
  // index.html / index.php final = le dossier lui-même.
  rest = rest.replace(/\/index\.(?:html?|php)$/i, "/");
  if (rest.length > 1) rest = rest.replace(/\/+$/, "");
  return rest === "" ? "/" : rest;
}

/**
 * Clé de croisement d'une page : chemin en minuscules, sans protocole, hôte, port, paramètres, fragment,
 * « index.html / index.php » ni barre finale (sauf la racine « / »). Adresse vide ou « (not set) » → « (not set) ».
 */
export function normalizePageKey(raw: string): string {
  const path = extractPath(raw);
  return path === NOT_SET_PAGE ? NOT_SET_PAGE : path.toLowerCase();
}

/**
 * Chemin à afficher : celui de l'adresse avec sa casse d'origine, sans hôte, paramètres, fragment, « index.html / index.php »
 * ni barre finale (« /Tarifs »). Racine : « / ». Adresse vide : « (not set) ».
 */
export function pageDisplayPath(raw: string): string {
  return extractPath(raw);
}
