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

export const GOOGLE_HOST_RE = /^(?:[a-z0-9-]+\.)*google\.[a-z.]{2,}$/i;

export function isGoogleHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const n = normalizeDomain(host);
  return Boolean(n) && GOOGLE_HOST_RE.test(n);
}

/** Domaine avec TLD valide (au moins un point et une extension alphabétique ou punycode), hors domaines Google. */
const VALID_RESOLVED_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i;

export function isValidResolvedDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const n = normalizeDomain(domain);
  return Boolean(n) && !isGoogleHost(n) && VALID_RESOLVED_DOMAIN_RE.test(n);
}

/** Vrai si l'URL pointe vers une redirection Google `/goto` (ex. `https://www.google.com/goto?url=...`). */
export function isGoogleGotoUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return isGoogleHost(parsed.hostname) && /^\/goto(?:\/|$)/i.test(parsed.pathname);
  } catch {
    return /(?:^|\/\/)(?:[a-z0-9-]+\.)*google\.[a-z.]{2,}\/goto(?:[/?#]|$)/i.test(url);
  }
}

function hostOfHttpUrl(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return normalizeDomain(new URL(url).hostname);
  } catch {
    return normalizeDomain(url);
  }
}

/** Recherche une séquence ressemblant à un nom de domaine avec TLD valide (ex. `zenapi.ci`, `trustapps.africa`). */
const DOMAIN_TOKEN_RE = /\b([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,})\b/i;

function extractDomainFromText(text: string | null | undefined): string {
  if (!text) return "";
  const match = DOMAIN_TOKEN_RE.exec(text);
  if (!match) return "";
  const candidate = normalizeDomain(match[1]);
  return candidate && !isGoogleHost(candidate) ? candidate : "";
}

/**
 * Tente d'extraire le nom de marque ou de site depuis un titre SERP (ex. « ZenAPI - Logiciel... » ou « Logiciel ... | Blocimo »).
 */
function extractBrandFromTitle(title: string | null | undefined): string {
  if (!title) return "";
  const trimmed = title.trim();
  // Séparateurs classiques dans les balises <title> de Google : " - ", " | ", " — ", " · ", " : "
  const parts = trimmed.split(/\s*[-—|·]\s*/);
  if (parts.length >= 2) {
    const first = parts[0]?.trim();
    const last = parts[parts.length - 1]?.trim();
    // Préfère la partie la plus courte (la marque est rarement une phrase de 50 caractères)
    if (first && first.length >= 2 && first.length <= 35 && !first.toLowerCase().includes("accueil")) {
      return first;
    }
    if (last && last.length >= 2 && last.length <= 35 && !last.toLowerCase().includes("accueil")) {
      return last;
    }
  }
  return "";
}

/** Déballe `https://www.google.<tld>/url?q=https://...` (ou `url=https://...`) quand l'URL cible est en clair. */
export function unwrapGoogleRedirectUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (!isGoogleHost(parsed.hostname)) return url;
    if (parsed.pathname === "/url") {
      const target = parsed.searchParams.get("q") ?? parsed.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target.trim())) return target.trim();
    }
    return url;
  } catch {
    return url;
  }
}

/**
 * Extrait un domaine ou nom de site non-Google depuis le fil d'Ariane, le nom du site ou le titre.
 */
function domainFromMetadata(
  breadcrumb: string | null | undefined,
  websiteName: string | null | undefined,
  title?: string | null | undefined,
): string {
  // 1. Domaine explicite dans le fil d'Ariane
  if (breadcrumb) {
    const fromBreadcrumb = extractDomainFromText(breadcrumb);
    if (fromBreadcrumb) return fromBreadcrumb;
    const firstPart = breadcrumb.split(/[›>\s]/)[0]?.trim();
    const candidate = normalizeDomain(firstPart);
    if (candidate && candidate.includes(".") && !isGoogleHost(candidate)) return candidate;
  }

  // 2. Nom de site ou domaine dans website_name
  if (websiteName) {
    const fromName = extractDomainFromText(websiteName);
    if (fromName) return fromName;
    const trimmed = websiteName.trim();
    if (trimmed && !isGoogleHost(trimmed)) {
      const candidate = normalizeDomain(trimmed);
      if (candidate && candidate.includes(".") && !isGoogleHost(candidate)) return candidate;
      // Nom de site lisible sans extension (ex. « ZenAPI » ou « Blocimo »)
      if (trimmed.length >= 2 && trimmed.length <= 40) return trimmed;
    }
  }

  // 3. Domaine présent dans le titre (ex. « ... - TrustApps.africa »)
  if (title) {
    const fromTitle = extractDomainFromText(title);
    if (fromTitle) return fromTitle;
    const brand = extractBrandFromTitle(title);
    if (brand && !isGoogleHost(brand)) return brand;
  }

  return "";
}

/**
 * Résout l'URL et le domaine réels d'un résultat organique DataForSEO.
 * Contourne les liens de redirection Google (`google.com/url?q=...` et `google.com/goto?url=CAES...`)
 * en s'appuyant sur l'URL déballée, `breadcrumb`, `website_name` ou `title`.
 * Ne renvoie JAMAIS `google.com` comme domaine organique.
 */
export function resolveOrganicLink(input: {
  url?: string | null;
  domain?: string | null;
  breadcrumb?: string | null;
  websiteName?: string | null;
  title?: string | null;
}): { url: string | null; domain: string } {
  const url = unwrapGoogleRedirectUrl(input.url);
  const urlDomain = hostOfHttpUrl(url);
  if (urlDomain && !isGoogleHost(urlDomain)) return { url, domain: urlDomain };

  const directDomain = normalizeDomain(input.domain);
  if (directDomain && !isGoogleHost(directDomain)) return { url, domain: directDomain };

  const fromMeta = domainFromMetadata(input.breadcrumb, input.websiteName, input.title);
  if (fromMeta) return { url, domain: fromMeta };

  // Aucune métadonnée utile : renvoie chaîne vide (JAMAIS google.com)
  return { url, domain: "" };
}
