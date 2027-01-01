/**
 * Test de fumée SEO d'un site servi en local : sonde quelques pages, robots.txt et sitemap.xml,
 * relève les anomalies (titre, description, H1, canonical, noindex meta + X-Robots-Tag, présence
 * dans le sitemap, liens internes sortants, hreflang, statut HTTP) et compare deux relevés
 * (référence vs branche d'intégration).
 *
 * Règle de jugement des liens et des cibles (canonical, hreflang) : une erreur exige une preuve (404/410, noindex lu dans la page). Ce que
 * la prévisualisation ne permet pas de vérifier (5xx d'une page qui lit une base absente, délai, réseau, budget épuisé) est un avertissement.
 *
 * Garde-fou : l'outil ne sonde QUE la boucle locale (127.0.0.1, localhost, [::1]) — jamais un site distant.
 * Node >= 20, aucune dépendance. Tout est pur (analyse, évaluation, comparaison) sauf fetchPage / runSmoke.
 */

/** Seuils de longueur (en caractères) en dessous / au-dessus desquels on signale un avertissement. */
export const LIMITS = { titleMin: 20, titleMax: 60, descMin: 70, descMax: 160 };

export const MAX_INTERNAL_LINKS_PER_PAGE = 50;
export const MAX_HREFLANG_TARGETS = 10;

const MAX_PAGES = 20;
const MAX_REDIRECTS = 3;
const PROBE_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 8000;
/** Durée totale accordée aux vérifications secondaires (liens, cibles canonical et hreflang, sitemaps enfants), pages comprises. */
export const DEFAULT_BUDGET_MS = 180_000;
/** Liens déjà signalés ailleurs, revérifiés en priorité et hors budget (voir `priorityTargets`). */
export const MAX_PRIORITY_TARGETS = 50;
const MAX_SITEMAP_CHILDREN = 20;
const MAX_SITEMAP_DEPTH = 3;
const MAX_SITEMAP_URLS = 50_000;
const DEFAULT_SITEMAP_EXCLUDED_PATHS = new Set(["/404", "/404.html"]);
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

/** Retire commentaires, <script> et <style> (y compris non fermés : coupés jusqu'à la fin). */
function stripNonContent(html) {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, " ")
    .replace(/<style\b[\s\S]*?(?:<\/style\s*>|$)/gi, " ");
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
 * vers un autre hôte ne peut pas être jugée (avertissement).
 * @param {{ path: string, status?: number|null, analysis?: object|null, error?: string|null, xRobotsTag?: string|null, allowedOrigins?: Set<string>|null, allowedHosts?: Set<string>|null, siteHostKnown?: boolean }} page
 */
export function evaluatePage({ path, status, analysis, error, xRobotsTag = null, allowedOrigins = null, allowedHosts = null, siteHostKnown = true }) {
  const issue = (code, level, message) => ({ path, code, level, message });

  if (error) return [issue("fetch_error", "error", `Page injoignable : ${error}.`)];
  if (status !== 200) return [issue("http_status", "error", `Statut HTTP ${status ?? "inconnu"} au lieu de 200.`)];

  const issues = [];

  if (hasXRobotsNoindex(xRobotsTag)) {
    issues.push(issue("noindex_header", "error", "La page est en noindex (en-tête HTTP X-Robots-Tag)."));
  }

  if (!analysis) return issues;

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
    issues.push(issue("canonical_invalid", "error", `Canonical « ${analysis.canonical} » : une URL absolue http(s) est attendue.`));
  } else if (!isAllowedCanonicalOrigin(analysis.canonical, allowedOrigins, allowedHosts)) {
    issues.push(
      siteHostKnown
        ? issue("canonical_out_of_origin", "error", `Canonical hors origine : « ${analysis.canonical} ».`)
        : issue("canonical_origin_unverified", "warn", `Canonical « ${analysis.canonical} » non vérifiée : le domaine public du site n'est pas connu.`),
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
          `Code(s) hreflang invalide(s) : ${invalidCodes.slice(0, 5).join(", ")}.`,
        ),
      );
    }
    if (duplicateCodes.size > 0) {
      issues.push(
        issue(
          "hreflang_duplicate",
          "error",
          `Code(s) hreflang en double : ${[...duplicateCodes].slice(0, 5).join(", ")}.`,
        ),
      );
    }
    if (invalidUrls.length > 0) {
      issues.push(
        issue(
          "hreflang_invalid_url",
          "error",
          `URL(s) hreflang invalide(s) : ${invalidUrls.slice(0, 5).join(", ")}.`,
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
 * Les redirections sont suivies à la main (3 au plus), seulement vers la même origine ; une redirection vers une autre origine
 * n'est pas suivie (`error` renseigné et `externalRedirect: true`).
 */
export async function fetchPage(baseUrl, path, { timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = 2_000_000, fetchImpl = fetch, method = "GET" } = {}) {
  const base = assertLoopback(baseUrl);
  const result = { path, url: null, status: null, contentType: null, xRobotsTag: null, body: "", finalPath: null, externalRedirect: false, error: null };

  let current;
  try {
    current = new URL(path, base);
  } catch {
    return { ...result, error: `chemin invalide : ${path}` };
  }
  result.url = current.href;
  if (current.origin !== base.origin) return { ...result, error: "chemin hors origine" };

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
        if (hops >= MAX_REDIRECTS) return { ...result, error: "trop de redirections" };
        let next;
        try {
          next = new URL(res.headers.get("location"), current);
        } catch {
          return { ...result, error: "redirection vers une adresse invalide" };
        }
        if (next.origin !== base.origin) return { ...result, externalRedirect: true, error: "redirection hors origine" };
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
    return { ...result, error: message };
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
 * Verdict sur la cible d'un lien, d'une canonical ou d'un hreflang : « ok », « broken » (404/410 : la page n'existe pas) ou
 * « unverified » (5xx, accès refusé, délai, réseau : la prévisualisation, sans base ni secret, ne prouve rien).
 */
export function classifyTarget({ status = null, error = null }) {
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

/**
 * Sonde les pages, robots.txt et sitemap.xml d'un site local, vérifie X-Robots-Tag, canonical,
 * présence dans le sitemap, liens internes sortants et hreflang.
 *
 * - `siteOrigin` : adresse publique du site ; sans elle, l'hôte est déduit du sitemap s'il est unique.
 * - `budgetMs` : durée totale accordée, au-delà de laquelle les vérifications restantes sont abandonnées (un avertissement).
 * - `priorityTargets` : cibles (`issue.target`) à vérifier d'abord, hors budget et avant le plafond de liens par page, si une page
 *   sondée y renvoie. Sert à la référence : ce que la branche a trouvé cassé doit y être réellement vérifié.
 * @param {{ baseUrl: string, pages?: string[], excludeFromSitemap?: string[], siteOrigin?: string|null, priorityTargets?: string[], budgetMs?: number, timeoutMs?: number, fetchImpl?: typeof fetch }} options
 */
export async function runSmoke({
  baseUrl,
  pages = ["/"],
  excludeFromSitemap = [],
  siteOrigin = null,
  priorityTargets = [],
  budgetMs = DEFAULT_BUDGET_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl,
} = {}) {
  const base = assertLoopback(baseUrl);
  const fetchOptions = { timeoutMs };
  if (fetchImpl !== undefined) fetchOptions.fetchImpl = fetchImpl;

  const deadline = Date.now() + budgetMs;
  const remaining = () => deadline - Date.now();
  const priorityKeys = new Set(priorityTargets.slice(0, MAX_PRIORITY_TARGETS));
  const skippedTargets = new Set();
  /** Vérification secondaire : bornée par le temps restant ; null (et comptée) si le budget est épuisé. */
  const fetchWithinBudget = async (localPath, options = {}) => {
    const key = normalizePathKey(localPath);
    if (priorityKeys.has(key)) return fetchPage(baseUrl, localPath, { ...fetchOptions, ...options });
    const left = remaining();
    const fetched = left > 0 ? await fetchPage(baseUrl, localPath, { ...fetchOptions, ...options, timeoutMs: Math.min(timeoutMs, left) }) : null;
    if (fetched && !(fetched.error && remaining() <= 0)) return fetched;
    skippedTargets.add(key);
    return null;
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
  const rawPages = [];
  for (const path of probed) {
    const fetched = await fetchPage(baseUrl, path, fetchOptions);
    const isHtml = !fetched.error && fetched.status === 200 && looksLikeHtml(fetched);
    const analysis = isHtml ? analyzeHtml(fetched.body) : null;
    const entry = { path, fetched, analysis };
    rawPages.push(entry);
    pageCache.set(normalizePathKey(path), entry);
    if (fetched.finalPath) pageCache.set(normalizePathKey(fetched.finalPath), entry);
  }

  const getLocalPage = async (localPath) => {
    const key = normalizePathKey(localPath);
    if (pageCache.has(key)) return pageCache.get(key);
    const fetched = await fetchWithinBudget(localPath);
    if (!fetched) return null;
    const isHtml = !fetched.error && fetched.status === 200 && looksLikeHtml(fetched);
    const analysis = isHtml ? analyzeHtml(fetched.body) : null;
    const entry = { path: localPath, fetched, analysis };
    pageCache.set(key, entry);
    if (fetched.finalPath) pageCache.set(normalizePathKey(fetched.finalPath), entry);
    return entry;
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

  // 4. Hôtes du site : boucle locale, domaine public déclaré, hôte unique du sitemap.
  const allowedOrigins = new Set([base.origin]);
  const allowedHosts = new Set();
  const declaredOrigin = parseSiteOrigin(siteOrigin);
  const declaredHost = declaredOrigin ? normalizeHost(declaredOrigin.hostname) : null;
  if (declaredHost) allowedHosts.add(declaredHost);
  if (sitemap.inferredSiteHost) allowedHosts.add(sitemap.inferredSiteHost);
  const siteHostKnown = allowedHosts.size > 0;
  if (declaredHost && sitemap.inferredSiteHost && sitemap.inferredSiteHost !== declaredHost) {
    sitemap.issues.push({
      path: "/sitemap.xml",
      code: "sitemap_other_host",
      level: "warn",
      message: `Le sitemap annonce « ${sitemap.inferredSiteHost} » et non le domaine attendu « ${declaredHost} ».`,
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

  const linkProbeCache = new Map();
  /** État de la cible d'un lien ({ status, error }) ou null si le budget est épuisé. HEAD, confirmé par GET quand il ne fait pas foi. */
  const probeLink = async (localPath) => {
    const key = normalizePathKey(localPath);
    if (linkProbeCache.has(key)) return linkProbeCache.get(key);
    let fetched = pageCache.get(key)?.fetched ?? null;
    if (!fetched) {
      fetched = await fetchWithinBudget(localPath, { method: "HEAD" });
      if (fetched && !fetched.error && [404, 405, 410, 501].includes(fetched.status)) {
        fetched = await fetchWithinBudget(localPath, { method: "GET", maxBytes: 1024 });
      }
    }
    if (!fetched) return null;
    // Une route locale qui renvoie vers une autre origine (espace client, prise de rendez-vous) est un lien qui fonctionne.
    const probe = { status: fetched.status, error: fetched.externalRedirect ? null : fetched.error };
    linkProbeCache.set(key, probe);
    return probe;
  };

  // 5. Évaluation complète de chaque page sondée
  const pageResults = [];
  for (const { path, fetched, analysis } of rawPages) {
    const pageIssues = evaluatePage({
      path,
      status: fetched.status,
      analysis,
      error: fetched.error,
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
      // 5a. Cible locale de la canonical (si distincte de la page courante)
      if (analysis?.canonical && isAbsoluteHttpUrl(analysis.canonical) && isAllowedCanonicalOrigin(analysis.canonical, allowedOrigins, allowedHosts)) {
        const canonLocal = toLocalPath(analysis.canonical, currentPath);
        if (canonLocal && normalizePathKey(canonLocal) !== currentKey && normalizePathKey(canonLocal) !== requestedKey) {
          const target = await getLocalPage(canonLocal);
          const state = target && classifyTarget(target.fetched);
          const targetKey = normalizePathKey(canonLocal);
          if (state === "broken") {
            addIssue("canonical_target_error", "error", `La cible canonical « ${canonLocal} » répond HTTP ${target.fetched.status} (200 attendu).`, targetKey);
          } else if (state === "unverified") {
            addIssue("canonical_target_unverified", "warn", `La cible canonical « ${canonLocal} » n'a pas pu être vérifiée (${targetReason(target.fetched)}).`, targetKey);
          } else if (state === "ok" && isNoindexPage(target)) {
            addIssue("canonical_target_noindex", "error", `La cible canonical « ${canonLocal} » interdit l'indexation (noindex).`, targetKey);
          }
        }
      }

      const noindexPage = isNoindexPage({ fetched, analysis });

      // 5b. Présence dans le sitemap local : avertissement seulement (Google n'exige pas d'y figurer) ; sans objet pour une page noindex.
      if (sitemap.ok && sitemap.complete && !noindexPage && !excludedFromSitemap.has(requestedKey) && !excludedFromSitemap.has(currentKey)) {
        if (!sitemap.pathKeys.has(requestedKey) && !sitemap.pathKeys.has(currentKey)) {
          addIssue("sitemap_page_missing", "warn", `La page « ${path} » ne figure pas dans le sitemap local.`);
        }
      }

      // 5c. Liens internes sortants (max 50/page, concurrence bornée) : une anomalie par cible
      if (analysis?.links?.length > 0) {
        const seenLinkKeys = new Set();
        const internalLinks = [];
        for (const rawHref of analysis.links) {
          const localLink = toLocalPath(rawHref, currentPath);
          if (!localLink) continue;
          const linkKey = normalizePathKey(localLink);
          if (linkKey === currentKey || linkKey === requestedKey) continue;
          if (seenLinkKeys.has(linkKey)) continue;
          seenLinkKeys.add(linkKey);
          internalLinks.push({ path: localLink, key: linkKey });
        }
        const isPriority = (link) => priorityKeys.has(link.key);
        const kept = [...internalLinks.filter(isPriority), ...internalLinks.filter((link) => !isPriority(link))].slice(0, MAX_INTERNAL_LINKS_PER_PAGE);
        const probes = [];
        await runWithConcurrency(kept, PROBE_CONCURRENCY, async (link, index) => {
          probes[index] = await probeLink(link.path);
        });
        kept.forEach((link, index) => {
          const probe = probes[index];
          const state = probe && classifyTarget(probe);
          if (state === "broken") addIssue("internal_link_broken", "error", `Lien interne cassé : ${link.path} (${targetReason(probe)}).`, link.key);
          else if (state === "unverified") {
            addIssue("internal_link_unverified", "warn", `Lien interne non vérifié : ${link.path} (${targetReason(probe)}).`, link.key);
          }
        });
      }

      // 5d. Cibles hreflang locales (max 10/page) : HTTP 200, non-noindex (meta + X-Robots-Tag), lien retour réciproque
      if (analysis?.hreflangs?.length > 0) {
        const seenTargets = new Set();
        const localTargets = [];
        for (const entry of analysis.hreflangs) {
          const rawHref = String(entry?.href ?? "").trim();
          const isRootRelative = rawHref.startsWith("/") && !rawHref.startsWith("//");
          if (!rawHref || (!isRootRelative && !isAbsoluteHttpUrl(rawHref))) continue;
          const targetPath = toLocalPath(rawHref, currentPath);
          if (!targetPath) continue;
          const targetKey = normalizePathKey(targetPath);
          if (targetKey === currentKey || targetKey === requestedKey) continue;
          if (seenTargets.has(targetKey)) continue;
          seenTargets.add(targetKey);
          localTargets.push({ path: targetPath, key: targetKey });
          if (localTargets.length >= MAX_HREFLANG_TARGETS) break;
        }

        const targets = [];
        await runWithConcurrency(localTargets, PROBE_CONCURRENCY, async (local, index) => {
          targets[index] = await getLocalPage(local.path);
        });
        localTargets.forEach((local, index) => {
          const target = targets[index];
          if (!target) return;
          const state = classifyTarget(target.fetched);
          if (state === "broken") {
            addIssue("hreflang_target_error", "error", `Cible hreflang en erreur : ${local.path} (${targetReason(target.fetched)}).`, local.key);
            return;
          }
          if (state === "unverified") {
            addIssue("hreflang_target_unverified", "warn", `Cible hreflang non vérifiée : ${local.path} (${targetReason(target.fetched)}).`, local.key);
            return;
          }
          if (isNoindexPage(target)) addIssue("hreflang_target_noindex", "error", `Cible hreflang en noindex : ${local.path}.`, local.key);
          // Une page noindex hérite souvent des hreflang du gabarit (ceux de l'accueil) : aucune réciprocité à en attendre.
          if (noindexPage) return;
          const targetCurrentPath = target.fetched.finalPath ?? local.path;
          const hasReturn = (target.analysis?.hreflangs ?? []).some((back) => {
            const backLocal = toLocalPath(back.href, targetCurrentPath);
            if (!backLocal) return false;
            const backKey = normalizePathKey(backLocal);
            return backKey === currentKey || backKey === requestedKey;
          });
          if (!hasReturn) addIssue("hreflang_no_return", "error", `Lien retour hreflang réciproque absent depuis : ${local.path}.`, local.key);
        });
      }
    }

    pageResults.push({
      path,
      url: fetched.url,
      status: fetched.status,
      xRobotsTag: fetched.xRobotsTag,
      error: fetched.error,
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
    errors: issues.filter((i) => i.level === "error").length,
    warnings: issues.filter((i) => i.level === "warn").length,
  };
}

// ---------------------------------------------------------------------------------------------
// Comparaison de deux relevés (pure)
// ---------------------------------------------------------------------------------------------

/**
 * Anomalies qui décrivent l'état d'une cible, et non de la page qui la cite : la même cible vue depuis une autre page (menu, pied de page)
 * n'est pas une nouvelle anomalie.
 */
const SITE_WIDE_TARGET_CODES = new Set([
  "internal_link_broken",
  "internal_link_unverified",
  "canonical_target_error",
  "canonical_target_unverified",
  "canonical_target_noindex",
  "hreflang_target_error",
  "hreflang_target_unverified",
  "hreflang_target_noindex",
]);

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

/**
 * Compare le relevé de la branche à celui de la référence.
 * @param {object|null} base relevé de référence (null : pas de référence)
 * @param {object} branch relevé de la branche
 */
export function compareSmoke(base, branch) {
  const branchIssues = branch?.issues ?? [];
  if (!base) {
    return { hasBaseline: false, newIssues: [...branchIssues], existingIssues: [], fixedIssues: [], changes: [] };
  }

  const baseKeys = new Set((base.issues ?? []).map(issueKey));
  const branchKeys = new Set(branchIssues.map(issueKey));
  const basePages = new Map((base.pages ?? []).map((p) => [p.path, p]));
  const previewCodes = previewNoindexCodes(base);
  const isExisting = (i) => baseKeys.has(issueKey(i)) || (previewCodes.has(i.code) && basePages.get(i.path)?.status !== 200);
  const newIssues = branchIssues.filter((i) => !isExisting(i));
  const existingIssues = branchIssues.filter(isExisting);
  const fixedIssues = (base.issues ?? []).filter((i) => !branchKeys.has(issueKey(i)));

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

  return { hasBaseline: true, newIssues, existingIssues, fixedIssues, changes };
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
