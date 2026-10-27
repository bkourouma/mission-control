/**
 * Test de fumée SEO d'un site servi en local : sonde quelques pages, robots.txt et sitemap.xml,
 * relève les anomalies (titre, description, H1, canonical, noindex, statut HTTP) et compare deux relevés
 * (référence vs branche d'intégration).
 *
 * Garde-fou : l'outil ne sonde QUE la boucle locale (127.0.0.1, localhost, [::1]) — jamais un site distant.
 * Node >= 20, aucune dépendance. Tout est pur (analyse, évaluation, comparaison) sauf fetchPage / runSmoke.
 */

/** Seuils de longueur (en caractères) en dessous / au-dessus desquels on signale un avertissement. */
export const LIMITS = { titleMin: 20, titleMax: 60, descMin: 70, descMax: 160 };

const MAX_PAGES = 20;
const MAX_REDIRECTS = 3;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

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
  for (const link of findTags(source, "link")) {
    const rels = (link.rel ?? "").toLowerCase().split(/\s+/);
    if (rels.includes("canonical") && link.href !== undefined && link.href.trim() !== "") {
      canonical = link.href.trim();
      break;
    }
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
  };
}

// ---------------------------------------------------------------------------------------------
// Évaluation d'une page (pure)
// ---------------------------------------------------------------------------------------------

function isAbsoluteHttpUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
  } catch {
    return false;
  }
}

/**
 * Transforme le relevé d'une page en anomalies. Si la page n'a pas répondu 200 (ou a échoué),
 * seule l'anomalie réseau / statut est renvoyée.
 * @param {{ path: string, status?: number|null, analysis?: object|null, error?: string|null }} page
 */
export function evaluatePage({ path, status, analysis, error }) {
  const issue = (code, level, message) => ({ path, code, level, message });

  if (error) return [issue("fetch_error", "error", `Page injoignable : ${error}.`)];
  if (status !== 200) return [issue("http_status", "error", `Statut HTTP ${status ?? "inconnu"} au lieu de 200.`)];
  if (!analysis) return [];

  const issues = [];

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

  if (!analysis.canonical) issues.push(issue("canonical_missing", "warn", "Lien canonical absent."));
  else if (!isAbsoluteHttpUrl(analysis.canonical)) {
    issues.push(issue("canonical_invalid", "warn", `Canonical « ${analysis.canonical} » : une URL absolue http(s) est attendue.`));
  }

  if (analysis.noindex) issues.push(issue("noindex", "error", "La page est en noindex (meta robots ou googlebot)."));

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
 * Les redirections sont suivies à la main (3 au plus), seulement vers la même origine.
 */
export async function fetchPage(baseUrl, path, { timeoutMs = 8000, maxBytes = 2_000_000, fetchImpl = fetch } = {}) {
  const base = assertLoopback(baseUrl);
  const result = { path, url: null, status: null, contentType: null, body: "", finalPath: null, error: null };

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
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { accept: "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5" },
      });
      result.url = current.href;
      result.status = res.status;
      result.contentType = res.headers?.get?.("content-type") ?? null;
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
        if (next.origin !== base.origin) return { ...result, error: "redirection hors origine" };
        current = next;
        continue;
      }

      result.body = await readBody(res, maxBytes);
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

const looksLikeHtml = (page) =>
  /html/i.test(page.contentType ?? "") || (!page.contentType && /^\s*(<!doctype html|<html)/i.test(page.body));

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

/**
 * Sonde les pages, robots.txt et sitemap.xml d'un site local.
 * @param {{ baseUrl: string, pages?: string[], timeoutMs?: number, fetchImpl?: typeof fetch }} options
 */
export async function runSmoke({ baseUrl, pages = ["/"], timeoutMs, fetchImpl } = {}) {
  const base = assertLoopback(baseUrl);
  const fetchOptions = {};
  if (timeoutMs !== undefined) fetchOptions.timeoutMs = timeoutMs;
  if (fetchImpl !== undefined) fetchOptions.fetchImpl = fetchImpl;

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

  const pageResults = [];
  for (const path of probed) {
    const fetched = await fetchPage(baseUrl, path, fetchOptions);
    const isHtml = !fetched.error && fetched.status === 200 && looksLikeHtml(fetched);
    const analysis = isHtml ? analyzeHtml(fetched.body) : null;
    const pageIssues = evaluatePage({ path, status: fetched.status, analysis, error: fetched.error });
    pageResults.push({ path, url: fetched.url, status: fetched.status, error: fetched.error, analysis, issues: pageIssues });
    issues.push(...pageIssues);
  }

  // robots.txt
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
  issues.push(...robotsIssues);

  // sitemap.xml (sinon, les références « Sitemap: » de robots.txt qui visent la même origine)
  const candidates = ["/sitemap.xml"];
  for (const ref of robotsInfo.sitemapRefs) {
    try {
      const url = new URL(ref, base);
      if (url.origin === base.origin && url.pathname !== "/sitemap.xml") candidates.push(url.pathname + url.search);
    } catch {
      // référence illisible : ignorée
    }
  }
  let sitemapFetch = null;
  for (const candidate of candidates) {
    sitemapFetch = await fetchPage(baseUrl, candidate, fetchOptions);
    if (!sitemapFetch.error && sitemapFetch.status === 200) break;
  }
  const sitemapOk = !sitemapFetch.error && sitemapFetch.status === 200;
  const sitemapIssues = [];
  let urlCount = 0;
  if (!sitemapOk) {
    sitemapIssues.push({
      path: "/sitemap.xml",
      code: "sitemap_missing",
      level: "error",
      message: sitemapFetch.error
        ? `sitemap.xml injoignable : ${sitemapFetch.error}.`
        : `sitemap.xml absent (statut ${sitemapFetch.status}).`,
    });
  } else {
    for (const m of sitemapFetch.body.matchAll(/<loc\b[^>]*>\s*([\s\S]*?)\s*<\/loc>/gi)) {
      if (m[1].trim() !== "") urlCount += 1;
    }
    if (urlCount === 0) {
      sitemapIssues.push({ path: "/sitemap.xml", code: "sitemap_empty", level: "warn", message: "sitemap.xml ne contient aucune URL." });
    }
  }
  issues.push(...sitemapIssues);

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
    sitemap: { status: sitemapFetch.status, ok: sitemapOk, urlCount, issues: sitemapIssues },
    issues,
    errors: issues.filter((i) => i.level === "error").length,
    warnings: issues.filter((i) => i.level === "warn").length,
  };
}

// ---------------------------------------------------------------------------------------------
// Comparaison de deux relevés (pure)
// ---------------------------------------------------------------------------------------------

const issueKey = (issue) => `${issue.path}|${issue.code}`;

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
  const newIssues = branchIssues.filter((i) => !baseKeys.has(issueKey(i)));
  const existingIssues = branchIssues.filter((i) => baseKeys.has(issueKey(i)));
  const fixedIssues = (base.issues ?? []).filter((i) => !branchKeys.has(issueKey(i)));

  const changes = [];
  const basePages = new Map((base.pages ?? []).map((p) => [p.path, p]));
  for (const page of branch?.pages ?? []) {
    const before = basePages.get(page.path);
    if (!before) continue;
    if (before.status !== page.status) changes.push({ path: page.path, field: "status", before: before.status, after: page.status });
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
