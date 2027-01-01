/**
 * Test de fumée SEO d'un site servi en local : sonde quelques pages, robots.txt et sitemap.xml,
 * relève les anomalies (titre, description, H1, canonical, noindex meta + X-Robots-Tag, présence
 * dans le sitemap, liens internes sortants, hreflang, statut HTTP) et compare deux relevés
 * (référence vs branche d'intégration).
 *
 * Règle de jugement des liens et des cibles (canonical, hreflang) : une erreur exige une preuve (404/410, boucle de redirections, noindex lu
 * dans la page, 5xx là où la référence répond 200). Ce que la prévisualisation ne permet pas de vérifier (5xx d'une page qui lit une base
 * absente, délai, réseau) est un avertissement. Une cible NOUVELLE restée hors budget rend le contrôle incomplet (`uncheckedNew`).
 *
 * Garde-fou : l'outil ne sonde QUE la boucle locale (127.0.0.1, localhost, [::1]) — jamais un site distant.
 * Node >= 20, aucune dépendance. Tout est pur (analyse, évaluation, comparaison) sauf fetchPage / runSmoke.
 */

/** Seuils de longueur (en caractères) en dessous / au-dessus desquels on signale un avertissement. */
export const LIMITS = { titleMin: 20, titleMax: 60, descMin: 70, descMax: 160 };

/** Garde-fou contre une page démesurée : c'est le budget de temps qui borne le relevé. Ce qui dépasse est annoncé, jamais ignoré. */
export const MAX_INTERNAL_LINKS_PER_PAGE = 500;
export const MAX_HREFLANG_TARGETS = 10;
/** Longueur maximale d'une valeur reprise d'une page (canonical, lien) dans un message. */
export const MAX_QUOTED_CHARS = 200;
/**
 * Effondrement du contenu : moins de 20 % du texte de la référence, si celle-ci avait au moins 500 caractères. Une réécriture, même
 * sévère, garde plus d'un cinquième du texte ; une page d'erreur ou un squelette de chargement n'en laisse que quelques dizaines de
 * caractères. Sous 500 caractères (80 mots environ), retirer une phrase suffirait à franchir le seuil.
 */
export const TEXT_COLLAPSE = { minBaseChars: 500, minRatio: 0.2 };

const MAX_PAGES = 20;
/** Googlebot abandonne après 10 redirections. */
const MAX_REDIRECTS = 10;
const PROBE_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 8000;
/** Durée totale accordée aux vérifications secondaires (liens, cibles canonical et hreflang, sitemaps), une fois les pages chargées. */
export const DEFAULT_BUDGET_MS = 180_000;
/** Parmi les cibles prioritaires (voir `priorityTargets`), nombre de celles qui disposent d'un délai de grâce une fois le budget épuisé. */
export const MAX_PRIORITY_TARGETS = 50;
/** Délai de grâce : borné, car le relais n'accorde que 5 minutes au-delà du plafond global de l'intégration. */
const PRIORITY_GRACE_MS = 60_000;
const MAX_SITEMAP_CHILDREN = 20;
const MAX_SITEMAP_DEPTH = 3;
const MAX_SITEMAP_URLS = 50_000;
/** Pages d'erreur du site : elles répondent 404 par construction. */
const ERROR_PAGE_PATHS = new Set(["/404", "/404.html"]);
const DEFAULT_SITEMAP_EXCLUDED_PATHS = ERROR_PAGE_PATHS;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Directives X-Robots-Tag prenant une valeur après « : » (à ne pas confondre avec un nom de robot). */
const HEADER_DIRECTIVES_WITH_VALUE = new Set([
  "unavailable_after",
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
]);

/** Codes de langue ISO 639-1 (aligné sur checks-logic-pages-b.ts). */
const ISO_639_1 = new Set(
  (
    "aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu " +
    "fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn " +
    "ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os " +
    "pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw " +
    "ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu"
  ).split(" "),
);

// ---------------------------------------------------------------------------------------------
// Analyse HTML (pure)
// ---------------------------------------------------------------------------------------------

const NAMED_ENTITIES = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };

/** Décode les entités courantes (une seule passe : pas de double décodage). */
function decodeEntities(text) {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]+));/g, (all, dec, hex, name) => {
    if (name) return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : all;
    const code = dec !== undefined ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
    if (!Number.isFinite(code) || code < 1 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return all;
    return String.fromCodePoint(code);
  });
}

const cleanText = (text) => decodeEntities(text).replace(/\s+/g, " ").trim();

/** Valeur reprise d'une page, pour un message : une seule ligne, sans caractère de contrôle ni invisible, tronquée. */
export function clip(value) {
  const chars = [...String(value ?? "").replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()];
  return chars.length > MAX_QUOTED_CHARS ? `${chars.slice(0, MAX_QUOTED_CHARS - 1).join("")}…` : chars.join("");
}

/** Retire commentaires, <script> et <style> (y compris non fermés : coupés jusqu'à la fin). */
function stripNonContent(html) {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, " ")
    .replace(/<style\b[\s\S]*?(?:<\/style\s*>|$)/gi, " ");
}

/** Retire menus, en-tête et pied de page du site ; un <header> ou <footer> d'article ou de section appartient au contenu. */
function stripSiteChrome(html) {
  let out = "";
  let from = 0;
  let sections = 0;
  let removed = null; // élément en cours de retrait : { name, depth, start }
  for (const m of html.matchAll(/<(\/?)(nav|header|footer|article|section)\b[^>]*>/gi)) {
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    if (removed) {
      if (name === removed.name) removed.depth += closing ? -1 : 1;
      if (removed.depth > 0) continue;
      from = m.index + m[0].length;
      removed = null;
    } else if (name === "article" || name === "section") sections = Math.max(0, sections + (closing ? -1 : 1));
    else if (!closing && (name === "nav" || sections === 0)) {
      out += `${html.slice(from, m.index)} `;
      from = m.index;
      removed = { name, depth: 1 };
    }
  }
  return out + html.slice(from); // élément jamais refermé : conservé
}

/**
 * Longueur du texte propre à la page : celui de <main>, sinon la page sans le décor du site, qui subsiste quand le contenu disparaît.
 * React envoie le contenu différé après </main>, dans des <div hidden id="S:…"> : il en fait partie.
 */
function contentLength(source) {
  const html = source.replace(/<(noscript|template)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const main = /<main\b[^>]*>([\s\S]*)<\/main\s*>([\s\S]*)/i.exec(html);
  const body = /<body\b[^>]*>([\s\S]*)/i.exec(html)?.[1] ?? html.replace(/<head\b[\s\S]*?<\/head\s*>/i, " ");
  const streamed = main ? main[2].search(/<div hidden(?:="")? id="S:/i) : -1;
  const own = main ? `${main[1].replace(/<nav\b[\s\S]*?<\/nav\s*>/gi, " ")} ${streamed < 0 ? "" : main[2].slice(streamed)}` : stripSiteChrome(body);
  return cleanText(own.replace(/<[^>]*>/g, " ")).length;
}

/** Analyse les attributs d'une balise (ordre libre, guillemets doubles/simples/absents, noms en minuscules). */
function parseAttrs(source) {
  const attrs = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    const name = m[1].toLowerCase();
    if (Object.hasOwn(attrs, name)) continue;
    attrs[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

// Corps d'une balise ouvrante : les « > » entre guillemets ne la terminent pas.
const TAG_BODY = `((?:[^>"']|"[^"]*"|'[^']*')*)`;

function findTags(html, name) {
  const re = new RegExp(`<${name}\\b${TAG_BODY}>`, "gi");
  const tags = [];
  let m;
  while ((m = re.exec(html)) !== null) tags.push(parseAttrs(m[1]));
  return tags;
}

/**
 * Extrait d'un document HTML ce qui compte pour le SEO.
 * @param {string} html
 */
export function analyzeHtml(html) {
  const source = stripNonContent(typeof html === "string" ? html : "");

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(source);
  const titleText = titleMatch ? cleanText(titleMatch[1].replace(/<[^>]*>/g, "")) : "";
  const title = titleText === "" ? null : titleText;

  const metas = findTags(source, "meta");
  const metaContent = (names) => {
    for (const meta of metas) {
      if (names.includes((meta.name ?? "").toLowerCase()) && meta.content !== undefined) return meta;
    }
    return null;
  };
  const descMeta = metaContent(["description"]);
  const descText = descMeta ? cleanText(descMeta.content) : "";
  const description = descText === "" ? null : descText;

  const robotsMetaTag = metaContent(["robots"]);
  const googlebotTag = metaContent(["googlebot"]);
  const noindexIn = (tag) =>
    tag !== null && tag.content.toLowerCase().split(/[\s,;]+/).some((token) => token === "noindex" || token === "none");

  const h1Texts = [];
  const h1Re = new RegExp(`<h1\\b${TAG_BODY}>([\\s\\S]*?)<\\/h1\\s*>`, "gi");
  let h1;
  while ((h1 = h1Re.exec(source)) !== null) h1Texts.push(cleanText(h1[2].replace(/<[^>]*>/g, " ")));

  let canonical = null;
  const hreflangs = [];
  for (const link of findTags(source, "link")) {
    const rels = (link.rel ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (canonical === null && rels.includes("canonical") && link.href !== undefined && link.href.trim() !== "") {
      canonical = link.href.trim();
    }
    if (rels.includes("alternate") && link.hreflang !== undefined && link.hreflang.trim() !== "") {
      hreflangs.push({ lang: link.hreflang.trim(), href: (link.href ?? "").trim() });
    }
  }

  const links = [];
  for (const anchor of findTags(source, "a")) {
    const rawHref = (anchor.href ?? "").trim();
    if (!rawHref || rawHref.startsWith("#")) continue;
    if (/^(?:mailto|tel|javascript|data|blob):/i.test(rawHref)) continue;
    links.push(rawHref);
  }

  const htmlTag = findTags(source, "html")[0];
  const lang = htmlTag?.lang?.trim() ? htmlTag.lang.trim() : null;

  return {
    title,
    titleLength: title ? title.length : 0,
    description,
    descriptionLength: description ? description.length : 0,
    h1Count: h1Texts.length,
    h1Texts,
    canonical,
    robotsMeta: robotsMetaTag ? robotsMetaTag.content.trim() : null,
    noindex: noindexIn(robotsMetaTag) || noindexIn(googlebotTag),
    lang,
    links,
    hreflangs,
    textLength: contentLength(source),
  };
}

// ---------------------------------------------------------------------------------------------
// Évaluation d'une page (pure)
// ---------------------------------------------------------------------------------------------

function normalizeHost(hostname) {
  return String(hostname ?? "").trim().toLowerCase().replace(/^www\./, "");
}

function normalizePathKey(pathname, search = "") {
  let rawPath = String(pathname ?? "/");
  let rawSearch = String(search ?? "");
  if (rawSearch === "") {
    const q = rawPath.indexOf("?");
    if (q >= 0) {
      rawSearch = rawPath.slice(q);
      rawPath = rawPath.slice(0, q);
    }
  }
  let cleanPath = rawPath.replace(/\/index\.html?$/i, "/");
  cleanPath = cleanPath.replace(/\/+$/, "") || "/";
  return `${cleanPath}${rawSearch}`;
}

function isAbsoluteHttpUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Vérifie si l'en-tête HTTP X-Robots-Tag contient une directive noindex/none applicable à Googlebot ou globale. */
export function hasXRobotsNoindex(rawHeader) {
  if (!rawHeader) return false;
  const value = String(rawHeader).trim().toLowerCase();
  if (!value) return false;
  let applies = true;
  for (const part of value.split(",")) {
    let directive = part.trim();
    const m = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(directive);
    if (m && !HEADER_DIRECTIVES_WITH_VALUE.has(m[1])) {
      applies = m[1] === "googlebot" || m[1] === "mission-control-audit" || m[1] === "missioncontrolaudit";
      directive = m[2].trim();
    }
    if (applies && directive) {
      const tokens = directive.split(/[\s;]+/).filter(Boolean);
      if (tokens.some((token) => token === "noindex" || token === "none")) return true;
    }
  }
  return false;
}

/** Code hreflang valide : « x-default », ou langue ISO 639-1 [+ script 4 lettres] [+ région 2 lettres ou UN M.49 à 3 chiffres]. */
export function isValidHreflangCode(code) {
  const c = String(code ?? "").trim().toLowerCase();
  if (c === "x-default") return true;
  const m = /^([a-z]{2})(?:-([a-z]{4}))?(?:-([a-z]{2}|[0-9]{3}))?$/.exec(c);
  return Boolean(m && ISO_639_1.has(m[1]));
}

/** Adresse de la boucle locale, quel que soit le port : un site construit sans son adresse publique annonce « localhost ». */
const isLoopbackUrl = (url) => LOOPBACK_HOSTS.has(url.hostname);

function isAllowedCanonicalOrigin(urlString, allowedOrigins, allowedHosts) {
  if (!allowedOrigins && !allowedHosts) return true;
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return false;
  }
  if (isLoopbackUrl(parsed)) return true;
  if (allowedOrigins && allowedOrigins.has(parsed.origin)) return true;
  if (allowedHosts && allowedHosts.has(normalizeHost(parsed.hostname))) return true;
  return false;
}

/**
 * Transforme le relevé d'une page en anomalies. Si la page n'a pas répondu 200 (ou a échoué),
 * seule l'anomalie réseau / statut est renvoyée. `siteHostKnown: false` : domaine public du site inconnu, une canonical
 * vers un autre hôte ne peut pas être jugée (avertissement). `analysis: null` avec un statut 200 : page vide (`emptyBody`) ou non HTML.
 * @param {{ path: string, status?: number|null, analysis?: object|null, error?: string|null, emptyBody?: boolean, contentType?: string|null, xRobotsTag?: string|null, allowedOrigins?: Set<string>|null, allowedHosts?: Set<string>|null, siteHostKnown?: boolean }} page
 */
export function evaluatePage({ path, status, analysis, error, emptyBody = false, contentType = null, xRobotsTag = null, allowedOrigins = null, allowedHosts = null, siteHostKnown = true }) {
  const issue = (code, level, message) => ({ path, code, level, message });

  if (error) return [issue("fetch_error", "error", `Page injoignable : ${error}.`)];
  if (status !== 200) return [issue("http_status", "error", `Statut HTTP ${status ?? "inconnu"} au lieu de 200.`)];

  const issues = [];

  if (hasXRobotsNoindex(xRobotsTag)) {
    issues.push(issue("noindex_header", "error", "La page est en noindex (en-tête HTTP X-Robots-Tag)."));
  }

  if (!analysis) {
    issues.push(
      emptyBody
        ? issue("page_empty", "error", "La page répond 200 avec un corps vide.")
        : issue("page_not_html", "error", `La page répond 200 mais n'est pas une page HTML (type « ${clip(contentType || "inconnu")} »).`),
    );
    return issues;
  }

  if (!analysis.title) issues.push(issue("title_missing", "error", "Balise <title> absente ou vide."));
  else if (analysis.titleLength < LIMITS.titleMin || analysis.titleLength > LIMITS.titleMax) {
    issues.push(
      issue(
        "title_length",
        "warn",
        `Titre de ${analysis.titleLength} caractères (attendu : ${LIMITS.titleMin} à ${LIMITS.titleMax}).`,
      ),
    );
  }

  if (!analysis.description) issues.push(issue("description_missing", "error", "Meta description absente ou vide."));
  else if (analysis.descriptionLength < LIMITS.descMin || analysis.descriptionLength > LIMITS.descMax) {
    issues.push(
      issue(
        "description_length",
        "warn",
        `Meta description de ${analysis.descriptionLength} caractères (attendu : ${LIMITS.descMin} à ${LIMITS.descMax}).`,
      ),
    );
  }

  if (analysis.h1Count === 0) issues.push(issue("h1_missing", "error", "Aucun titre H1."));
  else if (analysis.h1Count > 1) issues.push(issue("h1_multiple", "error", `${analysis.h1Count} titres H1 (un seul attendu).`));

  if (!analysis.canonical) issues.push(issue("canonical_missing", "error", "Lien canonical absent."));
  else if (!isAbsoluteHttpUrl(analysis.canonical)) {
    issues.push(issue("canonical_invalid", "error", `Canonical « ${clip(analysis.canonical)} » : une URL absolue http(s) est attendue.`));
  } else if (!isAllowedCanonicalOrigin(analysis.canonical, allowedOrigins, allowedHosts)) {
    issues.push(
      siteHostKnown
        ? issue("canonical_out_of_origin", "error", `Canonical hors origine : « ${clip(analysis.canonical)} ».`)
        : issue("canonical_origin_unverified", "warn", `Canonical « ${clip(analysis.canonical)} » non vérifiée : le domaine public du site n'est pas connu.`),
    );
  }

  if (analysis.noindex) issues.push(issue("noindex", "error", "La page est en noindex (meta robots ou googlebot)."));

  // Validation statique des balises hreflang (codes langue/région, doublons, URLs valides)
  const hreflangs = Array.isArray(analysis.hreflangs) ? analysis.hreflangs : [];
  if (hreflangs.length > 0) {
    const invalidCodes = [];
    const seenCodes = new Set();
    const duplicateCodes = new Set();
    const invalidUrls = [];
    for (const entry of hreflangs) {
      const code = String(entry?.lang ?? "").trim();
      const normalized = code.toLowerCase();
      if (!isValidHreflangCode(code)) invalidCodes.push(code || "(vide)");
      if (seenCodes.has(normalized)) duplicateCodes.add(normalized);
      else seenCodes.add(normalized);
      const rawHref = String(entry?.href ?? "").trim();
      const isRootRelative = rawHref.startsWith("/") && !rawHref.startsWith("//");
      if (!rawHref || (!isRootRelative && !isAbsoluteHttpUrl(rawHref))) {
        invalidUrls.push(rawHref || "(vide)");
      }
    }
    if (invalidCodes.length > 0) {
      issues.push(
        issue(
          "hreflang_invalid_code",
          "error",
          `Code(s) hreflang invalide(s) : ${clip(invalidCodes.slice(0, 5).join(", "))}.`,
        ),
      );
    }
    if (duplicateCodes.size > 0) {
      issues.push(
        issue(
          "hreflang_duplicate",
          "error",
          `Code(s) hreflang en double : ${clip([...duplicateCodes].slice(0, 5).join(", "))}.`,
        ),
      );
    }
    if (invalidUrls.length > 0) {
      issues.push(
        issue(
          "hreflang_invalid_url",
          "error",
          `URL(s) hreflang invalide(s) : ${invalidUrls.slice(0, 5).map(clip).join(", ")}.`,
        ),
      );
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------------------------
// Récupération d'une page
// ---------------------------------------------------------------------------------------------

/** Lève une Error si baseUrl n'est pas une adresse de la boucle locale en http. */
function assertLoopback(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(`Adresse de base invalide : ${baseUrl}`);
  }
  if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname) || url.username || url.password) {
    throw new Error(
      `Adresse refusée : ${baseUrl}. L'outil ne sonde que la boucle locale (http://127.0.0.1:PORT, http://localhost:PORT ou http://[::1]:PORT).`,
    );
  }
  return url;
}

/** Lit le corps d'une réponse en s'arrêtant à maxBytes octets. */
async function readBody(res, maxBytes) {
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
      total += value.byteLength;
      if (total >= maxBytes) {
        await reader.cancel().catch(() => {});
        break;
      }
    }
    return Buffer.concat(chunks).subarray(0, maxBytes).toString("utf8");
  }
  const text = typeof res.text === "function" ? await res.text() : "";
  return text.length > maxBytes ? text.slice(0, maxBytes) : text;
}

/**
 * Télécharge une page de la boucle locale. Ne lève jamais (sauf baseUrl non local) : l'échec est dans `error`.
 * Les redirections sont suivies à la main, toujours sur le serveur sondé. Une redirection vers la boucle locale (autre port) ou vers un
 * hôte du site (`isSiteHost`) est suivie en local, par son seul chemin ; vers un autre site, elle n'est pas suivie (`error` renseigné,
 * `externalRedirect: true`). `redirectLoop: true` : boucle, ou plus de redirections que Googlebot n'en suit.
 */
export async function fetchPage(baseUrl, path, { timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = 2_000_000, fetchImpl = fetch, method = "GET", isSiteHost = () => false } = {}) {
  const base = assertLoopback(baseUrl);
  const result = { path, url: null, status: null, contentType: null, xRobotsTag: null, body: "", finalPath: null, externalRedirect: false, redirectTarget: null, redirectLoop: false, timedOut: false, error: null };

  let current;
  try {
    current = new URL(path, base);
  } catch {
    return { ...result, error: `chemin invalide : ${path}` };
  }
  result.url = current.href;
  if (current.origin !== base.origin) return { ...result, error: "chemin hors origine" };

  const visited = new Set();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hops = 0; ; hops += 1) {
      const res = await fetchImpl(current.href, {
        method,
        redirect: "manual",
        signal: controller.signal,
        headers: { accept: "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5" },
      });
      result.url = current.href;
      result.status = res.status;
      result.contentType = res.headers?.get?.("content-type") ?? null;
      result.xRobotsTag = res.headers?.get?.("x-robots-tag") ?? null;
      result.finalPath = current.pathname + current.search;

      if (res.status >= 300 && res.status < 400 && res.headers?.get?.("location")) {
        await res.body?.cancel?.().catch(() => {});
        if (hops >= MAX_REDIRECTS) return { ...result, redirectLoop: true, error: "trop de redirections" };
        visited.add(current.pathname + current.search);
        let next;
        try {
          next = new URL(res.headers.get("location"), current);
        } catch {
          return { ...result, error: "redirection vers une adresse invalide" };
        }
        if (next.origin !== base.origin) {
          const sameSite = /^https?:$/.test(next.protocol) && (isLoopbackUrl(next) || isSiteHost(next.hostname));
          if (!sameSite) return { ...result, externalRedirect: true, redirectTarget: next.href, error: "redirection hors origine" };
          // Seuls le chemin et la requête sont repris : un chemin en « //hote » ne peut pas changer de serveur.
          const local = new URL(base.origin);
          local.pathname = next.pathname;
          local.search = next.search;
          // http vers https ou www vers sans www : la même page à une autre adresse, invérifiable ici, et non une boucle.
          if (local.pathname === current.pathname && local.search === current.search) {
            return { ...result, error: "redirection vers la même page à une autre adresse du site" };
          }
          next = local;
        }
        if (visited.has(next.pathname + next.search)) return { ...result, redirectLoop: true, error: "boucle de redirections" };
        current = next;
        continue;
      }

      if (method === "HEAD") {
        await res.body?.cancel?.().catch(() => {});
        result.body = "";
      } else {
        result.body = await readBody(res, maxBytes);
      }
      return result;
    }
  } catch (err) {
    const message = controller.signal.aborted ? `délai dépassé (${timeoutMs} ms)` : (err?.cause?.code ?? err?.message ?? String(err));
    return { ...result, timedOut: controller.signal.aborted, error: message };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------------------------
// Relevé complet
// ---------------------------------------------------------------------------------------------

function normalizePage(page) {
  const raw = String(page ?? "").trim();
  if (raw === "") return null;
  return `/${raw.replace(/^\/+/, "")}`;
}

/** Page en noindex, par sa balise robots ou son en-tête HTTP. */
const isNoindexPage = ({ fetched, analysis }) => hasXRobotsNoindex(fetched.xRobotsTag) || analysis?.noindex === true;

const looksLikeHtml = (page) =>
  /html/i.test(page.contentType ?? "") || (!page.contentType && /^\s*(<!doctype html|<html)/i.test(page.body));

/** Exécute un travailleur asynchrone sur une liste avec une concurrence bornée. */
async function runWithConcurrency(items, concurrency, worker) {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx], idx);
      }
    }),
  );
}

/** Analyse le contenu de robots.txt : interdiction totale pour `*` et références Sitemap. */
function parseRobots(body) {
  let disallowAll = false;
  const sitemapRefs = [];
  let agents = [];
  let inAgents = false;
  for (const line of body.split(/\r?\n/)) {
    const clean = line.replace(/#.*$/, "").trim();
    const sep = clean.indexOf(":");
    if (sep < 0) continue;
    const key = clean.slice(0, sep).trim().toLowerCase();
    const value = clean.slice(sep + 1).trim();
    if (key === "user-agent") {
      if (!inAgents) agents = [];
      agents.push(value);
      inAgents = true;
      continue;
    }
    inAgents = false;
    if (key === "sitemap" && value) sitemapRefs.push(value);
    else if (key === "disallow" && value === "/" && agents.includes("*")) disallowAll = true;
  }
  return { disallowAll, sitemapRefs };
}

/** Extrait les URLs `<loc>` d'un document XML de sitemap et indique s'il s'agit d'un sitemap index. */
function parseSitemapXml(body) {
  const clean = String(body ?? "").replace(/<!--[\s\S]*?(?:-->|$)/g, " ");
  const isIndex = /<\s*(?:[a-z0-9_-]+:)?sitemapindex\b/i.test(clean);
  const locs = [];
  for (const m of clean.matchAll(/<\s*(?:[a-z0-9_-]+:)?loc\b[^>]*>\s*([\s\S]*?)\s*<\/\s*(?:[a-z0-9_-]+:)?loc\s*>/gi)) {
    const raw = decodeEntities(m[1]).trim();
    if (raw !== "") locs.push(raw);
  }
  return { isIndex, locs };
}

/** Charge le sitemap local (et ses enfants si `<sitemapindex>`), toujours borné sur la boucle locale. */
async function loadLocalSitemap(baseUrl, base, robotsInfo, fetchOptions, remaining) {
  const candidates = ["/sitemap.xml"];
  const seenCandidates = new Set(candidates);
  for (const ref of robotsInfo.sitemapRefs) {
    try {
      const url = new URL(ref, base);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      const candidate = url.pathname + url.search;
      if (!candidate || seenCandidates.has(candidate)) continue;
      seenCandidates.add(candidate);
      candidates.push(candidate);
    } catch {
      // référence illisible : ignorée
    }
  }
  let rootPath = candidates[0];
  let sitemapFetch = null;
  for (const candidate of candidates) {
    rootPath = candidate;
    sitemapFetch = await fetchPage(baseUrl, candidate, fetchOptions);
    if (!sitemapFetch.error && sitemapFetch.status === 200) break;
  }

  const sitemapOk = Boolean(sitemapFetch && !sitemapFetch.error && sitemapFetch.status === 200);
  const sitemapIssues = [];
  const urls = [];
  const pathKeys = new Set();

  if (!sitemapOk) {
    sitemapIssues.push({
      path: "/sitemap.xml",
      code: "sitemap_missing",
      level: "error",
      message: sitemapFetch?.error
        ? `sitemap.xml injoignable : ${sitemapFetch.error}.`
        : `sitemap.xml absent (statut ${sitemapFetch?.status}).`,
    });
    return {
      status: sitemapFetch?.status ?? null,
      ok: false,
      urlCount: 0,
      urls,
      pathKeys,
      complete: false,
      inferredSiteHost: null,
      issues: sitemapIssues,
    };
  }

  const visited = new Set([normalizePathKey(sitemapFetch.finalPath ?? rootPath)]);
  const queue = [{ body: sitemapFetch.body, depth: 0 }];
  let fetchedChildren = 0;
  // Faux dès qu'une partie du sitemap n'a pas pu être lue : l'absence d'une page n'est alors plus établie.
  let complete = true;

  while (queue.length > 0 && urls.length < MAX_SITEMAP_URLS) {
    const current = queue.shift();
    const { isIndex, locs } = parseSitemapXml(current.body);
    if (isIndex && current.depth < MAX_SITEMAP_DEPTH) {
      for (const loc of locs) {
        if (fetchedChildren >= MAX_SITEMAP_CHILDREN || remaining() <= 0) {
          complete = false;
          break;
        }
        let childPath = null;
        try {
          const u = new URL(loc, base);
          if (u.protocol === "http:" || u.protocol === "https:") {
            childPath = u.pathname + u.search;
          }
        } catch {
          continue;
        }
        if (!childPath) continue;
        const key = normalizePathKey(childPath);
        if (visited.has(key)) continue;
        visited.add(key);
        fetchedChildren += 1;
        const childFetch = await fetchPage(baseUrl, childPath, { ...fetchOptions, timeoutMs: Math.min(fetchOptions.timeoutMs, Math.max(1, remaining())) });
        if (!childFetch.error && childFetch.status === 200) {
          queue.push({ body: childFetch.body, depth: current.depth + 1 });
        } else {
          complete = false;
        }
      }
      continue;
    }

    for (const loc of locs) {
      if (urls.length >= MAX_SITEMAP_URLS) break;
      urls.push(loc);
      try {
        const u = new URL(loc, base);
        if (u.protocol === "http:" || u.protocol === "https:") {
          pathKeys.add(normalizePathKey(u.pathname, u.search));
        }
      } catch {
        // URL de sitemap illisible : comptée dans urlCount mais sans chemin exploitable
      }
    }
  }

  if (urls.length === 0) {
    sitemapIssues.push({ path: "/sitemap.xml", code: "sitemap_empty", level: "warn", message: "sitemap.xml ne contient aucune URL." });
  }

  // Hôte public déduit uniquement si toutes les URLs du sitemap hors boucle locale partagent un hôte unique.
  const externalHosts = new Set();
  for (const loc of urls) {
    try {
      const u = new URL(loc);
      if ((u.protocol === "http:" || u.protocol === "https:") && !isLoopbackUrl(u)) {
        const host = normalizeHost(u.hostname);
        if (host) externalHosts.add(host);
      }
    } catch {
      // ignorée
    }
  }
  const inferredSiteHost = externalHosts.size === 1 ? [...externalHosts][0] : null;

  return {
    status: sitemapFetch.status,
    ok: true,
    urlCount: urls.length,
    urls,
    pathKeys,
    complete: complete && urls.length < MAX_SITEMAP_URLS,
    inferredSiteHost,
    issues: sitemapIssues,
  };
}

/**
 * Verdict sur la cible d'un lien, d'une canonical ou d'un hreflang : « ok », « broken » (404/410 ou boucle de redirections : la page est
 * inaccessible) ou « unverified » (5xx, accès refusé, délai, réseau : la prévisualisation, sans base ni secret, ne prouve rien).
 */
export function classifyTarget({ status = null, error = null, redirectLoop = false }) {
  if (redirectLoop) return "broken";
  if (error) return "unverified";
  if (status === 404 || status === 410) return "broken";
  return status !== null && status < 400 ? "ok" : "unverified";
}

const targetReason = ({ status, error }) => error || `HTTP ${status}`;

/** Origine http(s) d'une adresse de site (« https://exemple.fr »), ou null. */
function parseSiteOrigin(raw) {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** Identité d'une cible dans la comparaison : la canonical appartient à sa page, un lien ou un hreflang à tout le site. */
const targetId = ({ role, page, key }) => (role === "canonical" ? `${role}|${page}|${key}` : `${role}|${key}`);

/**
 * Sonde les pages, robots.txt et sitemap.xml d'un site local, vérifie X-Robots-Tag, canonical,
 * présence dans le sitemap, liens internes sortants et hreflang.
 *
 * - `siteOrigin` : adresse publique du site ; sans elle, l'hôte est déduit du sitemap s'il est unique.
 * - `budgetMs` : durée accordée aux vérifications une fois les pages chargées ; le reste est annoncé comme non vérifié.
 * - `priorityTargets` : cibles à vérifier avant toutes les autres, même si aucune page sondée n'y renvoie ; les premières
 *   (MAX_PRIORITY_TARGETS) ont une minute de plus si le budget est épuisé.
 * - `previous` : relevé précédent du même site, à compléter. Ses liens vérifiés sont repris ; aucun délai de grâce.
 *
 * `targets` recense toutes les cibles citées : { role: link|canonical|hreflang|probe, page, key, state: ok|broken|unverified|skipped, … }.
 * @param {{ baseUrl: string, pages?: string[], excludeFromSitemap?: string[], siteOrigin?: string|null, priorityTargets?: string[], previous?: object|null, budgetMs?: number, timeoutMs?: number, fetchImpl?: typeof fetch }} options
 */
export async function runSmoke({
  baseUrl,
  pages = ["/"],
  excludeFromSitemap = [],
  siteOrigin = null,
  priorityTargets = [],
  previous = null,
  budgetMs = DEFAULT_BUDGET_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl,
} = {}) {
  const base = assertLoopback(baseUrl);

  // Hôtes du site : boucle locale et domaine public déclaré ; à défaut de domaine déclaré, l'hôte unique du sitemap (étape 4).
  const allowedOrigins = new Set([base.origin]);
  const allowedHosts = new Set();
  const declaredOrigin = parseSiteOrigin(siteOrigin);
  const declaredHost = declaredOrigin ? normalizeHost(declaredOrigin.hostname) : null;
  if (declaredHost) allowedHosts.add(declaredHost);

  const fetchOptions = { timeoutMs, isSiteHost: (hostname) => allowedHosts.has(normalizeHost(hostname)) };
  if (fetchImpl !== undefined) fetchOptions.fetchImpl = fetchImpl;

  let deadline = Infinity;
  const remaining = () => deadline - Date.now();
  const priorityKeys = new Set(priorityTargets);
  const graceKeys = new Set(previous ? [] : priorityTargets.slice(0, MAX_PRIORITY_TARGETS));
  const skippedTargets = new Set();
  /** Vérification secondaire : bornée par le temps restant ; null (et comptée) si le budget est épuisé. */
  const fetchWithinBudget = async (localPath, options = {}) => {
    const key = normalizePathKey(localPath);
    const timeLeft = () => remaining() + (graceKeys.has(key) ? PRIORITY_GRACE_MS : 0);
    const left = timeLeft();
    const fetched = left > 0 ? await fetchPage(baseUrl, localPath, { ...fetchOptions, ...options, timeoutMs: Math.min(timeoutMs, left) }) : null;
    if (fetched && !(fetched.error && timeLeft() <= 0)) return fetched;
    skippedTargets.add(key);
    return null;
  };

  /** Cibles citées par les pages sondées : ce que la comparaison utilise pour distinguer les nouvelles des connues. */
  const targets = new Map();
  const recordTarget = (role, page, key, probe) => {
    const entry = { role, page, key, state: probe ? classifyTarget(probe) : "skipped", status: probe?.status ?? null, error: probe?.error ?? null, redirectLoop: probe?.redirectLoop === true };
    const id = targetId(entry);
    if ((targets.get(id)?.state ?? "skipped") === "skipped") targets.set(id, entry);
    return entry.state;
  };

  const issues = [];
  const unique = [...new Set(pages.map(normalizePage).filter((p) => p !== null))];
  if (unique.length === 0) unique.push("/");
  const probed = unique.slice(0, MAX_PAGES);
  if (unique.length > MAX_PAGES) {
    issues.push({
      path: "*",
      code: "pages_truncated",
      level: "warn",
      message: `${unique.length} pages demandées : seules les ${MAX_PAGES} premières sont sondées.`,
    });
  }

  // 1. Téléchargement des pages demandées (cache local réutilisé pour canonical / liens / hreflang).
  const pageCache = new Map();
  const toEntry = (path, fetched) => {
    const isHtml = !fetched.error && fetched.status === 200 && fetched.body.trim() !== "" && looksLikeHtml(fetched);
    const entry = { path, fetched, analysis: isHtml ? analyzeHtml(fetched.body) : null };
    pageCache.set(normalizePathKey(path), entry);
    if (fetched.finalPath) pageCache.set(normalizePathKey(fetched.finalPath), entry);
    return entry;
  };
  const rawPages = [];
  for (const path of probed) rawPages.push(toEntry(path, await fetchPage(baseUrl, path, fetchOptions)));
  deadline = Date.now() + budgetMs;

  const getLocalPage = async (localPath) => {
    const key = normalizePathKey(localPath);
    if (pageCache.has(key)) return pageCache.get(key);
    const fetched = await fetchWithinBudget(localPath);
    return fetched ? toEntry(localPath, fetched) : null;
  };

  // 2. robots.txt
  const robotsFetch = await fetchPage(baseUrl, "/robots.txt", fetchOptions);
  const robotsOk = !robotsFetch.error && robotsFetch.status === 200;
  const robotsIssues = [];
  let robotsInfo = { disallowAll: false, sitemapRefs: [] };
  if (!robotsOk) {
    robotsIssues.push({
      path: "/robots.txt",
      code: "robots_missing",
      level: "error",
      message: robotsFetch.error ? `robots.txt injoignable : ${robotsFetch.error}.` : `robots.txt absent (statut ${robotsFetch.status}).`,
    });
  } else {
    robotsInfo = parseRobots(robotsFetch.body);
    if (robotsInfo.disallowAll) {
      robotsIssues.push({
        path: "/robots.txt",
        code: "robots_disallow_all",
        level: "error",
        message: "robots.txt interdit tout le site (User-agent: * puis Disallow: /).",
      });
    }
  }

  // 3. sitemap.xml (y compris sitemap index local)
  const sitemap = await loadLocalSitemap(baseUrl, base, robotsInfo, fetchOptions, remaining);

  // 4. Sans domaine déclaré, l'hôte unique du sitemap fait foi. Un domaine déclaré prime : canonical et sitemap partis ensemble vers un
  // autre domaine ne se valident pas l'un l'autre.
  if (!declaredHost && sitemap.inferredSiteHost) {
    allowedHosts.add(sitemap.inferredSiteHost);
    // Pages chargées avant que cet hôte soit connu : leur redirection vers lui se suit en local.
    for (const [index, { path, fetched }] of rawPages.entries()) {
      if (fetched.externalRedirect && allowedHosts.has(normalizeHost(new URL(fetched.redirectTarget).hostname))) {
        rawPages[index] = toEntry(path, await fetchPage(baseUrl, path, fetchOptions));
      }
    }
  }
  const siteHostKnown = allowedHosts.size > 0;
  if (declaredHost && sitemap.inferredSiteHost && sitemap.inferredSiteHost !== declaredHost) {
    sitemap.issues.push({
      path: "/sitemap.xml",
      code: "sitemap_other_host",
      level: "warn",
      message: `Le sitemap annonce « ${clip(sitemap.inferredSiteHost)} » et non le domaine attendu « ${declaredHost} ».`,
    });
  }

  const isAllowedUrlObj = (u) =>
    (u.protocol === "http:" || u.protocol === "https:") && (isLoopbackUrl(u) || allowedHosts.has(normalizeHost(u.hostname)));

  const toLocalPath = (rawHref, currentPath) => {
    try {
      const resolved = new URL(rawHref, new URL(currentPath, base));
      if (!isAllowedUrlObj(resolved)) return null;
      return resolved.pathname + resolved.search;
    } catch {
      return null;
    }
  };

  // Exclusions explicites du contrôle sitemap (ex. pages 404 attendues)
  const excludedFromSitemap = new Set(DEFAULT_SITEMAP_EXCLUDED_PATHS);
  for (const p of excludeFromSitemap ?? []) {
    const norm = normalizePage(p);
    if (norm) excludedFromSitemap.add(normalizePathKey(norm));
  }

  const linkProbeCache = new Map(
    (previous?.targets ?? [])
      .filter((t) => t.state !== "skipped" && (t.role === "link" || t.role === "probe"))
      .map((t) => [t.key, { status: t.status, error: t.error, redirectLoop: t.redirectLoop }]),
  );
  /** État de la cible d'un lien ({ status, error, redirectLoop }) ou null si le budget est épuisé. HEAD, confirmé par GET quand il ne fait pas foi. */
  const probeLink = async (localPath) => {
    const key = normalizePathKey(localPath);
    if (linkProbeCache.has(key)) return linkProbeCache.get(key);
    let fetched = pageCache.get(key)?.fetched ?? null;
    if (!fetched) {
      fetched = await fetchWithinBudget(localPath, { method: "HEAD" });
      if (fetched && (fetched.redirectLoop || (!fetched.error && ([404, 405, 410].includes(fetched.status) || fetched.status >= 500)))) {
        fetched = await fetchWithinBudget(localPath, { method: "GET", maxBytes: 1024 });
      }
    }
    if (!fetched) return null;
    // Une route locale qui renvoie vers une autre origine (espace client, prise de rendez-vous) est un lien qui fonctionne.
    const probe = { status: fetched.status, error: fetched.externalRedirect ? null : fetched.error, redirectLoop: fetched.redirectLoop };
    linkProbeCache.set(key, probe);
    return probe;
  };

  /** Cibles locales citées par une page ({ path, key }, sans doublon ni renvoi à elle-même). */
  const citedTargets = ({ path, fetched, analysis }) => {
    if (fetched.error || fetched.status !== 200 || !analysis) return { canonical: null, links: [], hreflangs: [] };
    const currentPath = fetched.finalPath ?? path;
    const own = [normalizePathKey(currentPath), normalizePathKey(path)];
    const collect = (hrefs) => {
      const seen = new Set(own);
      const found = [];
      for (const href of hrefs) {
        const localPath = toLocalPath(href, currentPath);
        const key = localPath && normalizePathKey(localPath);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        found.push({ path: localPath, key });
      }
      return found;
    };
    const isHreflangUrl = (href) => (href.startsWith("/") && !href.startsWith("//")) || isAbsoluteHttpUrl(href);
    return {
      canonical: collect(isAbsoluteHttpUrl(analysis.canonical) ? [analysis.canonical] : [])[0] ?? null,
      links: collect(analysis.links),
      hreflangs: collect(analysis.hreflangs.map((entry) => entry.href).filter(isHreflangUrl)),
    };
  };
  const citedByPage = new Map(rawPages.map((entry) => [entry.path, citedTargets(entry)]));

  // Cibles prioritaires d'abord, toutes pages confondues : les autres ne doivent pas consommer le budget avant elles.
  if (priorityKeys.size > 0) {
    const cited = new Map();
    for (const { canonical, links, hreflangs } of citedByPage.values()) {
      for (const link of links) if (!cited.has(link.key)) cited.set(link.key, { path: link.path, full: false });
      for (const target of canonical ? [canonical, ...hreflangs] : hreflangs) cited.set(target.key, { path: target.path, full: true });
    }
    await runWithConcurrency([...priorityKeys], PROBE_CONCURRENCY, async (key) => {
      const target = cited.get(key);
      if (target?.full) await getLocalPage(target.path);
      else {
        const probe = await probeLink(target?.path ?? key);
        if (!target) recordTarget("probe", null, key, probe);
      }
    });
  }

  // 5. Évaluation complète de chaque page sondée
  const pageResults = [];
  for (const { path, fetched, analysis } of rawPages) {
    const pageIssues = evaluatePage({
      path,
      status: fetched.status,
      analysis,
      error: fetched.error,
      emptyBody: fetched.body.trim() === "",
      contentType: fetched.contentType,
      xRobotsTag: fetched.xRobotsTag,
      allowedOrigins,
      allowedHosts,
      siteHostKnown,
    });

    /** `target` : cible visée (chemin normalisé), qui identifie l'anomalie dans la comparaison avant/après. */
    const addIssue = (code, level, message, target) => pageIssues.push({ path, code, level, message, ...(target ? { target } : {}) });

    const currentPath = fetched.finalPath ?? path;
    const currentKey = normalizePathKey(currentPath);
    const requestedKey = normalizePathKey(path);

    if (!fetched.error && fetched.status === 200) {
      const cited = citedByPage.get(path);

      // 5a. Cible locale de la canonical (si distincte de la page courante)
      if (cited.canonical) {
        const { path: canonLocal, key: targetKey } = cited.canonical;
        const target = await getLocalPage(canonLocal);
        const state = recordTarget("canonical", path, targetKey, target?.fetched);
        if (state === "broken") {
          addIssue("canonical_target_error", "error", `La cible canonical « ${clip(canonLocal)} » est inaccessible (${targetReason(target.fetched)}).`, targetKey);
        } else if (state === "unverified") {
          addIssue("canonical_target_unverified", "warn", `La cible canonical « ${clip(canonLocal)} » n'a pas pu être vérifiée (${targetReason(target.fetched)}).`, targetKey);
        } else if (state === "ok" && isNoindexPage(target)) {
          addIssue("canonical_target_noindex", "error", `La cible canonical « ${clip(canonLocal)} » interdit l'indexation (noindex).`, targetKey);
        }
      }

      const noindexPage = isNoindexPage({ fetched, analysis });

      // 5b. Présence dans le sitemap local : avertissement seulement (Google n'exige pas d'y figurer) ; sans objet pour une page noindex.
      if (sitemap.ok && sitemap.complete && !noindexPage && !excludedFromSitemap.has(requestedKey) && !excludedFromSitemap.has(currentKey)) {
        if (!sitemap.pathKeys.has(requestedKey) && !sitemap.pathKeys.has(currentKey)) {
          addIssue("sitemap_page_missing", "warn", `La page « ${path} » ne figure pas dans le sitemap local.`);
        }
      }

      // 5c. Liens internes sortants (concurrence bornée) : une anomalie par cible. Au-delà du plafond, seuls les liens déjà vérifiés comptent.
      const ordered = [...cited.links.filter((link) => priorityKeys.has(link.key)), ...cited.links.filter((link) => !priorityKeys.has(link.key))];
      const isKept = (link, index) => index < MAX_INTERNAL_LINKS_PER_PAGE || linkProbeCache.has(link.key);
      const kept = ordered.filter(isKept);
      const dropped = ordered.filter((link, index) => !isKept(link, index));
      const probes = [];
      await runWithConcurrency(kept, PROBE_CONCURRENCY, async (link, index) => {
        probes[index] = await probeLink(link.path);
      });
      kept.forEach((link, index) => {
        const probe = probes[index];
        const state = recordTarget("link", path, link.key, probe);
        if (state === "broken") addIssue("internal_link_broken", "error", `Lien interne cassé : ${clip(link.path)} (${targetReason(probe)}).`, link.key);
        else if (state === "unverified") {
          addIssue("internal_link_unverified", "warn", `Lien interne non vérifié : ${clip(link.path)} (${targetReason(probe)}).`, link.key);
        }
      });
      for (const link of dropped) recordTarget("link", path, link.key, null);
      if (dropped.length > 0) {
        addIssue("internal_links_truncated", "warn", `${ordered.length} liens internes sur la page : ${dropped.length} non vérifié(s) (${MAX_INTERNAL_LINKS_PER_PAGE} au plus par relevé).`);
      }

      // 5d. Cibles hreflang locales (max 10/page) : HTTP 200, non-noindex (meta + X-Robots-Tag), lien retour réciproque
      if (cited.hreflangs.length > 0) {
        const localTargets = cited.hreflangs.slice(0, MAX_HREFLANG_TARGETS);
        const hreflangPages = [];
        await runWithConcurrency(localTargets, PROBE_CONCURRENCY, async (local, index) => {
          hreflangPages[index] = await getLocalPage(local.path);
        });
        localTargets.forEach((local, index) => {
          const target = hreflangPages[index];
          const state = recordTarget("hreflang", path, local.key, target?.fetched);
          if (!target) return;
          if (state === "broken") {
            addIssue("hreflang_target_error", "error", `Cible hreflang en erreur : ${clip(local.path)} (${targetReason(target.fetched)}).`, local.key);
            return;
          }
          if (state === "unverified") {
            addIssue("hreflang_target_unverified", "warn", `Cible hreflang non vérifiée : ${clip(local.path)} (${targetReason(target.fetched)}).`, local.key);
            return;
          }
          if (isNoindexPage(target)) addIssue("hreflang_target_noindex", "error", `Cible hreflang en noindex : ${clip(local.path)}.`, local.key);
          // Une page noindex hérite souvent des hreflang du gabarit (ceux de l'accueil) : aucune réciprocité à en attendre.
          if (noindexPage) return;
          const targetCurrentPath = target.fetched.finalPath ?? local.path;
          const hasReturn = (target.analysis?.hreflangs ?? []).some((back) => {
            const backLocal = toLocalPath(back.href, targetCurrentPath);
            if (!backLocal) return false;
            const backKey = normalizePathKey(backLocal);
            return backKey === currentKey || backKey === requestedKey;
          });
          if (!hasReturn) addIssue("hreflang_no_return", "error", `Lien retour hreflang réciproque absent depuis : ${clip(local.path)}.`, local.key);
        });
      }
    }

    pageResults.push({
      path,
      url: fetched.url,
      status: fetched.status,
      xRobotsTag: fetched.xRobotsTag,
      error: fetched.error,
      timedOut: fetched.timedOut,
      analysis,
      issues: pageIssues,
    });
    issues.push(...pageIssues);
  }

  if (skippedTargets.size > 0) {
    issues.push({
      path: "*",
      code: "probe_budget_exceeded",
      level: "warn",
      message: `Temps accordé au test épuisé (${Math.round(budgetMs / 1000)} s) : ${skippedTargets.size} lien(s) ou cible(s) non vérifié(s).`,
    });
  }
  issues.push(...robotsIssues);
  issues.push(...sitemap.issues);

  return {
    baseUrl,
    pages: pageResults,
    robots: {
      status: robotsFetch.status,
      ok: robotsOk,
      disallowAll: robotsInfo.disallowAll,
      sitemapRefs: robotsInfo.sitemapRefs,
      issues: robotsIssues,
    },
    sitemap: { status: sitemap.status, ok: sitemap.ok, urlCount: sitemap.urlCount, issues: sitemap.issues },
    issues,
    targets: [...targets.values()],
    errors: issues.filter((i) => i.level === "error").length,
    warnings: issues.filter((i) => i.level === "warn").length,
  };
}

// ---------------------------------------------------------------------------------------------
// Comparaison de deux relevés (pure)
// ---------------------------------------------------------------------------------------------

/**
 * Anomalies qui décrivent l'état d'une cible, et non de la page qui la cite : la même cible vue depuis une autre page (menu, pied de page)
 * n'est pas une nouvelle anomalie. La canonical n'en fait pas partie : c'est la page qui choisit la sienne.
 */
const SITE_WIDE_TARGET_CODES = new Set([
  "internal_link_broken",
  "internal_link_unverified",
  "target_server_error",
  "hreflang_target_error",
  "hreflang_target_unverified",
  "hreflang_target_noindex",
]);

/** Vérifications non faites : toujours annoncées, même si la référence est dans le même cas. */
const UNCHECKED_CODES = new Set(["probe_budget_exceeded", "internal_links_truncated"]);

/** Cible non vérifiable sur la branche, à comparer à sa réponse sur la référence. */
const UNVERIFIED_TARGET_CODES = new Set(["internal_link_unverified", "canonical_target_unverified", "hreflang_target_unverified"]);

const isServerError = (status) => status !== null && status !== undefined && status >= 500;

/**
 * Cibles de la branche dont l'état doit être connu sur la référence pour être jugées : celles en erreur, celles en 5xx (une page qui
 * y répond 200 a été cassée par la PR), puis celles que la branche n'a pas eu le temps de vérifier (second passage). À passer en `priorityTargets` au relevé de la référence.
 */
export function targetsToRecheck(branch) {
  const withTarget = (branch?.issues ?? []).filter((i) => i.target);
  const serverErrors = new Set((branch?.targets ?? []).filter((t) => isServerError(t.status)).map((t) => t.key));
  const errors = withTarget.filter((i) => i.level === "error");
  const unverified = withTarget.filter((i) => UNVERIFIED_TARGET_CODES.has(i.code) && serverErrors.has(i.target));
  const skipped = (branch?.targets ?? []).filter((t) => t.state === "skipped");
  return [...new Set([...errors.map((i) => i.target), ...unverified.map((i) => i.target), ...skipped.map((t) => t.key)])];
}

/** Identité d'une anomalie : code et cible sur tout le site, ou page, code et cible éventuelle. */
const issueKey = (issue) => `${SITE_WIDE_TARGET_CODES.has(issue.code) ? "*" : issue.path}|${issue.code}|${issue.target ?? ""}`;

/** Anomalies dues à un noindex posé par la prévisualisation elle-même, par nature du noindex. */
const PREVIEW_NOINDEX_CODES = {
  noindex: ["noindex"],
  noindex_header: ["noindex_header", "canonical_target_noindex", "hreflang_target_noindex"],
};

/**
 * Codes à ne pas reprocher à une page neuve : si TOUTES les pages de la référence sont déjà en noindex, c'est l'environnement de
 * prévisualisation qui l'impose, pas la PR.
 */
function previewNoindexCodes(base) {
  const answered = (base.pages ?? []).filter((p) => p.status === 200);
  const codes = new Set();
  if (answered.length === 0) return codes;
  for (const [code, implied] of Object.entries(PREVIEW_NOINDEX_CODES)) {
    if (answered.every((p) => (p.issues ?? []).some((i) => i.code === code))) implied.forEach((c) => codes.add(c));
  }
  return codes;
}

/** Échec qui tient souvent à la prévisualisation (base absente, lenteur) : 5xx ou délai dépassé, l'un pouvant tourner à l'autre. */
const isUnavailable = (page) => page?.timedOut === true || (!page?.error && isServerError(page?.status));

/**
 * Une page en erreur HTTP n'est « déjà » en erreur que si la référence rend le même statut et si la page y existe (ni 404 ni 410), ou si
 * elle est indisponible des deux côtés.
 */
function isSameHttpError(before, after) {
  if (isUnavailable(before) && isUnavailable(after)) return true;
  if (before?.status !== after?.status) return false;
  return (before.status !== 404 && before.status !== 410) || ERROR_PAGE_PATHS.has(normalizePathKey(before.path));
}

/**
 * Anomalies que seule la comparaison révèle : cible en 5xx alors que la référence y répond, contenu d'une page effondré. À l'inverse, une
 * cible citée par la référence, mais que celle-ci n'a pas eu le temps de vérifier, était peut-être déjà cassée : avertissement.
 */
function regressions(base, branch) {
  const okOnBase = new Set((base.targets ?? []).filter((t) => t.state === "ok").map((t) => t.key));
  for (const p of base.pages ?? []) if (p.status === 200 && !p.error) okOnBase.add(normalizePathKey(p.path));
  // Une page sondée en erreur est déjà signalée par http_status.
  const probed = new Set((branch.pages ?? []).map((p) => normalizePathKey(p.path)));
  const status = new Map((branch.targets ?? []).filter((t) => isServerError(t.status) && !t.error).map((t) => [t.key, t.status]));
  const isBrokenByBranch = (i) => UNVERIFIED_TARGET_CODES.has(i.code) && status.has(i.target) && okOnBase.has(i.target) && !probed.has(i.target);
  const checkedOnBase = new Set((base.targets ?? []).filter((t) => t.state !== "skipped").map((t) => t.key));
  const unknownOnBase = new Set((base.targets ?? []).filter((t) => t.role !== "probe" && !checkedOnBase.has(t.key)).map((t) => t.key));
  const issues = (branch.issues ?? []).map((i) => {
    if (i.level === "error" && unknownOnBase.has(i.target)) return { ...i, level: "warn", message: `${i.message} Déjà citée par la branche par défaut, où elle n'a pas pu être vérifiée.` };
    return isBrokenByBranch(i)
      ? { path: i.path, code: "target_server_error", level: "error", message: `Page en erreur : ${clip(i.target)} répond HTTP ${status.get(i.target)} alors qu'elle répond 200 sur la branche par défaut.`, target: i.target }
      : i;
  });

  const basePages = new Map((base.pages ?? []).map((p) => [p.path, p]));
  for (const page of branch.pages ?? []) {
    const before = basePages.get(page.path)?.analysis?.textLength ?? 0;
    const after = page.analysis?.textLength;
    if (after === undefined || before < TEXT_COLLAPSE.minBaseChars || after >= before * TEXT_COLLAPSE.minRatio) continue;
    issues.push({ path: page.path, code: "content_collapsed", level: "error", message: `Contenu de la page effondré : ${after} caractères de texte au lieu de ${before} sur la branche par défaut.` });
  }
  return issues;
}

/**
 * Compare le relevé de la branche à celui de la référence. `uncheckedNew` : cibles absentes de la référence que le relevé n'a pas eu le
 * temps de vérifier ; tant qu'il en reste, le contrôle est incomplet. `uncheckedKnown` : les autres (avertissement seulement).
 * @param {object|null} base relevé de référence (null : pas de référence, tout est réputé nouveau)
 * @param {object} branch relevé de la branche
 */
export function compareSmoke(base, branch) {
  const skipped = (branch?.targets ?? []).filter((t) => t.state === "skipped" && t.role !== "probe");
  const known = new Set((base?.targets ?? []).map(targetId));
  const uncheckedNew = [...new Set(skipped.filter((t) => !known.has(targetId(t))).map((t) => t.key))];
  const uncheckedKnown = [...new Set(skipped.map((t) => t.key))].filter((key) => !uncheckedNew.includes(key));
  // Celles que la référence a vues répondre d'abord : ce sont elles que la PR a pu casser.
  const okOnBase = new Set((base?.targets ?? []).filter((t) => t.state === "ok").map((t) => t.key));
  uncheckedKnown.sort((a, b) => okOnBase.has(b) - okOnBase.has(a));
  if (!base) {
    return { hasBaseline: false, newIssues: [...(branch?.issues ?? [])], existingIssues: [], fixedIssues: [], changes: [], uncheckedNew, uncheckedKnown };
  }

  const branchIssues = regressions(base, branch ?? {});
  const baseKeys = new Set((base.issues ?? []).map(issueKey));
  const branchKeys = new Set(branchIssues.map(issueKey));
  const basePages = new Map((base.pages ?? []).map((p) => [p.path, p]));
  const branchPages = new Map((branch?.pages ?? []).map((p) => [p.path, p]));
  const previewCodes = previewNoindexCodes(base);
  const isExisting = (i) => {
    if (UNCHECKED_CODES.has(i.code)) return false;
    if (i.code === "http_status") return isSameHttpError(basePages.get(i.path), branchPages.get(i.path));
    // Pas de comparaison des statuts ici : une réponse 200 peut s'interrompre en cours de corps.
    if (i.code === "fetch_error" && isUnavailable(basePages.get(i.path)) && isUnavailable(branchPages.get(i.path))) return true;
    return baseKeys.has(issueKey(i)) || (previewCodes.has(i.code) && basePages.get(i.path)?.status !== 200);
  };
  const newIssues = branchIssues.filter((i) => !isExisting(i));
  const existingIssues = branchIssues.filter(isExisting);
  const uncheckedKeys = new Set(skipped.map((t) => t.key));
  const fixedIssues = (base.issues ?? []).filter((i) => !branchKeys.has(issueKey(i)) && !UNCHECKED_CODES.has(i.code) && !uncheckedKeys.has(i.target));

  const changes = [];
  for (const page of branch?.pages ?? []) {
    const before = basePages.get(page.path);
    if (!before) continue;
    if (before.status !== page.status) changes.push({ path: page.path, field: "status", before: before.status, after: page.status });
    if ((before.xRobotsTag ?? null) !== (page.xRobotsTag ?? null)) {
      changes.push({ path: page.path, field: "xRobotsTag", before: before.xRobotsTag ?? null, after: page.xRobotsTag ?? null });
    }
    if (before.analysis && page.analysis) {
      for (const field of ["title", "description", "h1Count", "canonical", "noindex"]) {
        if (before.analysis[field] !== page.analysis[field]) {
          changes.push({ path: page.path, field, before: before.analysis[field], after: page.analysis[field] });
        }
      }
    }
  }

  return { hasBaseline: true, newIssues, existingIssues, fixedIssues, changes, uncheckedNew, uncheckedKnown };
}

/**
 * Regroupe, pour l'affichage, les anomalies de même code et même cible relevées sur plusieurs pages (lien cassé du pied de page).
 * @returns {{ path: string, others: number, level: string, message: string }[]}
 */
export function groupIssues(issues) {
  const groups = new Map();
  for (const i of issues) {
    const key = i.target && SITE_WIDE_TARGET_CODES.has(i.code) ? issueKey(i) : `${i.path}|${i.code}|${i.target ?? ""}|${i.message}`;
    const seen = groups.get(key);
    if (seen) seen.others += 1;
    else groups.set(key, { path: i.path, others: 0, level: i.level, message: i.message });
  }
  return [...groups.values()];
}

// ---------------------------------------------------------------------------------------------
// Déduction des pages à sonder depuis les fichiers modifiés (pure)
// ---------------------------------------------------------------------------------------------

const OUTPUT_DIRS = new Set(["public", "dist", "out", "build", "_site"]);
const SAFE_SEGMENT = /^[\p{L}\p{N}._~-]+$/u;

const isSafeSegments = (segments) => segments.every((s) => s !== "." && s !== ".." && SAFE_SEGMENT.test(s));

/** Convertit des segments de route Next/Astro en chemin ; null si non déductible. */
function routeFromSegments(segments) {
  const kept = [];
  for (const seg of segments) {
    if (/^\([^()]*\)$/.test(seg)) continue; // groupe de routes Next : n'apparaît pas dans l'URL
    if (/[[\]@()]/.test(seg) || seg.startsWith("_")) return null; // dynamique, slot, intercepté, privé
    kept.push(seg);
  }
  if (!isSafeSegments(kept)) return null;
  return `/${kept.join("/")}`;
}

function deducePage(file) {
  const normalized = String(file).replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "");
  if (normalized === "" || normalized.includes("//")) return null;
  const segments = normalized.split("/");
  if (segments.some((s) => s === "node_modules" || (s.startsWith(".") && s !== "." && s !== ".."))) return null;
  const last = segments[segments.length - 1];
  if (/\.(test|spec)\./.test(last)) return null;

  // Pages HTML statiques
  if (/\.html?$/i.test(last)) {
    const dirs = segments.slice(0, -1);
    if (dirs.length > 0 && OUTPUT_DIRS.has(dirs[0])) dirs.shift();
    const parts = [...dirs, last];
    if (!isSafeSegments(parts)) return null;
    if (/^index\.html?$/i.test(last)) return dirs.length === 0 ? "/" : `/${dirs.join("/")}/`;
    return `/${parts.join("/")}`;
  }

  // Next.js, routeur « app »
  const app = /^(?:src\/)?app\/(.*)$/.exec(normalized);
  if (app) {
    const rest = app[1].split("/");
    if (!/^page\.(tsx|jsx|js|ts|mdx)$/.test(rest[rest.length - 1])) return null;
    return routeFromSegments(rest.slice(0, -1));
  }

  // Astro (src/pages) puis Next.js, routeur « pages »
  const astro = /^src\/pages\/(.*)\.(astro|md|mdx)$/.exec(normalized);
  const next = /^(?:src\/)?pages\/(.*)\.(tsx|jsx|js|ts|mdx)$/.exec(normalized);
  const match = astro ?? next;
  if (match) {
    const rest = match[1].split("/");
    if (rest[0] === "api") return null;
    if (rest[rest.length - 1] === "index") rest.pop();
    return routeFromSegments(rest);
  }

  return null; // contenus (content, posts, blog), styles, composants, configuration : non déductibles
}

/**
 * Déduit les chemins de pages du site à partir des fichiers modifiés. Le résultat est trié, sans doublon,
 * sans « / » (l'appelant l'ajoute) et ne contient que des chemins sûrs.
 * @param {string[]} changedFiles
 * @param {{ max?: number }} [options]
 */
export function deducePages(changedFiles, { max = 15 } = {}) {
  const found = new Set();
  for (const file of changedFiles ?? []) {
    const page = deducePage(file);
    if (page && page !== "/" && !page.includes("..") && !page.includes("//")) found.add(page);
  }
  return [...found].sort().slice(0, max);
}
