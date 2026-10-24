/**
 * Faux serveur WordPress (API REST) pour les tests : node:http sur 127.0.0.1, port libre. Ne journalise rien.
 * Réutilisable par les tests du client, du service et des routes. Authentification Basic (mot de passe d'application).
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";

export interface FakeTerm {
  id: number;
  name: string;
  slug: string;
}

export interface FakePost {
  id: number;
  status: string;
  link: string;
  title: { raw: string; rendered: string };
  content: { raw: string; rendered: string };
  excerpt: { raw: string; rendered: string };
  categories: number[];
  tags: number[];
}

export interface FakeWordPressOptions {
  username?: string;
  password?: string;
  userName?: string;
  /** Capacité edit_posts de l'utilisateur (défaut vrai). */
  canEditPosts?: boolean;
  categories?: FakeTerm[];
  tags?: FakeTerm[];
  /** Toutes les routes REST répondent 404 HTML. */
  restDisabled?: boolean;
  /** Faux : seul `/?rest_route=/wp/v2/...` fonctionne (`/wp-json/...` répond 404 HTML). Défaut vrai. */
  prettyPermalinks?: boolean;
  /** Toute requête reçoit un 301 vers cette adresse. */
  redirectTo?: string;
  /** Délai avant de répondre (ms). */
  slowMs?: number;
  /** Réponse géante : nombre d'octets (vrai = 3 Mo). */
  bigBody?: boolean | number;
  /** Avec bigBody : envoie le corps compressé (gzip), pour simuler une bombe de décompression. */
  gzipBody?: boolean;
  /**
   * Statut forcé par route : clé `"posts"`, `"posts/12"`, `"users/me"`, `"tags"`, `"categories"`, éventuellement préfixée
   * par la méthode (`"POST posts"`).
   */
  forceStatus?: Record<string, number>;
  /** Les mots de passe d'application sont désactivés : 501 {code:"application_passwords_disabled"}. */
  appPasswordsDisabled?: boolean;
}

export interface RecordedRequest {
  method: string;
  /** Chemin et query tels que reçus. */
  path: string;
  headers: http.IncomingHttpHeaders;
  /** Corps JSON analysé (undefined si absent ou illisible). */
  body?: unknown;
  rawBody: string;
}

export interface FakeWordPressState {
  posts: Record<number, FakePost>;
  categories: FakeTerm[];
  tags: FakeTerm[];
  nextPostId: number;
  nextTermId: number;
}

export interface FakeWordPress {
  baseUrl: string;
  close(): Promise<void>;
  requests: RecordedRequest[];
  state: FakeWordPressState;
}

const NOT_FOUND_HTML = "<!doctype html><html><head><title>Page non trouvée</title></head><body><h1>404</h1><p>Page non trouvée.</p></body></html>";

export async function startFakeWordPress(opts: FakeWordPressOptions = {}): Promise<FakeWordPress> {
  const username = opts.username ?? "editeur";
  const password = opts.password ?? "abcd efgh ijkl mnop";
  const expectedAuth = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
  const pretty = opts.prettyPermalinks !== false;
  const state: FakeWordPressState = {
    posts: {},
    categories: (opts.categories ?? []).map((t) => ({ ...t })),
    tags: (opts.tags ?? []).map((t) => ({ ...t })),
    nextPostId: 100,
    nextTermId: 1000,
  };
  const requests: RecordedRequest[] = [];
  let baseUrl = "";

  const send = (res: http.ServerResponse, status: number, payload: unknown, extra: Record<string, string> = {}) => {
    const isHtml = typeof payload === "string";
    const text = isHtml ? payload : JSON.stringify(payload);
    res.writeHead(status, { "Content-Type": isHtml ? "text/html; charset=UTF-8" : "application/json; charset=UTF-8", ...extra });
    res.end(text);
  };
  const error = (res: http.ServerResponse, status: number, code: string, message: string) => send(res, status, { code, message, data: { status } });

  const forced = (method: string, route: string): number | undefined => {
    const f = opts.forceStatus;
    if (!f) return undefined;
    return f[`${method} ${route}`] ?? f[route];
  };

  const page = (items: FakeTerm[], q: URLSearchParams, res: http.ServerResponse) => {
    let list = items;
    const search = q.get("search");
    if (search) list = list.filter((t) => t.name.toLowerCase().includes(search.toLowerCase()));
    const slug = q.get("slug");
    if (slug) {
      const wanted = slug.split(",");
      list = list.filter((t) => wanted.includes(t.slug));
    }
    const perPage = Math.min(100, Math.max(1, Number(q.get("per_page")) || 10));
    const pageNo = Math.max(1, Number(q.get("page")) || 1);
    const totalPages = Math.max(1, Math.ceil(list.length / perPage));
    send(res, 200, list.slice((pageNo - 1) * perPage, pageNo * perPage), { "X-WP-Total": String(list.length), "X-WP-TotalPages": String(totalPages) });
  };

  const slugify = (s: string) =>
    s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "n-a";

  const toPost = (id: number, input: Record<string, unknown>, previous?: FakePost): FakePost => {
    const str = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);
    const ids = (v: unknown, fallback: number[]) => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : fallback);
    const title = str(input.title, previous?.title.raw ?? "");
    const content = str(input.content, previous?.content.raw ?? "");
    const excerpt = str(input.excerpt, previous?.excerpt.raw ?? "");
    return {
      id,
      status: str(input.status, previous?.status ?? "draft"),
      link: previous?.link ?? `${baseUrl}/?p=${id}`,
      title: { raw: title, rendered: title },
      content: { raw: content, rendered: content },
      excerpt: { raw: excerpt, rendered: excerpt },
      categories: ids(input.categories, previous?.categories ?? []),
      tags: ids(input.tags, previous?.tags ?? []),
    };
  };

  const handle = (req: http.IncomingMessage, res: http.ServerResponse, rawBody: string) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";
    let body: unknown;
    try {
      body = rawBody ? JSON.parse(rawBody) : undefined;
    } catch {
      body = undefined;
    }
    requests.push({ method, path: (req.url ?? "/"), headers: req.headers, body, rawBody });

    if (opts.redirectTo) return send(res, 301, "", { Location: opts.redirectTo });

    // Itinéraire REST : /wp-json/... (permaliens propres) ou /?rest_route=/...
    let restPath: string | null = null;
    const restRoute = url.searchParams.get("rest_route");
    if (restRoute !== null && (url.pathname === "/" || url.pathname === "/index.php")) restPath = restRoute;
    else if (pretty && (url.pathname === "/wp-json" || url.pathname.startsWith("/wp-json/"))) restPath = url.pathname.slice("/wp-json".length) || "/";
    if (opts.restDisabled || restPath === null) return send(res, 404, NOT_FOUND_HTML);

    if (opts.bigBody) {
      const size = typeof opts.bigBody === "number" ? opts.bigBody : 3 * 1024 * 1024;
      const json = JSON.stringify({ pad: "x".repeat(size) });
      if (opts.gzipBody) {
        res.writeHead(200, { "Content-Type": "application/json", "Content-Encoding": "gzip" });
        return res.end(zlib.gzipSync(Buffer.from(json, "utf8")));
      }
      return send(res, 200, { pad: "x".repeat(size) });
    }

    const clean = restPath.replace(/\/+$/, "");
    if (clean === "" || clean === "/") {
      return send(res, 200, { name: "Site de test", namespaces: ["wp/v2"], authentication: { "application-passwords": {} }, routes: {} });
    }
    if (!clean.startsWith("/wp/v2/")) return error(res, 404, "rest_no_route", "Aucune route ne correspond à l'URL et à la méthode de requête.");
    const route = clean.slice("/wp/v2/".length);

    const status = forced(method, route);
    if (status !== undefined) {
      const codes: Record<number, string> = { 401: "rest_not_logged_in", 403: "rest_forbidden", 404: "rest_no_route", 429: "too_many_requests", 500: "internal_server_error" };
      return error(res, status, codes[status] ?? "forced_error", "Erreur simulée par le faux serveur.");
    }
    if (opts.appPasswordsDisabled) return error(res, 501, "application_passwords_disabled", "Les mots de passe d'application ne sont pas disponibles.");

    const auth = req.headers.authorization;
    if (!auth) return error(res, 401, "rest_not_logged_in", "Vous n'êtes actuellement pas connecté.");
    if (auth !== expectedAuth) return error(res, 401, "incorrect_password", "Le mot de passe est incorrect.");

    const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};

    if (route === "users/me" && method === "GET") {
      return send(res, 200, { id: 2, name: opts.userName ?? "Éditeur", slug: username, capabilities: opts.canEditPosts === false ? { read: true } : { edit_posts: true, read: true } });
    }
    if ((route === "categories" || route === "tags") && method === "GET") {
      return page(route === "categories" ? state.categories : state.tags, url.searchParams, res);
    }
    if (route === "tags" && method === "POST") {
      const name = typeof input.name === "string" ? input.name.trim() : "";
      if (!name) return error(res, 400, "rest_missing_callback_param", "Paramètre(s) manquant(s) : name");
      const existing = state.tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        return send(res, 400, { code: "term_exists", message: "Le terme existe déjà.", data: { status: 400, term_id: existing.id } });
      }
      const tag: FakeTerm = { id: state.nextTermId++, name, slug: slugify(name) };
      state.tags.push(tag);
      return send(res, 201, tag);
    }
    if (route === "posts" && method === "POST") {
      const id = state.nextPostId++;
      const post = toPost(id, input);
      state.posts[id] = post;
      return send(res, 201, post);
    }
    const one = route.match(/^posts\/(\d+)$/);
    if (one && (method === "GET" || method === "POST")) {
      const id = Number(one[1]);
      const current = state.posts[id];
      if (!current) return error(res, 404, "rest_post_invalid_id", "ID d'article non valide.");
      if (method === "POST") {
        const updated = toPost(id, input, current);
        state.posts[id] = updated;
        return send(res, 200, updated);
      }
      return send(res, 200, current);
    }
    return error(res, 404, "rest_no_route", "Aucune route ne correspond à l'URL et à la méthode de requête.");
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const run = () => {
        try {
          handle(req, res, raw);
        } catch {
          if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ code: "internal_server_error", message: "Erreur du faux serveur." }));
        }
      };
      if (opts.slowMs && opts.slowMs > 0) setTimeout(run, opts.slowMs);
      else run();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    requests,
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
