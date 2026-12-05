/**
 * Client WordPress (API REST + mot de passe d'application). Crée et met à jour des BROUILLONS uniquement :
 * un article déjà publié n'est jamais modifié. Aucun journal (console) : les identifiants ne sortent jamais de ce module,
 * et aucun message d'erreur ne les contient.
 */
import { parseWpErrorBody, wpErrorFromResponse, type WpErrorAction } from "./errors";
import {
  WP_LIMITS,
  WordPressError,
  type WpConnectionTestResult,
  type WpHttpResponse,
  type WpPostPayload,
  type WpPostResult,
  type WpSeoFields,
  type WpSeoPlugin,
  type WpTerm,
  type WpTransport,
} from "./types";

export interface WpPostStatusInfo {
  id: number;
  status: string;
  link: string;
}

export interface WordPressClient {
  testConnection(): Promise<WpConnectionTestResult>;
  listCategories(): Promise<WpTerm[]>;
  listTags(): Promise<WpTerm[]>;
  findOrCreateTags(names: string[]): Promise<WpTerm[]>;
  createDraft(payload: WpPostPayload): Promise<WpPostResult>;
  getPostStatus(id: number): Promise<WpPostStatusInfo>;
  /** Vérifie que l'article est encore modifiable (brouillon ou en attente) ; sinon ALREADY_LIVE ou POST_GONE. */
  assertEditable(id: number): Promise<void>;
  updateDraft(id: number, payload: WpPostPayload): Promise<WpPostResult>;
  /** Extension de référencement du site (Yoast SEO ou Rank Math) d'après les espaces de noms de l'API REST, sinon `null`. */
  detectSeoPlugin(): Promise<WpSeoPlugin | null>;
  /**
   * Tente d'écrire le titre SEO et la méta-description de l'article dans l'extension. Vrai SEULEMENT si WordPress renvoie les
   * valeurs identiques ; faux si le site les ignore ou les refuse. Ne change jamais le statut de l'article.
   */
  writeSeoFields(id: number, plugin: WpSeoPlugin, fields: Partial<WpSeoFields>): Promise<boolean>;
}

export interface WordPressClientOptions {
  baseUrl: string;
  username: string;
  appPassword: string;
  transport: WpTransport;
}

export interface WordPressPublicationClient extends WordPressClient {
  assertCanPublish(): Promise<void>;
  getPublicationPost(id: number): Promise<{ id: number; status: string; link: string; title: string; content: string; excerpt: string }>;
  setPublicationStatus(id: number, status: "draft" | "publish"): Promise<WpPostStatusInfo>;
  verifyPublishedPage(url: string): Promise<void>;
}

const MAX_TERM_PAGES = 3;

/**
 * Clés de métadonnées SEO par extension.
 * Forme à confirmer au premier appel réel : Yoast et Rank Math n'exposent ces clés dans `meta` de l'API REST que si le site les a
 * enregistrées (`register_post_meta` avec `show_in_rest`) ; sinon l'API les ignore en silence (d'où la relecture de la réponse).
 */
const SEO_META_KEYS: Record<WpSeoPlugin, { title: string; description: string }> = {
  yoast: { title: "_yoast_wpseo_title", description: "_yoast_wpseo_metadesc" },
  rank_math: { title: "rank_math_title", description: "rank_math_description" },
};

/* ───────────── Utilitaires ───────────── */

function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return m;
        }
      }
      return m;
    }
    return named[e.toLowerCase()] ?? m;
  });
}

function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function isPosInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

function notWordPress(): WordPressError {
  return new WordPressError("NOT_WORDPRESS", "La réponse reçue n'est pas celle de WordPress : vérifiez l'adresse du site.");
}

function badResponse(): WordPressError {
  return new WordPressError("BAD_RESPONSE", "WordPress a renvoyé une réponse illisible ou inattendue.");
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw notWordPress();
  }
}

/* ───────────── Client ───────────── */

export function createWordPressClient(opts: WordPressClientOptions): WordPressPublicationClient {
  const baseUrl = opts.baseUrl.replace(/\/+$/, "");
  const authorization = `Basic ${Buffer.from(`${opts.username}:${opts.appPassword}`, "utf8").toString("base64")}`;
  const transport = opts.transport;
  let mode: "pretty" | "rest_route" = "pretty";

  function buildUrl(path: string, query: Record<string, string | number> | undefined, m: "pretty" | "rest_route"): string {
    const qs = query
      ? Object.entries(query)
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join("&")
      : "";
    // Un chemin qui commence par « / » est une route complète (racine, autre espace de noms) ; sinon c'est une route `wp/v2`.
    const route = path.startsWith("/") ? path : `/wp/v2/${path}`;
    if (m === "pretty") return `${baseUrl}/wp-json${route}${qs ? `?${qs}` : ""}`;
    return `${baseUrl}/?rest_route=${route}${qs ? `&${qs}` : ""}`;
  }

  async function rawSend(
    method: "GET" | "POST",
    path: string,
    query: Record<string, string | number> | undefined,
    body: unknown,
    m: "pretty" | "rest_route",
  ): Promise<WpHttpResponse> {
    const headers: Record<string, string> = { Authorization: authorization, Accept: "application/json" };
    if (method === "POST") headers["Content-Type"] = "application/json";
    try {
      return await transport.send({
        method,
        url: buildUrl(path, query, m),
        headers,
        body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
        timeoutMs: WP_LIMITS.requestTimeoutMs,
        maxBytes: WP_LIMITS.maxResponseBytes,
      });
    } catch (e) {
      if (e instanceof WordPressError) throw e;
      throw new WordPressError("CONNECT", "Impossible de joindre le site WordPress.");
    }
  }

  /** Vrai tant que le mode d'adresse n'a pas été confirmé par une réponse qui n'est pas un « 404 sans API REST ». */
  let modeConfirmed = false;

  /**
   * Envoie la requête ; au tout premier échec « API REST introuvable » en mode jolis permaliens, retente UNE fois avec `?rest_route=`
   * (sites sans permaliens propres) et retient le mode qui répond. Le mode vaut pour toutes les requêtes suivantes de l'instance.
   */
  async function sendWithFallback(
    method: "GET" | "POST",
    path: string,
    query: Record<string, string | number> | undefined,
    body: unknown,
    m: "pretty" | "rest_route",
  ): Promise<WpHttpResponse> {
    const res = await rawSend(method, path, query, body, m);
    if (modeConfirmed || m !== "pretty" || res.status !== 404) {
      if (res.status !== 404 || m !== "pretty") modeConfirmed = true;
      return res;
    }
    if (wpErrorFromResponse(res, { action: "read" }).code !== "REST_DISABLED") {
      modeConfirmed = true;
      return res;
    }
    const alt = await rawSend(method, path, query, body, "rest_route");
    if (alt.status !== 404) {
      mode = "rest_route";
      modeConfirmed = true;
      return alt;
    }
    return res;
  }

  async function request(
    method: "GET" | "POST",
    path: string,
    query: Record<string, string | number> | undefined,
    body: unknown,
    action: WpErrorAction,
    m: "pretty" | "rest_route" = mode,
  ): Promise<{ json: unknown; headers: Record<string, string> }> {
    const res = await sendWithFallback(method, path, query, body, m);
    if (res.status < 200 || res.status >= 300) throw wpErrorFromResponse(res, { action });
    return { json: parseJson(res.body), headers: res.headers ?? {} };
  }

  function parseTerm(v: unknown): WpTerm | null {
    if (!isPlainObject(v) || !isPosInt(v.id) || typeof v.name !== "string") return null;
    const slug = typeof v.slug === "string" ? v.slug : "";
    return { id: v.id, name: decodeEntities(v.name).slice(0, 200), slug: slug.slice(0, 200) };
  }

  async function listTerms(kind: "categories" | "tags"): Promise<WpTerm[]> {
    const out: WpTerm[] = [];
    let totalPages = 1;
    for (let page = 1; page <= Math.min(totalPages, MAX_TERM_PAGES); page++) {
      const { json, headers } = await request(
        "GET",
        kind,
        { per_page: WP_LIMITS.termsPerPage, page, _fields: "id,name,slug", orderby: "name", order: "asc" },
        undefined,
        "terms",
      );
      if (!Array.isArray(json)) throw badResponse();
      for (const item of json) {
        const t = parseTerm(item);
        if (t) out.push(t);
      }
      const tp = parseInt(headers["x-wp-totalpages"] ?? "", 10);
      if (Number.isFinite(tp) && tp > 0) totalPages = tp;
    }
    return out;
  }

  function parsePost(json: unknown): WpPostStatusInfo {
    if (!isPlainObject(json) || !isPosInt(json.id) || typeof json.status !== "string") throw badResponse();
    let link = "";
    if (json.link !== undefined && json.link !== null && json.link !== "") {
      if (typeof json.link !== "string" || !/^https?:\/\//i.test(json.link)) throw badResponse();
      link = json.link;
    }
    return { id: json.id, status: json.status.slice(0, 40), link };
  }

  function toResult(p: WpPostStatusInfo): WpPostResult {
    return { id: p.id, status: p.status, link: p.link, editUrl: `${baseUrl}/wp-admin/post.php?post=${p.id}&action=edit` };
  }

  function assertId(id: number): void {
    if (!isPosInt(id)) throw new WordPressError("INVALID_DATA", "Identifiant d'article WordPress invalide.");
  }

  function postBody(payload: WpPostPayload): Record<string, unknown> {
    const b: Record<string, unknown> = { title: payload.title, content: payload.contentHtml, excerpt: payload.excerpt };
    if (payload.slug) b.slug = payload.slug;
    if (payload.categoryIds.length > 0) b.categories = payload.categoryIds;
    if (payload.tagIds.length > 0) b.tags = payload.tagIds;
    return b;
  }

  async function createTag(name: string): Promise<WpTerm> {
    const res = await sendWithFallback("POST", "tags", undefined, { name }, mode);
    if (res.status >= 200 && res.status < 300) {
      const t = parseTerm(parseJson(res.body));
      if (!t) throw badResponse();
      return t;
    }
    if (res.status === 400) {
      const parsed = parseWpErrorBody(res.body);
      const termId = parsed.data?.term_id;
      if (parsed.code === "term_exists" && isPosInt(termId)) return { id: termId, name, slug: "" };
    }
    throw wpErrorFromResponse(res, { action: "createTag" });
  }

  async function getPostStatus(id: number): Promise<WpPostStatusInfo> {
    assertId(id);
    const { json } = await request("GET", `posts/${id}`, { context: "edit", _fields: "id,status,link" }, undefined, "read");
    const post = parsePost(json);
    if (post.id !== id) throw badResponse();
    if (post.status === "trash") {
      throw new WordPressError("POST_GONE", "Cet article n'existe plus dans WordPress (il est à la corbeille).");
    }
    return post;
  }

  /** Lève POST_GONE (supprimé / corbeille) ou ALREADY_LIVE (publié, planifié, privé…) : seuls brouillon et en attente sont modifiables. */
  async function assertEditable(id: number): Promise<void> {
    const current = await getPostStatus(id);
    if (current.status !== "draft" && current.status !== "pending") {
      throw new WordPressError(
        "ALREADY_LIVE",
        "Cet article est déjà publié (ou planifié) dans WordPress : l'envoi est bloqué pour ne pas modifier une page en ligne. Modifiez-le dans WordPress.",
      );
    }
  }

  /** Vrai si la réponse WordPress renvoie, dans `meta`, exactement les valeurs envoyées. */
  function metaEchoed(json: unknown, sent: Record<string, string>): boolean {
    const meta = isPlainObject(json) ? json.meta : null;
    if (!isPlainObject(meta)) return false;
    return Object.entries(sent).every(([key, value]) => typeof meta[key] === "string" && (meta[key] as string).trim() === value);
  }

  async function writeSeoFields(id: number, plugin: WpSeoPlugin, fields: Partial<WpSeoFields>): Promise<boolean> {
    assertId(id);
    // Jamais d'écriture sur un article qui n'est plus brouillon / en attente (publié, planifié, supprimé : erreur WordPressError).
    await assertEditable(id);
    const keys = SEO_META_KEYS[plugin];
    const meta: Record<string, string> = {};
    const title = fields.title?.trim();
    const description = fields.description?.trim();
    if (title) meta[keys.title] = title;
    if (description) meta[keys.description] = description;
    if (Object.keys(meta).length === 0) return false;
    let accepted = false;
    try {
      // Corps = `meta` seul : ni statut, ni contenu. Forme à confirmer au premier appel réel.
      const { json } = await request("POST", `posts/${id}`, undefined, { meta }, "update");
      accepted = metaEchoed(json, meta);
    } catch (e) {
      // Un refus de WordPress sur ces métadonnées n'est pas une panne ; tout autre échec remonte.
      if (!(e instanceof WordPressError) || (e.code !== "FORBIDDEN" && e.code !== "INVALID_DATA")) throw e;
    }
    if (!accepted && plugin === "rank_math") {
      // Seconde tentative propre à Rank Math : route `rankmath/v1/updateMeta` (forme à confirmer au premier appel réel).
      // Elle ne renvoie pas les valeurs : on relit l'article pour vérifier. Si la relecture ne montre rien, c'est « refusé ».
      try {
        await request("POST", "/rankmath/v1/updateMeta", undefined, { objectType: "post", objectID: id, meta }, "update");
        const { json } = await request("GET", `posts/${id}`, { context: "edit", _fields: "id,meta" }, undefined, "read");
        accepted = metaEchoed(json, meta);
      } catch (e) {
        // Route absente, refusée ou illisible : la seconde tentative n'a simplement pas abouti.
        if (!(e instanceof WordPressError)) throw e;
      }
    }
    return accepted;
  }

  return {
    async detectSeoPlugin() {
      // Racine de l'API REST : lecture défensive, seuls les noms d'espaces de noms comptent.
      const { json } = await request("GET", "/", { _fields: "namespaces" }, undefined, "read");
      const raw = isPlainObject(json) && Array.isArray(json.namespaces) ? json.namespaces : [];
      const names = raw.filter((n): n is string => typeof n === "string").map((n) => n.toLowerCase());
      if (names.includes("yoast/v1")) return "yoast";
      if (names.includes("rankmath/v1")) return "rank_math";
      return null;
    },
    writeSeoFields,
    async assertCanPublish() {
      const { json } = await request("GET", "users/me", { context: "edit" }, undefined, "test");
      const capabilities = isPlainObject(json) ? json.capabilities : null;
      if (!isPlainObject(capabilities) || capabilities.publish_posts !== true || capabilities.edit_posts !== true) {
        throw new WordPressError("FORBIDDEN", "WordPress doit confirmer les droits edit_posts et publish_posts pour la publication automatique.");
      }
    },
    async verifyPublishedPage(url) {
      const target = new URL(url);
      if (target.origin !== new URL(baseUrl).origin) throw badResponse();
      const response = await transport.send({ method: "GET", url: target.href, headers: { Accept: "text/html" }, timeoutMs: WP_LIMITS.requestTimeoutMs, maxBytes: WP_LIMITS.maxResponseBytes });
      if (response.status !== 200 || !/<(?:html|body|article)\b/i.test(response.body) || /<meta[^>]+name=["']robots["'][^>]+content=["'][^"']*noindex/i.test(response.body) || /noindex/i.test(response.headers["x-robots-tag"] ?? "")) throw badResponse();
    },
    async getPublicationPost(id) {
      assertId(id);
      const { json } = await request("GET", `posts/${id}`, { context: "edit", _fields: "id,status,link,title,content,excerpt" }, undefined, "read");
      const post = parsePost(json);
      if (post.id !== id || !isPlainObject(json)) throw badResponse();
      const raw = (key: string) => {
        const value = json[key];
        if (!isPlainObject(value) || typeof value.raw !== "string") throw badResponse();
        return value.raw;
      };
      return { ...post, title: raw("title"), content: raw("content"), excerpt: raw("excerpt") };
    },
    async setPublicationStatus(id, status) {
      assertId(id);
      const { json } = await request("POST", `posts/${id}`, undefined, { status }, "update");
      const post = parsePost(json);
      if (post.id !== id || post.status !== status) throw badResponse();
      return post;
    },
    async testConnection() {
      const query = { context: "edit" } as const;
      const json = (await request("GET", "users/me", query, undefined, "test")).json;
      if (!isPlainObject(json) || !isPosInt(json.id) || typeof json.name !== "string") throw notWordPress();
      const caps = json.capabilities;
      const canEditPosts = isPlainObject(caps) && "edit_posts" in caps ? Boolean(caps.edit_posts) : true;
      return { ok: true, userName: decodeEntities(json.name).slice(0, 100), canEditPosts };
    },

    listCategories: () => listTerms("categories"),
    listTags: () => listTerms("tags"),

    async findOrCreateTags(names) {
      const seen = new Set<string>();
      const wanted: string[] = [];
      for (const raw of names) {
        if (typeof raw !== "string") continue;
        const name = raw.replace(/\s+/g, " ").trim().slice(0, WP_LIMITS.newTagNameMax).trim();
        const key = fold(name);
        if (!name || seen.has(key)) continue;
        seen.add(key);
        wanted.push(name);
        if (wanted.length >= WP_LIMITS.tagsMax) break;
      }
      const result: WpTerm[] = [];
      const ids = new Set<number>();
      for (const name of wanted) {
        const { json } = await request(
          "GET",
          "tags",
          { search: name, per_page: WP_LIMITS.termsPerPage, _fields: "id,name,slug" },
          undefined,
          "terms",
        );
        if (!Array.isArray(json)) throw badResponse();
        const key = fold(name);
        let found: WpTerm | null = null;
        for (const item of json) {
          const t = parseTerm(item);
          if (t && fold(t.name) === key) {
            found = t;
            break;
          }
        }
        const term = found ?? (await createTag(name));
        if (!ids.has(term.id)) {
          ids.add(term.id);
          result.push(term);
        }
      }
      return result;
    },

    async createDraft(payload) {
      const { json } = await request("POST", "posts", undefined, { ...postBody(payload), status: "draft" }, "create");
      const post = parsePost(json);
      if (post.status !== "draft") {
        throw new WordPressError(
          "BAD_RESPONSE",
          `WordPress n'a pas enregistré l'article en brouillon : vérifiez-le dans WordPress (article n° ${post.id}).`,
        );
      }
      return toResult(post);
    },

    getPostStatus,

    async assertEditable(id) {
      await assertEditable(id);
    },

    async updateDraft(id, payload) {
      await assertEditable(id);
      const { json } = await request("POST", `posts/${id}`, undefined, postBody(payload), "update");
      const post = parsePost(json);
      if (post.id !== id) throw badResponse();
      return toResult(post);
    },
  };
}
