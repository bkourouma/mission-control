/**
 * Clé commune d'une page entre l'audit (URL complète), Search Console (URL complète) et GA4 (chemin seul, « /tarifs »).
 *
 * Clé = « hôte-sans-www » + chemin. Sont ignorés : protocole, « www. », casse de l'hôte, barre finale (sauf racine), paramètres (?…),
 * fragment (#…), barres doublées. Le chemin est ramené à la forme canonique (« /café » = « /caf%c3%a9 ») puis mis en MINUSCULES :
 * choix assumé, deux pages qui ne diffèrent que par la casse du chemin sont rapprochées (cas courant des sites mal configurés, où
 * « /Tarifs » et « /tarifs » sont la même page ; la prudence veut qu'on les regroupe plutôt qu'on les compte deux fois).
 *
 * PUR : pas d'import de Prisma ni de Node (importé aussi par des composants client). `canonicalPath` est donc recopié ici à l'identique
 * de `src/lib/seo/scope-filter.ts` (ce module-là importe Prisma, il ne peut pas aller dans un composant client).
 */

const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

/** Forme canonique d'un chemin (copie de `canonicalPath` de scope-filter.ts) : encodage de Search Console, hexadécimal en majuscules. */
function canonicalPath(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const ch = text[i];
    if (ch === "%") {
      const hex = text.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        const code = parseInt(hex, 16);
        const decoded = String.fromCharCode(code);
        out += code < 0x80 && UNRESERVED.test(decoded) ? decoded : `%${hex.toUpperCase()}`;
        i += 3;
      } else {
        out += "%25";
        i += 1;
      }
      continue;
    }
    const unit = String.fromCodePoint(text.codePointAt(i)!);
    try {
      out += encodeURI(unit);
    } catch {
      out += unit;
    }
    i += unit.length;
  }
  return out;
}

/** Hôte normalisé : minuscules, sans « www. », sans port ni identifiants. Chaîne vide si inutilisable. */
function cleanHost(raw: string): string {
  let host = raw.trim().toLowerCase();
  host = host.replace(/^[^@/]*@/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  return host.replace(/^www\./, "");
}

/** Sépare une saisie en hôte (ou null si chemin seul) et chemin brut (sans paramètres ni fragment). */
function splitRaw(raw: string): { host: string | null; path: string } | null {
  const text = raw.trim().replace(/[?#].*$/s, "");
  if (!text) return null;
  const withProto = /^[a-z][a-z0-9+.-]*:\/\//i.exec(text);
  let rest: string;
  if (withProto) rest = text.slice(withProto[0].length);
  else if (text.startsWith("//")) rest = text.slice(2);
  else if (text.startsWith("/")) return { host: null, path: text };
  else if (/^[^/\s]+\.[^/\s]+(\/|$)/.test(text)) rest = text;
  else return null;
  const slash = rest.indexOf("/");
  const host = cleanHost(slash === -1 ? rest : rest.slice(0, slash));
  if (!host) return null;
  return { host, path: slash === -1 ? "/" : rest.slice(slash) };
}

function tidyPath(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, "/");
  const trimmed = collapsed.length > 1 ? collapsed.replace(/\/+$/, "") : collapsed;
  return trimmed || "/";
}

/**
 * Minuscules insensibles à l'encodage : les octets non ASCII sont décodés (« %C3%89 » → « É »), mis en minuscules (« é »), puis le
 * chemin est ré-encodé canoniquement. Sans cela « /CAF%C3%89 » et « /caf%C3%A9 » resteraient différents.
 */
function foldPathCase(canonical: string): string {
  const decoded = canonical.replace(/(?:%[89A-F][0-9A-F])+/g, (m) => {
    try {
      return decodeURIComponent(m);
    } catch {
      return m;
    }
  });
  return canonicalPath(decoded.toLowerCase());
}

/** Clé commune « hôte-sans-www + chemin canonique en minuscules », ou null si la saisie est vide ou illisible. Un chemin seul est rattaché à `siteDomain`. */
export function inventoryUrlKey(raw: string, siteDomain: string): string | null {
  if (typeof raw !== "string") return null;
  const parts = splitRaw(raw);
  if (!parts) return null;
  let host = parts.host;
  if (host === null) {
    const domain = splitRaw(/^[a-z][a-z0-9+.-]*:\/\/|^\/\//i.test(siteDomain.trim()) ? siteDomain : `https://${siteDomain.trim()}`);
    host = domain?.host ?? "";
    if (!host) return null;
  }
  return `${host}${foldPathCase(canonicalPath(tidyPath(parts.path)))}`;
}

/** Chemin à afficher (« /tarifs », « / » pour la racine), sans hôte ni paramètres, lisible (accents décodés). Chaîne « / » si illisible. */
export function displayPath(raw: string): string {
  const parts = typeof raw === "string" ? splitRaw(raw) : null;
  if (!parts) return "/";
  const path = tidyPath(parts.path);
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}
