import { describe, expect, it } from "vitest";
import { createWordPressClient } from "./client";
import { WordPressError, type WpHttpRequest, type WpHttpResponse, type WpPostPayload, type WpTransport } from "./types";

const BASE = "https://blog.exemple.ci";
const USER = "redacteur";
const PASS = "abcd EFGH 1234 ijkl MNOP 5678";

type Handler = (req: WpHttpRequest) => WpHttpResponse | Promise<WpHttpResponse>;

function fake(handler: Handler): WpTransport & { calls: WpHttpRequest[] } {
  const calls: WpHttpRequest[] = [];
  return {
    calls,
    async send(req) {
      calls.push(req);
      return handler(req);
    },
  };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}): WpHttpResponse => ({
  status,
  headers,
  body: typeof body === "string" ? body : JSON.stringify(body),
});

function client(t: WpTransport) {
  return createWordPressClient({ baseUrl: `${BASE}/`, username: USER, appPassword: PASS, transport: t });
}

const payload: WpPostPayload = { title: "Titre", contentHtml: "<p>Texte</p>", excerpt: "Extrait", categoryIds: [3], tagIds: [7, 8] };

async function failure(p: Promise<unknown>): Promise<WordPressError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(WordPressError);
    return e as WordPressError;
  }
  throw new Error("Une erreur était attendue.");
}

describe("testConnection", () => {
  it("exige des droits de publication explicites, même si le test historique admet l'absence de capacités", async () => {
    for (const capabilities of [undefined, { edit_posts: true }, { edit_posts: true, publish_posts: false }]) {
      await expect(client(fake(() => json(200, { id: 2, name: "A", capabilities }))).assertCanPublish()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(client(fake(() => json(200, { id: 2, name: "A", capabilities: { edit_posts: true, publish_posts: true } }))).assertCanPublish()).resolves.toBeUndefined();
  });
  it("succès, en-têtes d'authentification, canEditPosts", async () => {
    const t = fake(() => json(200, { id: 2, name: "Awa &amp; Co", capabilities: { edit_posts: true } }));
    const r = await client(t).testConnection();
    expect(r).toEqual({ ok: true, userName: "Awa & Co", canEditPosts: true });
    const req = t.calls[0];
    expect(req.url).toBe(`${BASE}/wp-json/wp/v2/users/me?context=edit`);
    expect(req.method).toBe("GET");
    expect(req.headers?.Authorization).toBe(`Basic ${Buffer.from(`${USER}:${PASS}`).toString("base64")}`);
    expect(req.headers?.Accept).toBe("application/json");
    expect(req.timeoutMs).toBeGreaterThan(0);
  });

  it("canEditPosts faux, ou vrai si absent", async () => {
    expect((await client(fake(() => json(200, { id: 2, name: "A", capabilities: { edit_posts: false } }))).testConnection()).canEditPosts).toBe(false);
    expect((await client(fake(() => json(200, { id: 2, name: "A" }))).testConnection()).canEditPosts).toBe(true);
  });

  it("NOT_WORDPRESS : HTML, JSON invalide ou mauvaise forme", async () => {
    for (const body of ["<html>Accueil</html>", "{oups", JSON.stringify({ foo: 1 }), JSON.stringify([])]) {
      const e = await failure(client(fake(() => json(200, body))).testConnection());
      expect(e.code).toBe("NOT_WORDPRESS");
    }
  });

  it("repli rest_route une seule fois puis mémorisé", async () => {
    const t = fake((req) =>
      req.url.includes("/wp-json/")
        ? json(404, { code: "rest_no_route", message: "x", data: { status: 404 } })
        : json(200, { id: 2, name: "A" }),
    );
    const c = client(t);
    await c.testConnection();
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1].url).toBe(`${BASE}/?rest_route=/wp/v2/users/me&context=edit`);
    await c.listCategories().catch(() => undefined);
    expect(t.calls[2].url.startsWith(`${BASE}/?rest_route=/wp/v2/categories&`)).toBe(true);
  });

  it("repli en échec : l'erreur de la seconde tentative est levée", async () => {
    const t = fake(() => json(404, "<html>nope</html>"));
    const e = await failure(client(t).testConnection());
    expect(e.code).toBe("REST_DISABLED");
    expect(t.calls).toHaveLength(2);
  });

  it("codes d'erreur HTTP traduits", async () => {
    const cases: Array<[number, unknown, string]> = [
      [401, { code: "incorrect_password" }, "UNAUTHORIZED"],
      [403, { code: "rest_forbidden" }, "FORBIDDEN"],
      [401, { code: "application_passwords_disabled" }, "APP_PASSWORDS_DISABLED"],
      [403, { code: "rest_login_required" }, "REST_DISABLED"],
      [429, "", "RATE_LIMITED"],
      [502, "", "SERVER_ERROR"],
      [301, "", "REDIRECT"],
    ];
    for (const [st, body, code] of cases) {
      const e = await failure(client(fake(() => json(st, body, { location: "https://autre.fr/x?y=1" }))).testConnection());
      expect(e.code).toBe(code);
    }
  });
});

describe("termes", () => {
  it("listCategories : paramètres, pagination (3 pages max), décodage", async () => {
    const t = fake((req) => {
      const page = Number(new URL(req.url).searchParams.get("page"));
      return json(200, [{ id: page, name: `Caf&eacute; &amp; Cie ${page}`, slug: `s${page}`, extra: "x" }, { id: "x", name: "?" }], {
        "x-wp-totalpages": "5",
      });
    });
    const r = await client(t).listCategories();
    expect(t.calls).toHaveLength(3);
    expect(r.map((x) => x.id)).toEqual([1, 2, 3]);
    expect(r[0]).toEqual({ id: 1, name: "Caf&eacute; & Cie 1", slug: "s1" });
    const u = new URL(t.calls[0].url);
    expect(u.searchParams.get("per_page")).toBe("100");
    expect(u.searchParams.get("_fields")).toBe("id,name,slug");
    expect(u.searchParams.get("orderby")).toBe("name");
  });

  it("listTags : une seule page sans en-tête, réponse non tableau -> BAD_RESPONSE", async () => {
    const t = fake(() => json(200, [{ id: 4, name: "A", slug: "a" }]));
    expect(await client(t).listTags()).toHaveLength(1);
    expect(t.calls).toHaveLength(1);
    const e = await failure(client(fake(() => json(200, { a: 1 }))).listTags());
    expect(e.code).toBe("BAD_RESPONSE");
  });

  it("findOrCreateTags : correspondance exacte insensible casse/accents, création sinon, dédoublonnage", async () => {
    const t = fake((req) => {
      if (req.method === "GET") {
        const s = new URL(req.url).searchParams.get("search");
        if (s === "Éco") return json(200, [{ id: 1, name: "Ecole", slug: "ecole" }, { id: 2, name: "eco", slug: "eco" }]);
        return json(200, []);
      }
      return json(201, { id: 9, name: JSON.parse(req.body ?? "{}").name, slug: "nouveau" });
    });
    const r = await client(t).findOrCreateTags(["Éco", " éco ", "Nouveau", "  ", "x".repeat(100)]);
    expect(r.map((x) => x.id)).toEqual([2, 9, 9].filter((v, i, a) => a.indexOf(v) === i));
    const posts = t.calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(JSON.parse(posts[1].body ?? "{}").name).toHaveLength(60);
  });

  it("findOrCreateTags : 30 noms maximum", async () => {
    const t = fake((req) => (req.method === "GET" ? json(200, []) : json(201, { id: Math.floor(Math.random() * 1e6) + 1, name: "n", slug: "n" })));
    await client(t).findOrCreateTags(Array.from({ length: 40 }, (_, i) => `tag${i}`));
    expect(t.calls.filter((c) => c.method === "POST")).toHaveLength(30);
  });

  it("term_exists : reprend data.term_id", async () => {
    const t = fake((req) =>
      req.method === "GET" ? json(200, []) : json(400, { code: "term_exists", message: "exists", data: { status: 400, term_id: 42 } }),
    );
    const r = await client(t).findOrCreateTags(["Seo"]);
    expect(r).toEqual([{ id: 42, name: "Seo", slug: "" }]);
  });

  it("création d'étiquette refusée en 403", async () => {
    const t = fake((req) => (req.method === "GET" ? json(200, []) : json(403, { code: "rest_cannot_create" })));
    const e = await failure(client(t).findOrCreateTags(["Seo"]));
    expect(e.code).toBe("FORBIDDEN");
    expect(e.message).toContain("étiquettes");
  });
});

describe("createDraft", () => {
  it("succès : corps, statut draft, editUrl", async () => {
    const t = fake(() => json(201, { id: 55, status: "draft", link: "https://blog.exemple.ci/?p=55", secret: "ignoré" }));
    const r = await client(t).createDraft(payload);
    expect(r).toEqual({ id: 55, status: "draft", link: "https://blog.exemple.ci/?p=55", editUrl: `${BASE}/wp-admin/post.php?post=55&action=edit` });
    const req = t.calls[0];
    expect(req.method).toBe("POST");
    expect(req.url).toBe(`${BASE}/wp-json/wp/v2/posts`);
    expect(req.headers?.["Content-Type"]).toBe("application/json");
    expect(JSON.parse(req.body ?? "{}")).toEqual({
      title: "Titre",
      content: "<p>Texte</p>",
      excerpt: "Extrait",
      status: "draft",
      categories: [3],
      tags: [7, 8],
    });
  });

  it("omet categories et tags vides, lien vide accepté", async () => {
    const t = fake(() => json(201, { id: 1, status: "draft", link: "" }));
    await client(t).createDraft({ ...payload, categoryIds: [], tagIds: [] });
    const body = JSON.parse(t.calls[0].body ?? "{}");
    expect("categories" in body).toBe(false);
    expect("tags" in body).toBe(false);
  });

  it("réponses malformées -> BAD_RESPONSE ou NOT_WORDPRESS", async () => {
    for (const body of [{ id: 0, status: "draft" }, { id: 1.5, status: "draft" }, { id: 1 }, { id: 1, status: "draft", link: "javascript:alert(1)" }, { id: 1, status: "draft", link: 5 }, []]) {
      expect((await failure(client(fake(() => json(201, body))).createDraft(payload))).code).toBe("BAD_RESPONSE");
    }
    expect((await failure(client(fake(() => json(201, "<html>"))).createDraft(payload))).code).toBe("NOT_WORDPRESS");
  });

  it("statut renvoyé différent de draft -> BAD_RESPONSE avec l'id", async () => {
    const e = await failure(client(fake(() => json(201, { id: 77, status: "publish", link: "https://blog.exemple.ci/x" }))).createDraft(payload));
    expect(e.code).toBe("BAD_RESPONSE");
    expect(e.message).toContain("77");
    expect(e.message).toContain("brouillon");
  });

  it("400 -> INVALID_DATA", async () => {
    const e = await failure(client(fake(() => json(400, { code: "rest_invalid_param", message: "Titre trop long" }))).createDraft(payload));
    expect(e.code).toBe("INVALID_DATA");
    expect(e.message).toContain("Titre trop long");
  });
});

describe("getPostStatus", () => {
  it("succès", async () => {
    const t = fake(() => json(200, { id: 5, status: "pending", link: "https://blog.exemple.ci/?p=5" }));
    expect(await client(t).getPostStatus(5)).toEqual({ id: 5, status: "pending", link: "https://blog.exemple.ci/?p=5" });
    const u = new URL(t.calls[0].url);
    expect(u.pathname).toBe("/wp-json/wp/v2/posts/5");
    expect(u.searchParams.get("context")).toBe("edit");
    expect(u.searchParams.get("_fields")).toBe("id,status,link");
  });

  it("404 rest_post_invalid_id et corbeille -> POST_GONE", async () => {
    expect((await failure(client(fake(() => json(404, { code: "rest_post_invalid_id", message: "x" }))).getPostStatus(5))).code).toBe("POST_GONE");
    expect((await failure(client(fake(() => json(200, { id: 5, status: "trash", link: "" }))).getPostStatus(5))).code).toBe("POST_GONE");
  });

  it("identifiant invalide ou réponse pour un autre article", async () => {
    const t = fake(() => json(200, { id: 6, status: "draft", link: "" }));
    expect((await failure(client(t).getPostStatus(5))).code).toBe("BAD_RESPONSE");
    expect((await failure(client(t).getPostStatus(-1))).code).toBe("INVALID_DATA");
  });
});

describe("updateDraft", () => {
  it("brouillon : met à jour SANS champ status", async () => {
    const t = fake((req) =>
      req.method === "GET" ? json(200, { id: 5, status: "draft", link: "" }) : json(200, { id: 5, status: "draft", link: "https://blog.exemple.ci/?p=5" }),
    );
    const r = await client(t).updateDraft(5, payload);
    expect(r.id).toBe(5);
    expect(r.editUrl).toBe(`${BASE}/wp-admin/post.php?post=5&action=edit`);
    const post = t.calls.find((c) => c.method === "POST");
    expect(post?.url).toBe(`${BASE}/wp-json/wp/v2/posts/5`);
    const body = JSON.parse(post?.body ?? "{}");
    expect("status" in body).toBe(false);
    expect(body).toEqual({ title: "Titre", content: "<p>Texte</p>", excerpt: "Extrait", categories: [3], tags: [7, 8] });
  });

  it("en attente (pending) autorisé", async () => {
    const t = fake((req) => (req.method === "GET" ? json(200, { id: 5, status: "pending", link: "" }) : json(200, { id: 5, status: "pending", link: "" })));
    await client(t).updateDraft(5, payload);
    expect(t.calls.some((c) => c.method === "POST")).toBe(true);
  });

  it("publish, future, private -> ALREADY_LIVE sans aucune écriture", async () => {
    for (const status of ["publish", "future", "private"]) {
      const t = fake(() => json(200, { id: 5, status, link: "https://blog.exemple.ci/x" }));
      const e = await failure(client(t).updateDraft(5, payload));
      expect(e.code).toBe("ALREADY_LIVE");
      expect(t.calls.every((c) => c.method === "GET")).toBe(true);
    }
  });

  it("article disparu -> POST_GONE sans écriture", async () => {
    const t = fake(() => json(404, { code: "rest_post_invalid_id", message: "x" }));
    expect((await failure(client(t).updateDraft(5, payload))).code).toBe("POST_GONE");
    expect(t.calls.every((c) => c.method === "GET")).toBe(true);
  });
});

describe("sécurité", () => {
  it("le mot de passe n'apparaît dans aucune erreur levée", async () => {
    const statuses = [301, 400, 401, 403, 404, 429, 500, 418];
    const bodies: unknown[] = ["", "<html>x</html>", { code: "rest_forbidden", message: "refus" }, { code: "application_passwords_disabled" }];
    for (const st of statuses) {
      for (const body of bodies) {
        const t = fake(() => json(st, body, { location: `https://${USER}:${encodeURIComponent(PASS)}@autre.fr/` }));
        const c = client(t);
        const ops = [
          () => c.testConnection(),
          () => c.listCategories(),
          () => c.findOrCreateTags(["a"]),
          () => c.createDraft(payload),
          () => c.getPostStatus(3),
          () => c.updateDraft(3, payload),
        ];
        for (const op of ops) {
          const e = await op().then(
            () => null,
            (x: unknown) => x as Error,
          );
          if (e) {
            const all = `${e.message} ${e.name} ${e.stack ?? ""}`;
            expect(all).not.toContain(PASS);
            expect(all).not.toContain("abcd");
            expect(all).not.toContain(Buffer.from(`${USER}:${PASS}`).toString("base64"));
            expect(all.toLowerCase()).not.toContain("authorization");
          }
        }
      }
    }
  });

  it("une erreur inconnue du transport est convertie sans fuite", async () => {
    const t = fake(() => {
      throw new Error(`boom ${PASS}`);
    });
    const e = await failure(client(t).testConnection());
    expect(e.code).toBe("CONNECT");
    expect(e.message).not.toContain(PASS);
  });

  it("toutes les requêtes restent sous baseUrl", async () => {
    const t = fake((req) => {
      if (req.method === "GET" && req.url.includes("/posts/")) return json(200, { id: 5, status: "draft", link: "" });
      if (req.method === "GET") return json(200, req.url.includes("users/me") ? { id: 1, name: "A" } : []);
      return json(201, { id: 5, status: "draft", link: "" });
    });
    const c = client(t);
    await c.testConnection();
    await c.listCategories();
    await c.listTags();
    await c.findOrCreateTags(["x"]).catch(() => undefined);
    await c.createDraft(payload);
    await c.updateDraft(5, payload);
    expect(t.calls.length).toBeGreaterThan(6);
    for (const call of t.calls) expect(call.url.startsWith(`${BASE}/`)).toBe(true);
  });
});
