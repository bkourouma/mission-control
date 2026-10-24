import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeWordPress } from "@/lib/seo/wordpress/fake-wordpress-server";

/** Routes WordPress (réglages, test, listes, envoi d'un texte) contre une VRAIE base SQLite et un faux WordPress local. */

let dir: string;
let db: typeof import("@/lib/db");
let fake: typeof import("@/lib/seo/wordpress/fake-wordpress-server");
let conn: typeof import("./route");
let testRoute: typeof import("./test/route");
let termsRoute: typeof import("./terms/route");
let pubRoute: typeof import("../redaction/documents/[docId]/publier/route");
let server: FakeWordPress | null = null;

const PASSWORD = "abcd efgh ijkl mnop";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-wproute-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  fake = await import("@/lib/seo/wordpress/fake-wordpress-server");
  conn = await import("./route");
  testRoute = await import("./test/route");
  termsRoute = await import("./terms/route");
  pubRoute = await import("../redaction/documents/[docId]/publier/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.seoWordPressConnection.deleteMany();
  await db.prisma.site.deleteMany();
  server = await fake.startFakeWordPress({ categories: [{ id: 3, name: "Conseils", slug: "conseils" }], tags: [{ id: 7, name: "Immobilier", slug: "immobilier" }] });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await server?.close();
  server = null;
});

const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
const ctx = <T>(params: Record<string, string>) => ({ params: Promise.resolve(params) }) as unknown as T;
type Ctx<F> = F extends (r: never, c: infer C) => unknown ? C : never;

const mkSite = () => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
const mkDoc = (siteId: string, status: "DRAFT" | "VALIDATED", content = "<p>Un premier paragraphe utile pour le lecteur.</p><h2>Suite</h2><p>Texte.</p>") =>
  db.prisma.seoWritingDocument.create({ data: { siteId, siteDomain: "exemple.com", keyword: "syndic abidjan", title: "Choisir son syndic", status, content } });

const put = (siteId: string, body: unknown) => conn.PUT(req("PUT", `/api/seo/${siteId}/wordpress`, body), ctx<Ctx<typeof conn.PUT>>({ siteId }));
const getConn = (siteId: string) => conn.GET(req("GET", `/api/seo/${siteId}/wordpress`), ctx<Ctx<typeof conn.GET>>({ siteId }));
const test = (siteId: string, body?: unknown) => testRoute.POST(req("POST", `/api/seo/${siteId}/wordpress/test`, body), ctx<Ctx<typeof testRoute.POST>>({ siteId }));
const pubGet = (siteId: string, docId: string) => pubRoute.GET(req("GET", "/x"), ctx<Ctx<typeof pubRoute.GET>>({ siteId, docId }));
const pubPost = (siteId: string, docId: string, body: unknown) => pubRoute.POST(req("POST", "/x", body), ctx<Ctx<typeof pubRoute.POST>>({ siteId, docId }));
const good = () => ({ siteUrl: server!.baseUrl, username: "editeur", appPassword: PASSWORD });
const sendBody = (extra: Record<string, unknown> = {}) => ({ categoryIds: [3], tagIds: [], newTags: ["Nouveauté"], excerpt: "Un extrait", ...extra });

describe("réglages de la connexion WordPress", () => {
  it("enregistre en chiffré, ne renvoie jamais d'identifiant, exige les identifiants à la première fois et si l'adresse change", async () => {
    const site = await mkSite();
    expect((await getConn(site.id).then((r) => r.json())).configured).toBe(false);
    expect((await put(site.id, { siteUrl: server!.baseUrl })).status).toBe(400);

    const res = await put(site.id, good());
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain("editeur");
    expect(JSON.parse(text)).toMatchObject({ configured: true, siteUrl: server!.baseUrl });
    const row = await db.prisma.seoWordPressConnection.findUniqueOrThrow({ where: { siteId: site.id } });
    expect(row.credentialsEnc).toMatch(/^v1\./);
    expect(row.credentialsEnc).not.toContain("editeur");
    expect(JSON.stringify(await (await getConn(site.id)).json())).not.toContain(PASSWORD);

    // Même adresse, sans identifiants : on conserve les anciens. Autre adresse : ils sont exigés.
    expect((await put(site.id, { siteUrl: server!.baseUrl, defaultCategoryId: 3 })).status).toBe(200);
    expect((await put(site.id, { siteUrl: "http://localhost:1/blog" })).status).toBe(400);
    // Corps avec champ inconnu ou http public : refusés.
    expect((await put(site.id, { ...good(), extra: 1 })).status).toBe(400);
    expect((await put(site.id, { siteUrl: "http://exemple.com", username: "a", appPassword: "b" })).status).toBe(400);
    expect((await conn.DELETE(req("DELETE", "/x"), ctx<Ctx<typeof conn.DELETE>>({ siteId: site.id }))).status).toBe(204);
    expect((await getConn(site.id).then((r) => r.json())).configured).toBe(false);
  });

  it("site inconnu : 404", async () => {
    expect((await getConn("inconnu")).status).toBe(404);
  });

  it("teste la connexion (saisie ou enregistrée) et mémorise le résultat ; erreurs claires, jamais 401", async () => {
    const site = await mkSite();
    const bad = await test(site.id, { ...good(), appPassword: "mauvais" });
    expect(bad.status).toBe(200);
    expect(await bad.json()).toMatchObject({ ok: false, code: "UNAUTHORIZED" });

    expect((await test(site.id)).status).toBe(400); // rien d'enregistré
    await put(site.id, good());
    const ok = await (await test(site.id)).json();
    expect(ok).toMatchObject({ ok: true, userName: "Éditeur" });
    const dto = await (await getConn(site.id)).json();
    expect(dto.lastTestOk).toBe(true);
    expect(dto.lastTestMessage).toContain("Connexion réussie");
    expect(JSON.stringify(dto)).not.toContain(PASSWORD);
    // Test avec saisie incomplète : 400.
    expect((await test(site.id, { siteUrl: server!.baseUrl })).status).toBe(400);
  });

  it("liste les catégories et étiquettes", async () => {
    const site = await mkSite();
    await put(site.id, good());
    const res = await termsRoute.GET(req("GET", "/x"), ctx<Ctx<typeof termsRoute.GET>>({ siteId: site.id }));
    expect(await res.json()).toMatchObject({ categories: [{ id: 3, name: "Conseils" }], tags: [{ id: 7, name: "Immobilier" }] });
  });
});

describe("envoi d'un texte vers WordPress", () => {
  it("refuse un texte non validé, puis crée un brouillon, puis met à jour le même article", async () => {
    const site = await mkSite();
    await put(site.id, good());
    const draft = await mkDoc(site.id, "DRAFT");
    const state = await (await pubGet(site.id, draft.id)).json();
    expect(state).toMatchObject({ configured: true, canSend: false });
    expect(state.reason).toContain("Validé");
    expect((await pubPost(site.id, draft.id, sendBody())).status).toBe(409);
    expect(Object.keys(server!.state.posts)).toHaveLength(0);

    const doc = await mkDoc(site.id, "VALIDATED");
    const st = await (await pubGet(site.id, doc.id)).json();
    expect(st).toMatchObject({ canSend: true, previous: null, suggestedTitle: "Choisir son syndic" });
    expect(st.suggestedExcerpt).toContain("premier paragraphe");

    const first = await pubPost(site.id, doc.id, sendBody());
    expect(first.status).toBe(200);
    const created = await first.json();
    expect(created).toMatchObject({ status: "draft", updated: false });
    const posts = Object.values(server!.state.posts);
    expect(posts).toHaveLength(1);
    expect(posts[0].status).toBe("draft");
    const createReq = server!.requests.find((r) => r.method === "POST" && r.path.includes("/posts"));
    expect(createReq?.body).toMatchObject({ status: "draft", excerpt: "Un extrait", categories: [3] });
    expect(server!.state.tags.some((t) => t.name === "Nouveauté")).toBe(true);
    const saved = await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: doc.id } });
    expect(saved).toMatchObject({ wpPostId: created.postId, wpStatus: "draft" });
    expect(saved.wpPostUrl).toContain("/wp-admin/post.php");
    expect(saved.wpSentAt).not.toBeNull();

    const second = await (await pubPost(site.id, doc.id, sendBody({ newTags: [] }))).json();
    expect(second).toMatchObject({ postId: created.postId, updated: true });
    expect(Object.keys(server!.state.posts)).toHaveLength(1);
    const updateReq = server!.requests.filter((r) => r.method === "POST" && r.path.includes(`/posts/${created.postId}`)).pop();
    expect(updateReq?.body).not.toHaveProperty("status");
  });

  it("article publié entre-temps : refus sans écriture ; article supprimé : POST_GONE puis nouvel article", async () => {
    const site = await mkSite();
    await put(site.id, good());
    const doc = await mkDoc(site.id, "VALIDATED");
    const created = await (await pubPost(site.id, doc.id, sendBody({ newTags: [] }))).json();

    server!.state.posts[created.postId].status = "publish";
    const live = await pubPost(site.id, doc.id, sendBody({ newTags: [] }));
    expect(live.status).toBe(409);
    expect(await live.json()).toMatchObject({ code: "ALREADY_LIVE" });
    expect(server!.state.posts[created.postId].status).toBe("publish");

    delete server!.state.posts[created.postId];
    const gone = await pubPost(site.id, doc.id, sendBody({ newTags: [] }));
    expect(gone.status).toBe(409);
    expect(await gone.json()).toMatchObject({ code: "POST_GONE" });

    const fresh = await (await pubPost(site.id, doc.id, sendBody({ newTags: [], createNew: true }))).json();
    expect(fresh).toMatchObject({ updated: false });
    expect(fresh.postId).not.toBe(created.postId);
  });

  it("identifiants refusés par WordPress : 502 avec code, sans fuite du mot de passe ; non configuré : 400", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id, "VALIDATED");
    expect((await pubPost(site.id, doc.id, sendBody())).status).toBe(400);
    await put(site.id, good());
    await db.prisma.seoWordPressConnection.update({ where: { siteId: site.id }, data: { url: server!.baseUrl } });
    const other = await fake.startFakeWordPress({ password: "autre mot de passe" });
    await db.prisma.seoWordPressConnection.update({ where: { siteId: site.id }, data: { url: other.baseUrl } });
    const res = await pubPost(site.id, doc.id, sendBody({ newTags: [] }));
    await other.close();
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ code: "UNAUTHORIZED" });
    expect(text).not.toContain(PASSWORD);
  });

  it("deux envois rapprochés du même texte ne créent jamais deux brouillons (verrou pris avant la lecture du document)", async () => {
    const site = await mkSite();
    await put(site.id, good());
    const doc = await mkDoc(site.id, "VALIDATED");
    const svc = await import("@/lib/seo/wordpress/service");
    const { createWordPressTransport } = await import("@/lib/seo/wordpress/transport");
    const real = createWordPressTransport({ allowLocal: true });

    // A reste bloqué au moment de créer l'article dans WordPress.
    let releaseA!: () => void;
    const aMayContinue = new Promise<void>((r) => (releaseA = r));
    let signalA!: () => void;
    const aInWordPress = new Promise<void>((r) => (signalA = r));
    let firstPost = true;
    svc.setWordPressTransportForTests({
      async send(r) {
        if (firstPost && r.method === "POST") {
          firstPost = false;
          signalA();
          await aMayContinue;
        }
        return real.send(r);
      },
    });
    try {
      const a = pubPost(site.id, doc.id, sendBody({ newTags: [] }));
      await aInWordPress;
      // B commence pendant que A est chez WordPress ; si B atteint la lecture de la connexion, celle-ci n'aboutit qu'après la fin de A.
      const delegate = db.prisma.seoWordPressConnection;
      const original = delegate.findUnique.bind(delegate) as (args: unknown) => Promise<unknown>;
      vi.spyOn(delegate, "findUnique").mockImplementation(((args: unknown) => {
        releaseA();
        return a.then(() => original(args));
      }) as unknown as typeof delegate.findUnique);
      const b = pubPost(site.id, doc.id, sendBody({ newTags: [] }));
      void b.finally(() => releaseA());
      const [ra, rb] = await Promise.all([a, b]);

      expect(ra.status).toBe(200);
      expect(Object.keys(server!.state.posts)).toHaveLength(1);
      expect([200, 409]).toContain(rb.status);
      if (rb.status === 200) expect(await rb.json()).toMatchObject({ updated: true });
    } finally {
      svc.setWordPressTransportForTests(null);
    }
  });

  it("l'envoi vers une autre adresse WordPress que l'ancienne propose un nouvel article", async () => {
    const site = await mkSite();
    await put(site.id, good());
    const doc = await mkDoc(site.id, "VALIDATED");
    await pubPost(site.id, doc.id, sendBody({ newTags: [] }));
    await db.prisma.seoWritingDocument.update({ where: { id: doc.id }, data: { wpPostUrl: "http://127.0.0.1:1/wp-admin/post.php?post=5&action=edit" } });
    const res = await pubPost(site.id, doc.id, sendBody({ newTags: [] }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "POST_GONE" });
  });
});

describe("site archivé", () => {
  it("refuse enregistrement, test avec identifiants saisis et envoi (409, aucun appel WordPress) ; GET, DELETE et test enregistré restent possibles", async () => {
    const site = await mkSite();
    await put(site.id, good());
    const doc = await mkDoc(site.id, "VALIDATED");
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    const before = server!.requests.length;

    const saveRes = await put(site.id, good());
    expect(saveRes.status).toBe(409);
    expect((await saveRes.json()).error).toContain("archivé");
    expect((await test(site.id, good())).status).toBe(409);
    const pub = await pubPost(site.id, doc.id, sendBody({ newTags: [] }));
    expect(pub.status).toBe(409);
    expect((await pub.json()).error).toContain("archivé");
    expect(server!.requests.length).toBe(before);
    expect(Object.keys(server!.state.posts)).toHaveLength(0);

    expect((await getConn(site.id)).status).toBe(200);
    const state = await (await pubGet(site.id, doc.id)).json();
    expect(state).toMatchObject({ configured: true, canSend: false });
    expect(state.reason).toContain("archivé");
    expect(await (await test(site.id)).json()).toMatchObject({ ok: true });
    expect((await conn.DELETE(req("DELETE", "/x"), ctx<Ctx<typeof conn.DELETE>>({ siteId: site.id }))).status).toBe(204);
  });
});

describe("isolation entre sites", () => {
  it("un document d'un autre site ou sans site : 404 en GET et en POST ; la connexion de A est invisible depuis B", async () => {
    const a = await mkSite();
    const b = await db.prisma.site.create({ data: { name: "Autre", domain: "autre.com", scopeValue: "autre.com" } });
    await put(a.id, good());
    await put(b.id, { ...good(), siteUrl: server!.baseUrl });
    const docB = await mkDoc(b.id, "VALIDATED");
    const orphan = await db.prisma.seoWritingDocument.create({ data: { siteId: null, siteDomain: "perdu.com", keyword: "x", title: "T", status: "VALIDATED", content: "<p>Texte</p>" } });
    const before = server!.requests.length;

    expect((await pubGet(a.id, docB.id)).status).toBe(404);
    expect((await pubPost(a.id, docB.id, sendBody())).status).toBe(404);
    expect((await pubGet(a.id, orphan.id)).status).toBe(404);
    expect((await pubPost(a.id, orphan.id, sendBody())).status).toBe(404);
    expect(server!.requests.length).toBe(before);

    // B n'a pas de connexion tant qu'on ne l'enregistre pas : la connexion de A ne fuit pas.
    await db.prisma.seoWordPressConnection.delete({ where: { siteId: b.id } });
    expect((await getConn(b.id).then((r) => r.json())).configured).toBe(false);
    expect((await getConn(a.id).then((r) => r.json())).configured).toBe(true);
    expect((await pubPost(b.id, docB.id, sendBody())).status).toBe(400);
  });
});

describe("production : adresses locales refusées", () => {
  it("saveConnection et test refusent localhost quand NODE_ENV=production", async () => {
    const site = await mkSite();
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect((await put(site.id, good())).status).toBe(400);
      expect((await put(site.id, { siteUrl: "http://localhost:3000", username: "a", appPassword: "b" })).status).toBe(400);
      expect(await db.prisma.seoWordPressConnection.count()).toBe(0);
      const t = await test(site.id, good());
      expect(t.status).toBe(200);
      expect(await t.json()).toMatchObject({ ok: false, code: "BLOCKED_ADDRESS" });
      expect(server!.requests).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("étiquettes et article déjà publié", () => {
  it("ne crée aucune étiquette quand l'article est déjà publié dans WordPress", async () => {
    const site = await mkSite();
    await put(site.id, good());
    const doc = await mkDoc(site.id, "VALIDATED");
    const created = await (await pubPost(site.id, doc.id, sendBody({ newTags: [] }))).json();
    server!.state.posts[created.postId].status = "publish";
    const tagsBefore = server!.state.tags.length;
    const res = await pubPost(site.id, doc.id, sendBody({ newTags: ["Étiquette fantôme"] }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "ALREADY_LIVE" });
    expect(server!.state.tags.length).toBe(tagsBefore);
    expect(server!.requests.some((r) => r.method === "POST" && r.path.includes("/tags"))).toBe(false);
  });
});
