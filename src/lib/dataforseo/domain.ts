/** Domaines : normalisation et rapprochement (jamais de faux positif « autreexemple.com » pour « exemple.com »). */

/** Domaine en minuscules, sans protocole, chemin, port ni « www. ». Chaîne vide si illisible. */
export function normalizeDomain(input: string | null | undefined): string {
  if (!input) return "";
  let s = input.trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.split(/[/?#]/)[0] ?? "";
  s = s.replace(/^[^@]*@/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  s = s.replace(/^www\./, "");
  return s;
}

/** `host` est-il `domain` ou l'un de ses sous-domaines ? */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = normalizeDomain(host);
  const d = normalizeDomain(domain);
  if (!h || !d) return false;
  return h === d || h.endsWith(`.${d}`);
}

const GOOGLE_HOST_RE = /^(?:[a-z0-9-]+\.)*google\.[a-z.]{2,}$/i;

function isGoogleHost(host: string): boolean {
  return Boolean(host) && GOOGLE_HOST_RE.test(host);
}

function hostOfHttpUrl(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return normalizeDomain(new URL(url).hostname);
  } catch {
    return normalizeDomain(url);
  }
}

/** Déballe `https://www.google.<tld>/url?q=https://...` (ou `url=https://...`) quand l'URL cible est en clair. */
export function unwrapGoogleRedirectUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!isGoogleHost(normalizeDomain(parsed.hostname))) return url;
    if (parsed.pathname === "/url") {
      const target = parsed.searchParams.get("q") ?? parsed.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target.trim())) return target.trim();
    }
    return url;
  } catch {
    return url;
  }
}

/** Extrait un domaine non-Google depuis le fil d'Ariane (`breadcrumb`) ou le nom du site (`website_name`) renvoyés par DataForSEO. */
function domainFromMetadata(breadcrumb: string | null | undefined, websiteName: string | null | undefined): string {
  if (breadcrumb) {
    const firstPart = breadcrumb.split(/[›>\s]/)[0]?.trim();
    const candidate = normalizeDomain(firstPart);
    if (candidate && candidate.includes(".") && !isGoogleHost(candidate)) return candidate;
  }
  if (websiteName && !/\s/.test(websiteName.trim())) {
    const candidate = normalizeDomain(websiteName);
    if (candidate && candidate.includes(".") && !isGoogleHost(candidate)) return candidate;
  }
  return "";
}

/**
 * Résout l'URL et le domaine réels d'un résultat organique DataForSEO.
 * Contourne les liens de redirection Google (`google.com/url?q=...` et `google.com/goto?url=CAES...`)
 * en s'appuyant sur le paramètre cible, `breadcrumb` ou `website_name`.
 */
export function resolveOrganicLink(input: {
  url?: string | null;
  domain?: string | null;
  breadcrumb?: string | null;
  websiteName?: string | null;
}): { url: string | null; domain: string } {
  const url = unwrapGoogleRedirectUrl(input.url);
  const urlDomain = hostOfHttpUrl(url);
  if (urlDomain && !isGoogleHost(urlDomain)) return { url, domain: urlDomain };
  const directDomain = normalizeDomain(input.domain);
  if (directDomain && !isGoogleHost(directDomain)) return { url, domain: directDomain };
  const fromMeta = domainFromMetadata(input.breadcrumb, input.websiteName);
  return { url, domain: fromMeta || directDomain || urlDomain };
}
