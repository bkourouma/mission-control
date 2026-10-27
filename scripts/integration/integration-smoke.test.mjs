import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analyzeHtml, compareSmoke, deducePages, evaluatePage, fetchPage, LIMITS, runSmoke } from "./smoke.mjs";
import { createStaticServer, resolveRoot } from "./static-server.mjs";

const TITLE = "Cabinet Dupont - Avocat en droit immobilier";
const DESC =
  "Cabinet d'avocats spécialisé en droit immobilier à Abidjan : conseil, contentieux et rédaction d'actes pour particuliers.";

const goodPage = (extra = "") =>
  `<!doctype html><html lang="fr"><head><title>${TITLE}</title>` +
  `<meta name="description" content="${DESC}">` +
  `<link rel="canonical" href="https://exemple.test/"></head><body><h1>Bienvenue</h1>${extra}</body></html>`;

const codes = (issues) => issues.map((i) => i.code).sort();

describe("analyzeHtml", () => {
  it("analyse une page normale", () => {
    const a = analyzeHtml(goodPage());
    expect(a.title).toBe(TITLE);
    expect(a.titleLength).toBe(TITLE.length);
    expect(a.description).toBe(DESC);
    expect(a.descriptionLength).toBe(DESC.length);
    expect(a.h1Count).toBe(1);
    expect(a.h1Texts).toEqual(["Bienvenue"]);
    expect(a.canonical).toBe("https://exemple.test/");
    expect(a.noindex).toBe(false);
    expect(a.robotsMeta).toBeNull();
    expect(a.lang).toBe("fr");
  });

  it("gère l'absence de title et de contenu", () => {
    const a = analyzeHtml("<html><body><p>rien</p></body></html>");
    expect(a.title).toBeNull();
    expect(a.titleLength).toBe(0);
    expect(a.description).toBeNull();
    expect(a.h1Count).toBe(0);
    expect(a.canonical).toBeNull();
    expect(a.lang).toBeNull();
    expect(analyzeHtml("<title>  </title>").title).toBeNull();
    expect(analyzeHtml(undefined).h1Count).toBe(0);
  });

  it("compte deux H1", () => {
    const a = analyzeHtml("<h1>Un</h1><H1 class='x'>Deux <b>gras</b></H1>");
    expect(a.h1Count).toBe(2);
    expect(a.h1Texts).toEqual(["Un", "Deux gras"]);
  });

  it("ignore les balises dans les commentaires, scripts et styles", () => {
    const html =
      "<!-- <h1>caché</h1><title>faux</title> --><script>const s = '<h1>js</h1><meta name=\"robots\" content=\"noindex\">';</script>" +
      "<style>/* <h1>css</h1> */</style><title>Vrai titre</title><h1>Réel</h1>";
    const a = analyzeHtml(html);
    expect(a.h1Count).toBe(1);
    expect(a.h1Texts).toEqual(["Réel"]);
    expect(a.title).toBe("Vrai titre");
    expect(a.noindex).toBe(false);
  });

  it("détecte noindex via robots et googlebot", () => {
    expect(analyzeHtml('<meta name="robots" content="noindex, follow">').noindex).toBe(true);
    expect(analyzeHtml('<meta name="ROBOTS" content="NONE">').noindex).toBe(true);
    expect(analyzeHtml('<meta name="googlebot" content="index,noindex">').noindex).toBe(true);
    expect(analyzeHtml('<meta name="robots" content="index, follow">').noindex).toBe(false);
    expect(analyzeHtml('<meta name="robots" content="index, follow">').robotsMeta).toBe("index, follow");
  });

  it("accepte les attributs dans n'importe quel ordre et tous les guillemets", () => {
    const a = analyzeHtml(
      "<META CONTENT='Une description' NAME=description><LINK href=https://x.test/a REL=canonical>" +
        '<link href="/style.css" rel="stylesheet"><HTML LANG=en>',
    );
    expect(a.description).toBe("Une description");
    expect(a.canonical).toBe("https://x.test/a");
    expect(a.lang).toBe("en");
  });

  it("décode les entités", () => {
    const a = analyzeHtml(
      '<title>Tom &amp; Jerry &quot;ok&quot; l&#39;été &#x41;</title><meta name="description" content="a &amp; b">',
    );
    expect(a.title).toBe("Tom & Jerry \"ok\" l'été A");
    expect(a.description).toBe("a & b");
  });
});

describe("evaluatePage", () => {
  const ok = () => analyzeHtml(goodPage());
  const run = (analysis, extra = {}) => evaluatePage({ path: "/", status: 200, analysis, error: null, ...extra });

  it("ne signale rien sur une page correcte", () => {
    expect(run(ok())).toEqual([]);
  });

  it("http_status et fetch_error ne produisent que l'anomalie réseau", () => {
    expect(codes(evaluatePage({ path: "/x", status: 404, analysis: analyzeHtml("<p>"), error: null }))).toEqual(["http_status"]);
    const net = evaluatePage({ path: "/x", status: null, analysis: null, error: "ECONNREFUSED" });
    expect(codes(net)).toEqual(["fetch_error"]);
    expect(net[0].level).toBe("error");
    expect(net[0].path).toBe("/x");
  });

  it("title_missing / title_length", () => {
    expect(run({ ...ok(), title: null, titleLength: 0 })[0]).toMatchObject({ code: "title_missing", level: "error" });
    expect(run({ ...ok(), titleLength: LIMITS.titleMin - 1 })[0]).toMatchObject({ code: "title_length", level: "warn" });
    expect(run({ ...ok(), titleLength: LIMITS.titleMax + 1 })[0]).toMatchObject({ code: "title_length", level: "warn" });
    expect(run({ ...ok(), titleLength: LIMITS.titleMax })).toEqual([]);
  });

  it("description_missing / description_length", () => {
    expect(run({ ...ok(), description: null, descriptionLength: 0 })[0]).toMatchObject({ code: "description_missing", level: "error" });
    expect(run({ ...ok(), descriptionLength: LIMITS.descMin - 1 })[0]).toMatchObject({ code: "description_length", level: "warn" });
    expect(run({ ...ok(), descriptionLength: LIMITS.descMax + 1 })[0]).toMatchObject({ code: "description_length", level: "warn" });
  });

  it("h1_missing / h1_multiple", () => {
    expect(run({ ...ok(), h1Count: 0 })[0]).toMatchObject({ code: "h1_missing", level: "error" });
    expect(run({ ...ok(), h1Count: 2 })[0]).toMatchObject({ code: "h1_multiple", level: "error" });
  });

  it("canonical_missing / canonical_invalid", () => {
    expect(run({ ...ok(), canonical: null })[0]).toMatchObject({ code: "canonical_missing", level: "warn" });
    expect(run({ ...ok(), canonical: "/relatif" })[0]).toMatchObject({ code: "canonical_invalid", level: "warn" });
    expect(run({ ...ok(), canonical: "ftp://x.test/" })[0].code).toBe("canonical_invalid");
    expect(run({ ...ok(), canonical: "http://127.0.0.1:3000/a" })).toEqual([]);
  });

  it("noindex", () => {
    expect(run({ ...ok(), noindex: true })[0]).toMatchObject({ code: "noindex", level: "error" });
  });

  it("les messages sont en français", () => {
    for (const issue of run({ ...ok(), title: null, h1Count: 0, noindex: true })) expect(issue.message).toMatch(/[a-zé]/i);
  });
});

describe("compareSmoke", () => {
  const issue = (path, code, level = "error") => ({ path, code, level, message: code });
  const page = (path, over = {}, status = 200) => ({
    path,
    status,
    analysis: { title: "T", description: "D", h1Count: 1, canonical: "https://x.test/", noindex: false, ...over },
  });

  it("classe nouvelles, existantes et corrigées", () => {
    const base = { issues: [issue("/", "h1_missing"), issue("/a", "title_missing")], pages: [] };
    const branch = { issues: [issue("/", "h1_missing"), issue("/b", "noindex")], pages: [] };
    const r = compareSmoke(base, branch);
    expect(r.hasBaseline).toBe(true);
    expect(r.newIssues.map((i) => `${i.path}|${i.code}`)).toEqual(["/b|noindex"]);
    expect(r.existingIssues.map((i) => `${i.path}|${i.code}`)).toEqual(["/|h1_missing"]);
    expect(r.fixedIssues.map((i) => `${i.path}|${i.code}`)).toEqual(["/a|title_missing"]);
  });

  it("sans base, toutes les anomalies sont nouvelles", () => {
    const branch = { issues: [issue("/", "h1_missing")], pages: [page("/")] };
    const r = compareSmoke(null, branch);
    expect(r.hasBaseline).toBe(false);
    expect(r.newIssues).toHaveLength(1);
    expect(r.existingIssues).toEqual([]);
    expect(r.fixedIssues).toEqual([]);
    expect(r.changes).toEqual([]);
  });

  it("relève les changements de champs, ignore les pages absentes de la base", () => {
    const base = { issues: [], pages: [page("/"), page("/a")] };
    const branch = {
      issues: [],
      pages: [
        page("/", { title: "T2", description: "D2", h1Count: 2, canonical: null, noindex: true }),
        page("/a", {}, 500),
        page("/nouvelle", { title: "Z" }),
      ],
    };
    const r = compareSmoke(base, branch);
    const fields = r.changes.filter((c) => c.path === "/").map((c) => c.field).sort();
    expect(fields).toEqual(["canonical", "description", "h1Count", "noindex", "title"]);
    expect(r.changes.find((c) => c.field === "title")).toEqual({ path: "/", field: "title", before: "T", after: "T2" });
    expect(r.changes.find((c) => c.path === "/a")).toEqual({ path: "/a", field: "status", before: 200, after: 500 });
    expect(r.changes.some((c) => c.path === "/nouvelle")).toBe(false);
  });
});

describe("deducePages", () => {
  it("pages HTML statiques", () => {
    expect(deducePages(["index.html", "about.html", "a/b/index.html", "public/x.html", "dist/c/d.html", "out\\e\\index.html"])).toEqual([
      "/a/b/",
      "/about.html",
      "/c/d.html",
      "/e/",
      "/x.html",
    ]);
  });

  it("Next.js routeur app (groupes ignorés, dynamiques non déductibles)", () => {
    expect(
      deducePages([
        "app/page.tsx",
        "app/contact/page.tsx",
        "src/app/(marketing)/tarifs/page.jsx",
        "src\\app\\blog\\[slug]\\page.tsx",
        "app/@modal/page.tsx",
        "app/layout.tsx",
        "app/a/route.ts",
      ]),
    ).toEqual(["/contact", "/tarifs"]);
  });

  it("Next.js routeur pages et Astro", () => {
    expect(
      deducePages([
        "pages/index.tsx",
        "pages/services/index.js",
        "pages/tarifs.mdx",
        "pages/_app.tsx",
        "pages/_document.tsx",
        "pages/api/hello.ts",
        "pages/[id].tsx",
        "src/pages/faq.astro",
        "src/pages/equipe/index.md",
      ]),
    ).toEqual(["/equipe", "/faq", "/services", "/tarifs"]);
  });

  it("ignore contenus, styles, composants et configuration", () => {
    expect(
      deducePages(["content/a.md", "posts/b.mdx", "blog/c.md", "src/components/Header.tsx", "styles/main.css", "next.config.js", "package.json"]),
    ).toEqual([]);
  });

  it("trie, déduplique, plafonne et ne renvoie que des chemins sûrs", () => {
    expect(deducePages(["z.html", "b.html", "z.html", "../evil.html", "a//b.html", "x/../y.html", "app/a b/page.tsx"])).toEqual(["/b.html", "/z.html"]);
    const many = Array.from({ length: 30 }, (_, i) => `p${String(i).padStart(2, "0")}.html`);
    expect(deducePages(many)).toHaveLength(15);
    expect(deducePages(many, { max: 3 })).toEqual(["/p00.html", "/p01.html", "/p02.html"]);
  });
});

// ---------------------------------------------------------------------------------------------
// Tests avec un vrai serveur local
// ---------------------------------------------------------------------------------------------

const servers = [];
const dirs = [];

async function startSite(files) {
  const root = mkdtempSync(join(tmpdir(), "smoke-site-"));
  dirs.push(root);
  const server = createStaticServer(root);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, ...name.split("/"));
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, typeof content === "function" ? content(baseUrl) : content);
  }
  return { root, baseUrl, port: server.address().port };
}

afterAll(async () => {
  await Promise.all(
    servers.map(
      (server) =>
        new Promise((done) => {
          server.close(done);
          server.closeAllConnections?.();
        }),
    ),
  );
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** Requête brute (le chemin n'est pas normalisé, contrairement à fetch). */
function raw(port, path, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("runSmoke contre un serveur local", () => {
  let good;
  beforeAll(async () => {
    good = await startSite({
      "index.html": goodPage(),
      "contact/index.html": goodPage(),
      "robots.txt": (base) => `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`,
      "sitemap.xml": '<?xml version="1.0"?><urlset><url><loc>https://exemple.test/</loc></url><url><loc>https://exemple.test/contact/</loc></url></urlset>',
    });
  });

  it("site correct : aucune erreur", async () => {
    const report = await runSmoke({ baseUrl: good.baseUrl, pages: ["/", "contact/", "/"] });
    expect(report.issues).toEqual([]);
    expect(report.errors).toBe(0);
    expect(report.warnings).toBe(0);
    expect(report.pages.map((p) => p.path)).toEqual(["/", "/contact/"]);
    expect(report.pages[0].analysis.title).toBe(TITLE);
    expect(report.robots).toMatchObject({ ok: true, disallowAll: false });
    expect(report.robots.sitemapRefs).toEqual([`${good.baseUrl}/sitemap.xml`]);
    expect(report.sitemap).toMatchObject({ ok: true, urlCount: 2 });
  });

  it("site sans robots.txt ni sitemap : anomalies", async () => {
    const site = await startSite({ "index.html": goodPage() });
    const report = await runSmoke({ baseUrl: site.baseUrl });
    expect(codes(report.issues)).toEqual(["robots_missing", "sitemap_missing"]);
    expect(report.errors).toBe(2);
    expect(report.robots.ok).toBe(false);
    expect(report.sitemap.ok).toBe(false);
  });

  it("robots.txt qui interdit tout, sitemap vide, suivi de la ligne Sitemap", async () => {
    const site = await startSite({
      "index.html": goodPage(),
      "robots.txt": (base) => `# test\nUser-agent: *\nDisallow: /\nSitemap: ${base}/plan.xml\n`,
      "plan.xml": "<urlset></urlset>",
    });
    const report = await runSmoke({ baseUrl: site.baseUrl });
    expect(codes(report.issues)).toEqual(["robots_disallow_all", "sitemap_empty"]);
    expect(report.robots.disallowAll).toBe(true);
    expect(report.sitemap).toMatchObject({ ok: true, urlCount: 0 });
  });

  it("page 404 et page sans balises", async () => {
    const site = await startSite({ "index.html": "<html><body></body></html>" });
    const report = await runSmoke({ baseUrl: site.baseUrl, pages: ["/", "/absente"] });
    const page = report.pages.find((p) => p.path === "/absente");
    expect(page.status).toBe(404);
    expect(page.analysis).toBeNull();
    expect(codes(page.issues)).toEqual(["http_status"]);
    expect(codes(report.pages[0].issues)).toEqual(["canonical_missing", "description_missing", "h1_missing", "title_missing"]);
  });

  it("serveur injoignable : fetch_error, sans lever", async () => {
    const report = await runSmoke({ baseUrl: "http://127.0.0.1:1", timeoutMs: 2000 });
    expect(report.pages[0].error).toBeTruthy();
    expect(codes(report.pages[0].issues)).toEqual(["fetch_error"]);
  });

  it("plafonne à 20 pages", async () => {
    const pages = Array.from({ length: 25 }, (_, i) => `/p${i}`);
    const report = await runSmoke({ baseUrl: good.baseUrl, pages });
    expect(report.pages).toHaveLength(20);
    expect(report.issues.filter((i) => i.code === "pages_truncated")).toHaveLength(1);
  }, 30_000);

  it("refuse un baseUrl non local", async () => {
    await expect(runSmoke({ baseUrl: "http://example.com" })).rejects.toThrow();
    await expect(runSmoke({ baseUrl: "https://127.0.0.1:3000" })).rejects.toThrow();
    await expect(runSmoke({ baseUrl: "http://127.0.0.1.evil.test:3000" })).rejects.toThrow();
    await expect(fetchPage("http://192.168.1.10:3000", "/")).rejects.toThrow(/boucle locale/);
    await expect(fetchPage("pas une url", "/")).rejects.toThrow();
  });
});

describe("fetchPage", () => {
  const res = (status, headers = {}, text = "") => ({ status, headers: new Headers(headers), body: null, text: async () => text });

  it("refuse une redirection hors origine", async () => {
    const fetchImpl = async () => res(302, { location: "http://evil.example/" });
    const page = await fetchPage("http://127.0.0.1:3000", "/", { fetchImpl });
    expect(page.error).toMatch(/hors origine/);
    expect(page.status).toBe(302);
  });

  it("suit une redirection de même origine et renseigne finalPath", async () => {
    const seen = [];
    const fetchImpl = async (url) => {
      seen.push(url);
      return seen.length === 1 ? res(301, { location: "/final?a=1" }) : res(200, { "content-type": "text/html" }, "<p>ok</p>");
    };
    const page = await fetchPage("http://localhost:3000", "/debut", { fetchImpl });
    expect(page.error).toBeNull();
    expect(page.status).toBe(200);
    expect(page.finalPath).toBe("/final?a=1");
    expect(page.body).toBe("<p>ok</p>");
    expect(page.contentType).toBe("text/html");
  });

  it("limite à 3 redirections", async () => {
    const fetchImpl = async () => res(302, { location: "/boucle" });
    const page = await fetchPage("http://[::1]:3000", "/", { fetchImpl });
    expect(page.error).toMatch(/redirections/);
  });

  it("tronque le corps, n'accepte pas un chemin vers un autre hôte, gère le délai", async () => {
    const big = await fetchPage("http://127.0.0.1:3000", "/", { maxBytes: 5, fetchImpl: async () => res(200, {}, "0123456789") });
    expect(big.body).toBe("01234");
    const other = await fetchPage("http://127.0.0.1:3000", "//evil.example/x", { fetchImpl: async () => res(200) });
    expect(other.error).toMatch(/hors origine/);
    const slow = await fetchPage("http://127.0.0.1:3000", "/", {
      timeoutMs: 30,
      fetchImpl: (url, { signal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
    });
    expect(slow.error).toMatch(/délai/);
  });
});

describe("static-server", () => {
  let site;
  beforeAll(async () => {
    site = await startSite({
      "index.html": "<h1>accueil</h1>",
      "a.html": "<h1>a</h1>",
      "docs/index.html": "<h1>docs</h1>",
      "style.css": "body{}",
      "app.js": "1",
      "data.json": "{}",
      "logo.svg": "<svg/>",
      "site.webmanifest": "{}",
      "robots.txt": "User-agent: *",
      "feed.xml": "<a/>",
      ".env": "SECRET=1",
      "404.html": "<h1>perdu</h1>",
    });
  });

  it("sert index.html, /dossier/, /page et les bons Content-Type", async () => {
    expect((await raw(site.port, "/")).body).toBe("<h1>accueil</h1>");
    expect((await raw(site.port, "/docs/")).body).toBe("<h1>docs</h1>");
    expect((await raw(site.port, "/docs")).body).toBe("<h1>docs</h1>");
    expect((await raw(site.port, "/a")).body).toBe("<h1>a</h1>");
    expect((await raw(site.port, "/a.html?x=1")).status).toBe(200);
    const types = {
      "/": "text/html; charset=utf-8",
      "/style.css": "text/css; charset=utf-8",
      "/app.js": "text/javascript; charset=utf-8",
      "/data.json": "application/json; charset=utf-8",
      "/logo.svg": "image/svg+xml",
      "/site.webmanifest": "application/manifest+json; charset=utf-8",
      "/robots.txt": "text/plain; charset=utf-8",
      "/feed.xml": "application/xml; charset=utf-8",
    };
    for (const [path, type] of Object.entries(types)) expect((await raw(site.port, path)).headers["content-type"]).toBe(type);
  });

  it("404 avec la page 404.html du site", async () => {
    const r = await raw(site.port, "/inconnu");
    expect(r.status).toBe(404);
    expect(r.body).toBe("<h1>perdu</h1>");
    const bare = await startSite({ "index.html": "x" });
    const r2 = await raw(bare.port, "/inconnu");
    expect(r2.status).toBe(404);
  });

  it("refuse la traversée de chemin", async () => {
    for (const path of ["/../secret", "/%2e%2e/secret", "/%2E%2E%2Fsecret", "/a/..%5csecret", "/..\\secret", "/%00", "/a%00.html", "/docs/../../x"]) {
      const r = await raw(site.port, path);
      expect([400, 403, 404]).toContain(r.status);
      expect(r.body).not.toContain("SECRET");
    }
    expect((await raw(site.port, "/.env")).status).toBe(404);
  });

  it("HEAD sans corps, autres méthodes en 405", async () => {
    const head = await raw(site.port, "/", "HEAD");
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
    expect(Number(head.headers["content-length"])).toBe("<h1>accueil</h1>".length);
    const post = await raw(site.port, "/", "POST");
    expect(post.status).toBe(405);
    expect(post.headers.allow).toBe("GET, HEAD");
  });

  it("resolveRoot : auto choisit le premier dossier avec index.html", () => {
    const cwd = mkdtempSync(join(tmpdir(), "smoke-root-"));
    dirs.push(cwd);
    expect(resolveRoot(cwd, "auto")).toBe(cwd);
    mkdirSync(join(cwd, "public"));
    writeFileSync(join(cwd, "public", "index.html"), "x");
    expect(resolveRoot(cwd, "auto")).toBe(join(cwd, "public"));
    mkdirSync(join(cwd, "dist"));
    expect(resolveRoot(cwd, "auto")).toBe(join(cwd, "public"));
    writeFileSync(join(cwd, "dist", "index.html"), "x");
    expect(resolveRoot(cwd, "auto")).toBe(join(cwd, "dist"));
    expect(resolveRoot(cwd, "autre")).toBe(join(cwd, "autre"));
  });
});
