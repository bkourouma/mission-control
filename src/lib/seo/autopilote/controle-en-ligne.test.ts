import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  recommendationPath,
  capturePageSnapshot,
  captureSiteSnapshot,
  compareWithBaseline,
  isPrivateHost,
  parseHtml,
  pathsToCheck,
  robotsDisallowsAll,
} from "./controle-en-ligne";
import type { PageSnapshot, SiteBaselineSnapshot } from "./types";

// ── Serveur HTTP local ───────────────────────────────────────

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
const servers: Server[] = [];

async function serve(handler: Handler): Promise<string> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
});

const LOCAL = { allowLocalSites: true, retryDelayMs: 0 };
/** Résolveur factice : aucun appel DNS réel dans les tests. */
const PUBLIC_DNS = { resolve: async () => ["93.184.216.34"], retryDelayMs: 0 };
const html = (head: string, body = "<h1>Titre</h1>") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

// ── Hôtes privés ─────────────────────────────────────────────

describe("isPrivateHost", () => {
  it.each([
    "localhost",
    "app.localhost",
    "imprimante.local",
    "127.0.0.1",
    "127.5.5.5",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.10",
    "169.254.169.254",
    "0.0.0.0",
    "[::1]",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "100.64.0.1",
    "100.127.255.254",
    "198.18.0.1",
    "64:ff9b::7f00:1",
    "::7f00:1",
    "::127.0.0.1",
    "::10.0.0.1",
    "::8.8.8.8", // ::/96 refusé en bloc (prudence)
    "0:0:0:0:0:0:7f00:1",
    "2002:7f00:1::",
    "2002:0a00:0001::5",
    "2002:c0a8:101::",
    "2002:a9fe:a9fe::",
    "2002:6440:1::",
    "[2002:7f00:1::]",
    "",
  ])("%s est refusé", (h) => expect(isPrivateHost(h)).toBe(true));

  it.each(["exemple.com", "www.exemple.com", "8.8.8.8", "172.32.0.1", "172.15.0.1", "192.169.0.1", "100.63.0.1", "100.128.0.1", "2606:4700::1111", "2002:0808:0808::", "2002:808:808::1", "2001:db8::1"])("%s est public", (h) => expect(isPrivateHost(h)).toBe(false));
});

// ── Extraction ───────────────────────────────────────────────

describe("parseHtml", () => {
  it("titre, premier H1 nettoyé, noindex et canonique", () => {
    const p = parseHtml(
      html(`<title> Mon  &amp; titre </title><meta name="robots" content="index, noindex"><link rel="canonical" href="/page/">`, `<h1 class="a">Bonjour <b>le</b>\n monde</h1><h1>Second</h1>`),
      "https://exemple.com/page/",
    );
    expect(p).toEqual({ title: "Mon & titre", h1: "Bonjour le monde", metaNoindex: true, canonical: "https://exemple.com/page/" });
  });

  it("ignore les balises dans les commentaires et les scripts", () => {
    const p = parseHtml(html(`<!-- <title>faux</title> --><script>var a = "<h1>faux</h1>";</script>`, ""), "https://exemple.com/");
    expect(p).toMatchObject({ title: null, h1: null, metaNoindex: false, canonical: null });
  });

  it("robots « index,follow » n'est pas un noindex", () => {
    expect(parseHtml(html(`<meta name="robots" content="index,follow">`), "https://e.com/").metaNoindex).toBe(false);
  });
});

describe("robotsDisallowsAll", () => {
  it("Disallow: / sous User-agent: *", () => {
    expect(robotsDisallowsAll("User-agent: *\nDisallow: /\n")).toBe(true);
    expect(robotsDisallowsAll("User-agent: Googlebot\nUser-agent: *\nDisallow: /")).toBe(true);
  });
  it("autres cas : faux", () => {
    expect(robotsDisallowsAll("User-agent: *\nDisallow: /admin\n")).toBe(false);
    expect(robotsDisallowsAll("User-agent: *\nDisallow:\n")).toBe(false);
    expect(robotsDisallowsAll("User-agent: BadBot\nDisallow: /\n\nUser-agent: *\nDisallow: /prive")).toBe(false);
    expect(robotsDisallowsAll("# Disallow: /\nUser-agent: *\nAllow: /")).toBe(false);
  });
});

// ── capturePageSnapshot ──────────────────────────────────────

describe("capturePageSnapshot", () => {
  it("lit statut, titre, H1, noindex (meta) et canonique", async () => {
    const base = await serve((_req, res) => {
      res.setHeader("content-type", "text/html");
      res.end(html(`<title>Accueil</title><meta name="robots" content="noindex"><link rel="canonical" href="https://exemple.com/">`));
    });
    const snap = await capturePageSnapshot(`${base}/`, undefined, LOCAL);
    expect(snap).toMatchObject({ url: `${base}/`, status: 200, title: "Accueil", h1: "Titre", noindex: true, canonical: "https://exemple.com/", error: null });
  });

  it("noindex par l'en-tête X-Robots-Tag", async () => {
    const base = await serve((_req, res) => {
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      res.end(html("<title>T</title>"));
    });
    expect((await capturePageSnapshot(`${base}/`, undefined, LOCAL)).noindex).toBe(true);
  });

  it("un 404 est rendu tel quel, sans erreur", async () => {
    const base = await serve((_req, res) => {
      res.statusCode = 404;
      res.end(html("<title>Introuvable</title>"));
    });
    expect(await capturePageSnapshot(`${base}/x`, undefined, LOCAL)).toMatchObject({ status: 404, error: null });
  });

  it("n'envoie ni cookie ni en-tête secret, avec un User-Agent explicite", async () => {
    let seen: IncomingMessage["headers"] = {};
    const base = await serve((req, res) => {
      seen = req.headers;
      res.end(html("<title>T</title>"));
    });
    await capturePageSnapshot(`${base}/`, undefined, LOCAL);
    expect(seen.cookie).toBeUndefined();
    expect(seen.authorization).toBeUndefined();
    expect(String(seen["user-agent"])).toContain("MissionControl");
  });

  it("suit une redirection du même domaine", async () => {
    const base = await serve((req, res) => {
      if (req.url === "/ancien") {
        res.statusCode = 301;
        res.setHeader("location", "/nouveau");
        res.end();
      } else res.end(html("<title>Nouveau</title>"));
    });
    expect(await capturePageSnapshot(`${base}/ancien`, undefined, LOCAL)).toMatchObject({ status: 200, title: "Nouveau" });
  });

  it("refuse une redirection vers un autre domaine", async () => {
    const base = await serve((_req, res) => {
      res.statusCode = 302;
      res.setHeader("location", "http://localhost:1/ailleurs");
      res.end();
    });
    const snap = await capturePageSnapshot(`${base}/`, undefined, LOCAL);
    expect(snap.status).toBeNull();
    expect(snap.error).toContain("autre domaine");
  });

  it("revérifie chaque saut : une redirection intermédiaire vers un autre domaine est refusée", async () => {
    const base = await serve((req, res) => {
      res.statusCode = 302;
      res.setHeader("location", req.url === "/a" ? "/b" : "http://localhost:1/c");
      res.end();
    });
    expect((await capturePageSnapshot(`${base}/a`, undefined, LOCAL)).error).toContain("autre domaine");
  });

  it("limite à 5 redirections", async () => {
    let hits = 0;
    const base = await serve((_req, res) => {
      hits++;
      res.statusCode = 302;
      res.setHeader("location", "/boucle");
      res.end();
    });
    const snap = await capturePageSnapshot(`${base}/boucle`, undefined, LOCAL);
    expect(snap.error).toContain("redirections");
    expect(hits).toBe(6);
  });

  it("un 5xx transitoire est réessayé une fois", async () => {
    let hits = 0;
    const base = await serve((_req, res) => {
      hits++;
      if (hits === 1) {
        res.statusCode = 503;
        res.end("indisponible");
      } else res.end(html("<title>Revenu</title>"));
    });
    expect(await capturePageSnapshot(`${base}/`, undefined, LOCAL)).toMatchObject({ status: 200, title: "Revenu" });
    expect(hits).toBe(2);
  });

  it("un 5xx persistant est rendu après un seul nouvel essai", async () => {
    let hits = 0;
    const base = await serve((_req, res) => {
      hits++;
      res.statusCode = 500;
      res.end("erreur");
    });
    expect(await capturePageSnapshot(`${base}/`, undefined, LOCAL)).toMatchObject({ status: 500, error: null });
    expect(hits).toBe(2);
  });

  it("une erreur réseau est réessayée une fois puis signalée", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("ECONNRESET"));
    const snap = await capturePageSnapshot("http://127.0.0.1:9/", fetchImpl as unknown as typeof fetch, LOCAL);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(snap).toMatchObject({ status: null });
    expect(snap.error).toContain("ECONNRESET");
  });

  it("tronque un corps de plus de 2 Mo sans échouer", async () => {
    const base = await serve((_req, res) => {
      res.write(html("<title>Gros</title>", ""));
      res.write("x".repeat(3 * 1024 * 1024));
      res.end("<h1>Trop loin</h1>");
    });
    const snap = await capturePageSnapshot(`${base}/`, undefined, LOCAL);
    expect(snap).toMatchObject({ status: 200, title: "Gros", h1: null, error: null });
  });

  it("refuse les hôtes locaux ou privés et http sans l'option réservée aux tests", async () => {
    const fetchImpl = vi.fn();
    for (const url of ["https://127.0.0.1/", "https://localhost/", "https://192.168.1.5/", "https://10.0.0.8/x", "https://[::1]/", "https://169.254.169.254/latest", "http://exemple.com/"]) {
      const snap = await capturePageSnapshot(url, fetchImpl as unknown as typeof fetch);
      expect(snap.status, url).toBeNull();
      expect(snap.error, url).toContain("refusée");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuse une redirection vers http", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 301, headers: { location: "http://exemple.com/" } }));
    const snap = await capturePageSnapshot("https://exemple.com/", fetchImpl as unknown as typeof fetch, PUBLIC_DNS);
    expect(snap.error).toContain("refusée");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("résolution DNS avant interrogation", () => {
  const okFetch = () => vi.fn().mockImplementation(async () => new Response(html("<title>T</title>"), { status: 200 }));

  it("un nom public qui se résout vers une adresse privée est refusé, sans requête", async () => {
    for (const address of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "192.168.1.1", "100.64.1.1", "::1", "fd00::5", "fe80::1", "64:ff9b::a00:1", "::ffff:10.0.0.1", "0:0:0:0:0:0:0:1"]) {
      const fetchImpl = okFetch();
      const snap = await capturePageSnapshot("https://pirate.exemple.com/", fetchImpl as unknown as typeof fetch, { resolve: async () => [address], retryDelayMs: 0 });
      expect(snap.status, address).toBeNull();
      expect(snap.error, address).toContain("adresse locale ou privée");
      expect(fetchImpl, address).not.toHaveBeenCalled();
    }
  });

  it("une seule adresse privée parmi plusieurs suffit à refuser", async () => {
    const fetchImpl = okFetch();
    const snap = await capturePageSnapshot("https://exemple.com/", fetchImpl as unknown as typeof fetch, { resolve: async () => ["93.184.216.34", "10.1.1.1"], retryDelayMs: 0 });
    expect(snap.error).toContain("refusée");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("adresses publiques : la requête part", async () => {
    const fetchImpl = okFetch();
    const snap = await capturePageSnapshot("https://exemple.com/", fetchImpl as unknown as typeof fetch, { resolve: async () => ["93.184.216.34", "2606:4700::1111"], retryDelayMs: 0 });
    expect(snap).toMatchObject({ status: 200, title: "T" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("échec ou absence de résolution : page injoignable, sans requête", async () => {
    const fetchImpl = okFetch();
    const a = await capturePageSnapshot("https://exemple.com/", fetchImpl as unknown as typeof fetch, {
      resolve: async () => {
        throw new Error("ENOTFOUND");
      },
      retryDelayMs: 0,
    });
    const b = await capturePageSnapshot("https://exemple.com/", fetchImpl as unknown as typeof fetch, { resolve: async () => [], retryDelayMs: 0 });
    expect(a.error).toContain("ENOTFOUND");
    expect(b.status).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("revérifié à chaque saut de redirection (même domaine, hôte différent : www)", async () => {
    const resolved: string[] = [];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "https://www.exemple.com/" } }))
      .mockResolvedValue(new Response(html("<title>T</title>"), { status: 200 }));
    const snap = await capturePageSnapshot("https://exemple.com/", fetchImpl as unknown as typeof fetch, {
      resolve: async (h) => {
        resolved.push(h);
        return h.startsWith("www.") ? ["10.0.0.9"] : ["93.184.216.34"];
      },
      retryDelayMs: 0,
    });
    expect(resolved).toEqual(["exemple.com", "www.exemple.com"]);
    expect(snap.error).toContain("Redirection refusée");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("allowLocalSites court-circuite la résolution", async () => {
    const resolve = vi.fn();
    const base = await serve((_req, res) => res.end(html("<title>Local</title>")));
    const snap = await capturePageSnapshot(`${base}/`, undefined, { ...LOCAL, resolve });
    expect(snap.status).toBe(200);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("captureSiteSnapshot : nom public vers adresse privée, le site est injoignable", async () => {
    const fetchImpl = okFetch();
    await expect(captureSiteSnapshot("https://exemple.com", ["/", "/a"], { fetch: fetchImpl as unknown as typeof fetch, resolve: async () => ["10.0.0.1"], retryDelayMs: 0 })).rejects.toThrow(/injoignable/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

// ── pathsToCheck ─────────────────────────────────────────────

describe("pathsToCheck", () => {
  it("« / » en premier, pages clés, page de la recommandation, sans doublon", () => {
    expect(pathsToCheck("exemple.com", ["/tarifs", "contact", "/", "/tarifs#haut"], "https://www.exemple.com/blog/article?x=1#ancre")).toEqual([
      "/",
      "/tarifs",
      "/contact",
      "/blog/article?x=1",
    ]);
  });

  it("écarte les adresses d'un autre domaine et les schémas étrangers", () => {
    expect(
      pathsToCheck("Exemple.com", ["https://autre.com/page", "//autre.com/x", "mailto:a@b.c", "javascript:alert(1)", "https://exemple.com/ok", "https://sous.exemple.com/x"], "https://pirate.net/a"),
    ).toEqual(["/", "/ok"]);
  });

  it("même hôte (www, casse, port implicite) ramené au chemin ; autre hôte ou schéma non http(s) ignoré", () => {
    expect(
      pathsToCheck("exemple.com", ["https://WWW.Exemple.com/Tarifs", "http://exemple.com:80/contact?a=1", "https://exemple.com:443/faq", "ftp://exemple.com/x", "file:///etc/passwd", "https://exemple.com.pirate.net/p", "https://exemple.org/p"], null),
    ).toEqual(["/", "/Tarifs", "/contact?a=1", "/faq"]);
  });

  it("aucune requête sortante vers un autre hôte : seul le domaine du site est interrogé", async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => new Response(html("<title>T</title>"), { status: 200 }));
    const paths = pathsToCheck("exemple.com", ["https://autre.com/page", "https://www.exemple.com/tarifs"], "https://pirate.net/a");
    await captureSiteSnapshot("https://exemple.com", paths, { fetch: fetchImpl as unknown as typeof fetch, resolve: async () => ["93.184.216.34"], retryDelayMs: 0 });
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(new Set(urls.map((u) => new URL(u).host))).toEqual(new Set(["exemple.com"]));
    expect(urls).toContain("https://exemple.com/tarifs");
  });

  it("page de la recommandation relative ou égale à une page clé", () => {
    expect(pathsToCheck("exemple.com", ["/a"], "/a")).toEqual(["/", "/a"]);
    expect(pathsToCheck("exemple.com", [], "services/seo")).toEqual(["/", "/services/seo"]);
    expect(pathsToCheck("exemple.com", [], null)).toEqual(["/"]);
  });

  it("plafonne à 15 chemins en gardant la page de la recommandation", () => {
    const keys = Array.from({ length: 40 }, (_, i) => `/p${i}`);
    const out = pathsToCheck("exemple.com", keys, "/cible");
    expect(out).toHaveLength(15);
    expect(out[0]).toBe("/");
    expect(out.at(-1)).toBe("/cible");
  });

  it("neutralise la remontée de chemin", () => {
    expect(pathsToCheck("exemple.com", ["/../../etc/passwd"], null)).toEqual(["/", "/etc/passwd"]);
  });
});

// ── captureSiteSnapshot ──────────────────────────────────────

describe("captureSiteSnapshot", () => {
  const site =
    (extra: Record<string, string> = {}): Handler =>
    (req, res) => {
      const entry = extra[req.url ?? ""];
      if (entry !== undefined) {
        res.end(entry);
        return;
      }
      if (req.url === "/" || req.url === "/a") res.end(html(`<title>Page ${req.url}</title>`));
      else {
        res.statusCode = 404;
        res.end("introuvable");
      }
    };

  it("capture les pages, le sitemap (balises loc) et robots.txt", async () => {
    const base = await serve(
      site({
        "/sitemap.xml": `<urlset><url><loc>https://e.com/</loc></url><url><loc>https://e.com/a</loc></url><url><loc>https://e.com/b</loc></url></urlset>`,
        "/robots.txt": "User-agent: *\nDisallow: /\n",
      }),
    );
    const snap = await captureSiteSnapshot(base, ["/", "/a", "/absente"], { ...LOCAL, now: new Date("2026-10-31T10:00:00Z") });
    expect(snap.takenAt).toBe("2026-10-31T10:00:00.000Z");
    expect(snap.pages.map((p) => [p.url.replace(base, ""), p.status])).toEqual([
      ["/", 200],
      ["/a", 200],
      ["/absente", 404],
    ]);
    expect(snap.sitemap).toEqual({ status: 200, urlCount: 3 });
    expect(snap.robots).toEqual({ status: 200, disallowAll: true });
  });

  it("index de sitemaps : somme des sitemaps du domaine, sans suivre un autre domaine", async () => {
    const base = await serve((req, res) => {
      const origin = `http://${req.headers.host}`;
      if (req.url === "/sitemap.xml") {
        res.end(`<sitemapindex><sitemap><loc>${origin}/s1.xml</loc></sitemap><sitemap><loc>http://localhost:1/s2.xml</loc></sitemap></sitemapindex>`);
      } else if (req.url === "/s1.xml") res.end(`<urlset><url><loc>a</loc></url><url><loc>b</loc></url></urlset>`);
      else if (req.url === "/") res.end(html("<title>T</title>"));
      else {
        res.statusCode = 404;
        res.end();
      }
    });
    const snap = await captureSiteSnapshot(base, ["/"], LOCAL);
    expect(snap.sitemap).toEqual({ status: 200, urlCount: 2 });
    expect(snap.robots).toEqual({ status: 404, disallowAll: false });
  });

  it("un chemin qui sortirait du domaine est signalé sans requête", async () => {
    const base = await serve(site());
    const snap = await captureSiteSnapshot(base, ["/", "//autre.com/x"], LOCAL);
    expect(snap.pages[1]).toMatchObject({ status: null });
    expect(snap.pages[1]!.error).toContain("hors du domaine");
  });

  it("lève si l'origine est refusée", async () => {
    await expect(captureSiteSnapshot("https://192.168.0.1", ["/"], {})).rejects.toThrow(/refusée/);
    await expect(captureSiteSnapshot("http://exemple.com", ["/"], {})).rejects.toThrow(/refusée/);
    await expect(captureSiteSnapshot("pas une adresse", ["/"], {})).rejects.toThrow();
  });

  it("lève si toutes les pages sont injoignables", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("ENOTFOUND"));
    await expect(captureSiteSnapshot("https://exemple.com", ["/", "/a"], { fetch: fetchImpl as unknown as typeof fetch, ...PUBLIC_DNS })).rejects.toThrow(/injoignable/);
  });

  it("ne lève pas si une seule page est injoignable", async () => {
    const base = await serve(site());
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/a")) throw new Error("coupé");
      return fetch(input, init);
    }) as typeof fetch;
    const snap = await captureSiteSnapshot(base, ["/", "/a"], { ...LOCAL, fetch: fetchImpl });
    expect(snap.pages[0]!.status).toBe(200);
    expect(snap.pages[1]).toMatchObject({ status: null });
  });
});

// ── compareWithBaseline ──────────────────────────────────────

const ORIGIN = "https://exemple.com";
const page = (path: string, over: Partial<PageSnapshot> = {}): PageSnapshot => ({
  url: `${ORIGIN}${path}`,
  status: 200,
  title: "Titre",
  h1: "H1",
  noindex: false,
  canonical: `${ORIGIN}${path}`,
  error: null,
  ...over,
});
const snapshot = (pages: PageSnapshot[], over: Partial<SiteBaselineSnapshot> = {}): SiteBaselineSnapshot => ({
  takenAt: "2026-10-31T10:00:00.000Z",
  pages,
  sitemap: { status: 200, urlCount: 100 },
  robots: { status: 200, disallowAll: false },
  ...over,
});
const failing = (f: ReturnType<typeof compareWithBaseline>) => f.filter((x) => !x.ok).map((x) => `${x.check}${x.url.replace(ORIGIN, "")}`);

describe("compareWithBaseline", () => {
  it("rien n'a changé : tous les constats sont bons, un constat par contrôle", () => {
    const s = snapshot([page("/"), page("/a")]);
    const f = compareWithBaseline(s, s);
    expect(failing(f)).toEqual([]);
    expect(f.filter((x) => x.url === `${ORIGIN}/`).map((x) => x.check)).toEqual(["PAGE_STATUS", "PAGE_5XX", "PAGE_TITLE", "PAGE_H1", "PAGE_NOINDEX"]);
    expect(f.filter((x) => x.check === "SITEMAP" || x.check === "ROBOTS")).toHaveLength(2);
  });

  it("page qui répond 404 ou 500 maintenant, alors qu'elle répondait avant", () => {
    const f = compareWithBaseline(snapshot([page("/a"), page("/b")]), snapshot([page("/a", { status: 404 }), page("/b", { status: 503, title: null, h1: null })]));
    expect(failing(f)).toEqual(["PAGE_STATUS/a", "PAGE_STATUS/b", "PAGE_5XX/b"]);
  });

  it("page injoignable maintenant", () => {
    const f = compareWithBaseline(snapshot([page("/a")]), snapshot([page("/a", { status: null, error: "Page injoignable : coupé" })]));
    expect(failing(f)).toEqual(["PAGE_STATUS/a"]);
    expect(f.find((x) => x.check === "PAGE_STATUS")!.message).toContain("injoignable");
  });

  it("un défaut déjà présent avant n'est pas imputé", () => {
    const before = snapshot([page("/a", { status: 404, title: null, h1: null }), page("/b", { status: 500 })]);
    const after = snapshot([page("/a", { status: 404, title: null, h1: null }), page("/b", { status: 500 })]);
    expect(failing(compareWithBaseline(before, after))).toEqual([]);
  });

  it("titre ou H1 disparus alors qu'ils existaient", () => {
    const f = compareWithBaseline(snapshot([page("/a")]), snapshot([page("/a", { title: null, h1: null })]));
    expect(failing(f)).toEqual(["PAGE_TITLE/a", "PAGE_H1/a"]);
  });

  it("titre déjà absent avant : non imputé ; page sans référence : contrôle absolu", () => {
    const before = snapshot([page("/a", { title: null })]);
    const after = snapshot([page("/a", { title: null }), page("/nouvelle", { title: null, h1: null })]);
    expect(failing(compareWithBaseline(before, after))).toEqual(["PAGE_TITLE/nouvelle", "PAGE_H1/nouvelle"]);
  });

  it("noindex apparu, ou déjà présent avant", () => {
    expect(failing(compareWithBaseline(snapshot([page("/a")]), snapshot([page("/a", { noindex: true })])))).toEqual(["PAGE_NOINDEX/a"]);
    expect(failing(compareWithBaseline(snapshot([page("/a", { noindex: true })]), snapshot([page("/a", { noindex: true })])))).toEqual([]);
    expect(failing(compareWithBaseline(snapshot([]), snapshot([page("/nouvelle", { noindex: true })])))).toEqual(["PAGE_NOINDEX/nouvelle"]);
  });

  it("canonique déplacée ou vidée", () => {
    const before = snapshot([page("/a")]);
    expect(failing(compareWithBaseline(before, snapshot([page("/a", { canonical: `${ORIGIN}/ailleurs` })])))).toEqual(["PAGE_NOINDEX/a"]);
    expect(failing(compareWithBaseline(before, snapshot([page("/a", { canonical: null })])))).toEqual(["PAGE_NOINDEX/a"]);
    expect(failing(compareWithBaseline(before, snapshot([page("/a", { canonical: `${ORIGIN}/a/` })])))).toEqual([]);
    expect(failing(compareWithBaseline(snapshot([page("/a", { canonical: null })]), snapshot([page("/a")])))).toEqual([]);
  });

  it("une page 404 maintenant n'est pas jugée sur son titre", () => {
    const f = compareWithBaseline(snapshot([page("/a")]), snapshot([page("/a", { status: 404, title: null, h1: null })]));
    expect(failing(f)).toEqual(["PAGE_STATUS/a"]);
  });

  it("références en chemin relatif ou en adresse complète se retrouvent", () => {
    const before = snapshot([page("/a", { url: "/a" })]);
    expect(failing(compareWithBaseline(before, snapshot([page("/a", { title: null })])))).toEqual(["PAGE_TITLE/a"]);
  });

  it("page de la recommandation : doit répondre 200 quoi que dise la référence (page créée par la PR)", () => {
    const before = snapshot([page("/"), page("/nouvelle", { status: 404, title: null, h1: null, canonical: null })]);
    const after404 = snapshot([page("/"), page("/nouvelle", { status: 404, title: null, h1: null, canonical: null })]);
    // Sans exigence : défaut déjà présent, non imputé.
    expect(failing(compareWithBaseline(before, after404))).toEqual([]);
    // Avec exigence : échec.
    expect(failing(compareWithBaseline(before, after404, { requiredPaths: ["/nouvelle"] }))).toEqual(["PAGE_STATUS/nouvelle"]);
    // Elle répond 200 maintenant : bon.
    const ok = snapshot([page("/"), page("/nouvelle")]);
    expect(failing(compareWithBaseline(before, ok, { requiredPaths: ["/nouvelle"] }))).toEqual([]);
    // Sans référence du tout et page 500 : échec aussi.
    expect(failing(compareWithBaseline(snapshot([]), snapshot([page("/nouvelle", { status: 500 })]), { requiredPaths: ["/nouvelle"] }))).toEqual(["PAGE_STATUS/nouvelle", "PAGE_5XX/nouvelle"]);
  });

  it("page de la recommandation absente de l'instantané : échec ; les autres pages gardent l'exemption", () => {
    const before = snapshot([page("/"), page("/b", { status: 404 })]);
    const after = snapshot([page("/"), page("/b", { status: 404 })]);
    expect(failing(compareWithBaseline(before, after, { requiredPaths: ["/introuvable"] }))).toEqual(["PAGE_STATUS/introuvable"]);
    expect(failing(compareWithBaseline(before, after, { requiredPaths: ["/"] }))).toEqual([]);
  });

  it("canonique de la page de la recommandation : déplacement dans le domaine accepté, vidée ou hors domaine refusé", () => {
    const before = snapshot([page("/a"), page("/b")]);
    const moved = (path: string, canonical: string | null) => snapshot([page("/a", { canonical: `${ORIGIN}/a` }), page(path, { canonical })]);
    expect(failing(compareWithBaseline(before, moved("/b", `${ORIGIN}/ailleurs`), { requiredPaths: ["/b"] }))).toEqual([]);
    expect(failing(compareWithBaseline(before, moved("/b", `${ORIGIN}/ailleurs`)))).toEqual(["PAGE_NOINDEX/b"]);
    expect(failing(compareWithBaseline(before, moved("/b", null), { requiredPaths: ["/b"] }))).toEqual(["PAGE_NOINDEX/b"]);
    expect(failing(compareWithBaseline(before, moved("/b", "https://autre.com/b"), { requiredPaths: ["/b"] }))).toEqual(["PAGE_NOINDEX/b"]);
    // noindex reste une régression même pour la page requise.
    expect(failing(compareWithBaseline(before, snapshot([page("/a"), page("/b", { noindex: true })]), { requiredPaths: ["/b"] }))).toEqual(["PAGE_NOINDEX/b"]);
  });

  it("sitemap : plus accessible, nettement plus petit (< 50 %), ou stable", () => {
    const before = snapshot([page("/")]);
    expect(failing(compareWithBaseline(before, snapshot([page("/")], { sitemap: { status: 404, urlCount: null } })))).toEqual(["SITEMAP/sitemap.xml"]);
    expect(failing(compareWithBaseline(before, snapshot([page("/")], { sitemap: { status: 200, urlCount: 49 } })))).toEqual(["SITEMAP/sitemap.xml"]);
    expect(failing(compareWithBaseline(before, snapshot([page("/")], { sitemap: { status: 200, urlCount: 50 } })))).toEqual([]);
    expect(failing(compareWithBaseline(snapshot([page("/")], { sitemap: { status: 404, urlCount: null } }), snapshot([page("/")], { sitemap: { status: 404, urlCount: null } })))).toEqual([]);
  });

  it("robots : Disallow: / apparu, ou inaccessible alors qu'il l'était", () => {
    const before = snapshot([page("/")]);
    expect(failing(compareWithBaseline(before, snapshot([page("/")], { robots: { status: 200, disallowAll: true } })))).toEqual(["ROBOTS/robots.txt"]);
    expect(failing(compareWithBaseline(before, snapshot([page("/")], { robots: { status: null, disallowAll: false } })))).toEqual(["ROBOTS/robots.txt"]);
    expect(failing(compareWithBaseline(snapshot([page("/")], { robots: { status: 200, disallowAll: true } }), snapshot([page("/")], { robots: { status: 200, disallowAll: true } })))).toEqual([]);
    expect(failing(compareWithBaseline(snapshot([page("/")], { robots: { status: 404, disallowAll: false } }), snapshot([page("/")], { robots: { status: 404, disallowAll: false } })))).toEqual([]);
  });
});

describe("recommendationPath", () => {
  it("chemin de la page du même domaine, sinon null", () => {
    expect(recommendationPath("exemple.com", "https://www.exemple.com/blog/x?y=1#a")).toBe("/blog/x?y=1");
    expect(recommendationPath("exemple.com", "services")).toBe("/services");
    expect(recommendationPath("exemple.com", "/")).toBe("/");
    expect(recommendationPath("exemple.com", "https://autre.com/x")).toBeNull();
    expect(recommendationPath("exemple.com", null)).toBeNull();
  });
});
