import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createPageRenderer, type BrowserLike, type LaunchOptions, type RenderPageLike, type RenderRequestLike } from "./render";
import type { FilteringProxy, FilteringProxyOptions } from "./render-proxy";

// Aucun vrai navigateur ici : un faux navigateur enregistre ce que le moteur lui demande.

type Handler = (arg: unknown) => unknown;

class FakePage implements RenderPageLike {
  handlers = new Map<string, Handler[]>();
  calls: string[] = [];
  closed = false;
  authArgs: { username: string; password: string } | null = null;
  scripts: string[] = [];
  bypassSw: boolean | null = null;
  constructor(private readonly script: (page: FakePage, url: string) => Promise<void> | void = () => undefined, private readonly html = "<html></html>") {}
  async setUserAgent(ua: string) { this.calls.push(`ua:${ua}`); }
  async setViewport(v: { width: number; height: number; isMobile: boolean; hasTouch: boolean }) { this.calls.push(`viewport:${v.width}x${v.height}:${v.isMobile}:${v.hasTouch}`); }
  async setRequestInterception(enabled: boolean) { this.calls.push(`interception:${enabled}`); }
  async authenticate(c: { username: string; password: string }) { this.authArgs = c; this.calls.push("authenticate"); }
  async evaluateOnNewDocument(script: string) { this.scripts.push(script); }
  setBypassServiceWorker?: (b: boolean) => Promise<void> = async (b: boolean) => { this.bypassSw = b; };
  createCDPSession?: () => Promise<{ send(method: string, params?: Record<string, unknown>): Promise<unknown> }>;
  on(event: string, handler: Handler) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]); return this; }
  async goto(url: string) { await this.script(this, url); return { status: () => 200 }; }
  async content() { return this.html; }
  url() { return "https://exemple.test/final"; }
  async close() { this.closed = true; }
  /** Simule une requête du navigateur et renvoie ce qui en a été fait. */
  async request(url: string): Promise<"continue" | "abort"> {
    let outcome: "continue" | "abort" | null = null;
    const req: RenderRequestLike = { url: () => url, continue: () => { outcome = "continue"; }, abort: () => { outcome = "abort"; } };
    for (const h of this.handlers.get("request") ?? []) h(req);
    for (let i = 0; i < 50 && outcome === null; i++) await new Promise((r) => setTimeout(r, 1));
    return outcome ?? "abort";
  }
}

function fakeBrowser(makePage: () => FakePage) {
  const pages: FakePage[] = [];
  const browser = {
    close: vi.fn(async () => undefined),
    newPage: vi.fn(async () => {
      const p = makePage();
      pages.push(p);
      return p;
    }),
  } satisfies BrowserLike;
  return { browser, pages };
}

/** Faux proxy : compte les démarrages et les fermetures sans écouter sur un port. */
function fakeProxy() {
  const closes: number[] = [];
  const starter = vi.fn(async (options: FilteringProxyOptions): Promise<FilteringProxy> => {
    void options;
    return { port: 45678, blocked: 0, stats: { blocked: 0, tunnels: 0, httpRequests: 0 }, close: async () => void closes.push(1) };
  });
  return { starter, closes };
}

const PROXY_ARGS = ["--proxy-server=http://127.0.0.1:45678", "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"];

const guard = {
  assertAllowed: vi.fn(async (url: string) => {
    if (!url.startsWith("https://exemple.test/")) throw new Error("hors domaine");
  }),
};

function build(makePage: () => FakePage, extra: Partial<Parameters<typeof createPageRenderer>[0]> = {}) {
  const { browser, pages } = fakeBrowser(makePage);
  const launcher = vi.fn(async (...[o]: [LaunchOptions]) => (void o, browser));
  const proxy = fakeProxy();
  const renderer = createPageRenderer({ executablePath: "/chemin/chromium", guard, userAgent: "UA-test", bot: "DESKTOP", launcher, proxyStarter: proxy.starter, ...extra });
  return { renderer, browser, pages, launcher, proxy };
}

describe("createPageRenderer (faux navigateur)", () => {
  it("ne lance rien avant le premier rendu, puis un seul lancement pour plusieurs pages, avec les arguments imposés", async () => {
    const { renderer, launcher, pages, proxy } = build(() => new FakePage());
    expect(launcher).not.toHaveBeenCalled();
    expect(proxy.starter).not.toHaveBeenCalled();
    await Promise.all([renderer.render("https://exemple.test/a"), renderer.render("https://exemple.test/b")]);
    await renderer.render("https://exemple.test/c");
    expect(launcher).toHaveBeenCalledTimes(1);
    expect(proxy.starter).toHaveBeenCalledTimes(1);
    expect(proxy.starter.mock.calls[0][0].domain).toBe("exemple.test"); // sans option domain : hôte de la première page
    expect(launcher.mock.calls[0][0]).toEqual({
      executablePath: "/chemin/chromium",
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--disable-extensions",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        ...PROXY_ARGS,
      ],
    });
    expect(pages).toHaveLength(3);
    expect(pages.every((p) => p.closed)).toBe(true);
  });

  it("transmet le domaine et les crochets de test au proxy", async () => {
    const hooks = { allowPort: () => true };
    const { renderer, proxy } = build(() => new FakePage(), { domain: "site.example", proxyTestHooks: hooks });
    await renderer.render("https://exemple.test/a");
    expect(proxy.starter.mock.calls[0][0]).toEqual({ domain: "site.example", testHooks: hooks });
  });

  it("applique le User-Agent et le viewport selon le robot", async () => {
    const desktop = build(() => new FakePage());
    await desktop.renderer.render("https://exemple.test/");
    expect(desktop.pages[0].calls).toEqual(expect.arrayContaining(["ua:UA-test", "viewport:1366x768:false:false", "interception:true"]));
    const mobile = build(() => new FakePage(), { bot: "MOBILE" });
    await mobile.renderer.render("https://exemple.test/");
    expect(mobile.pages[0].calls).toContain("viewport:390x844:true:true");
  });

  it("renvoie le HTML, le statut, l'URL finale et le compteur de requêtes bloquées", async () => {
    const { renderer } = build(() => new FakePage(async (p) => { await p.request("https://autre.test/x.js"); }, "<html>rendu</html>"));
    const page = await renderer.render("https://exemple.test/");
    expect(page).toMatchObject({ html: "<html>rendu</html>", status: 200, finalUrl: "https://exemple.test/final", blockedRequests: 1 });
    expect(page.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it("abandonne les requêtes hors domaine, les schémas étrangers, et tolère data: et blob:", async () => {
    const results: Record<string, string> = {};
    const { renderer } = build(() => new FakePage(async (p) => {
      for (const u of ["https://exemple.test/ok.css", "https://autre.test/pixel.gif", "ftp://exemple.test/f", "file:///etc/passwd", "data:text/plain,a", "blob:https://exemple.test/uuid"]) results[u] = await p.request(u);
    }));
    const page = await renderer.render("https://exemple.test/");
    expect(results).toEqual({
      "https://exemple.test/ok.css": "continue",
      "https://autre.test/pixel.gif": "abort",
      "ftp://exemple.test/f": "abort",
      "file:///etc/passwd": "abort",
      "data:text/plain,a": "continue",
      "blob:https://exemple.test/uuid": "continue",
    });
    expect(page.blockedRequests).toBe(3);
  });

  it("n'appelle authenticate qu'avec des identifiants, et ne les met jamais dans une erreur", async () => {
    const sans = build(() => new FakePage());
    await sans.renderer.render("https://exemple.test/");
    expect(sans.pages[0].calls).not.toContain("authenticate");

    const avec = build(() => new FakePage(), { credentials: { utilisateur: "alice-secrete", motDePasse: "mdp-tres-secret" } });
    await avec.renderer.render("https://exemple.test/");
    expect(avec.pages[0].authArgs).toEqual({ username: "alice-secrete", password: "mdp-tres-secret" });

    const echec = build(() => new FakePage(() => { throw new Error("échec avec alice-secrete et mdp-tres-secret"); }), { credentials: { utilisateur: "alice-secrete", motDePasse: "mdp-tres-secret" } });
    const err = await echec.renderer.render("https://exemple.test/").catch((e: Error) => e);
    expect((err as Error).message).toContain("Le rendu JavaScript de la page a échoué");
    expect((err as Error).message).not.toContain("alice-secrete");
    expect((err as Error).message).not.toContain("mdp-tres-secret");
  });

  it("pour une page http, n'appelle authenticate que si allowCredentialsOverHttp est vrai", async () => {
    const credentials = { utilisateur: "alice", motDePasse: "secret" };
    const refus = build(() => new FakePage(), { credentials });
    await refus.renderer.render("http://exemple.test/");
    expect(refus.pages[0].calls).not.toContain("authenticate");

    const accord = build(() => new FakePage(), { credentials, allowCredentialsOverHttp: true });
    await accord.renderer.render("http://exemple.test/");
    expect(accord.pages[0].calls).toContain("authenticate");
  });

  it("avec identifiants actifs sur une page https, abandonne toute requête http (aucun défi 401 ne vient d'une requête http)", async () => {
    const results: Record<string, string> = {};
    const permissive = { assertAllowed: vi.fn(async () => undefined) };
    const { renderer } = build(
      () => new FakePage(async (p) => {
        for (const u of ["https://exemple.test/a.css", "http://exemple.test/b.css"]) results[u] = await p.request(u);
      }),
      { guard: permissive, credentials: { utilisateur: "alice", motDePasse: "secret" } },
    );
    const page = await renderer.render("https://exemple.test/");
    expect(results).toEqual({ "https://exemple.test/a.css": "continue", "http://exemple.test/b.css": "abort" });
    expect(page.blockedRequests).toBe(1);

    // Sans identifiants, une requête http du site reste permise par la garde.
    const sans: Record<string, string> = {};
    const libre = build(() => new FakePage(async (p) => { sans.http = await p.request("http://exemple.test/b.css"); }), { guard: permissive });
    await libre.renderer.render("https://exemple.test/");
    expect(sans.http).toBe("continue");
  });

  it("enregistre le durcissement de chaque page : service workers contournés, WebRTC et WebTransport supprimés", async () => {
    const { renderer, pages } = build(() => new FakePage());
    await renderer.render("https://exemple.test/");
    expect(pages[0].bypassSw).toBe(true);
    expect(pages[0].scripts).toHaveLength(1);
    for (const name of ["serviceWorker", "register", "RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) expect(pages[0].scripts[0]).toContain(name);
  });

  it("replie sur Network.setBypassServiceWorker (CDP) si la page n'a pas setBypassServiceWorker", async () => {
    const sent: Array<[string, unknown]> = [];
    const page = new FakePage();
    page.setBypassServiceWorker = undefined;
    page.createCDPSession = async () => ({ send: async (m: string, p?: Record<string, unknown>) => void sent.push([m, p]) });
    const { renderer } = build(() => page);
    await renderer.render("https://exemple.test/");
    expect(sent).toContainEqual(["Network.setBypassServiceWorker", { bypass: true }]);
  });

  it("ferme l'onglet même si la page lève, et le navigateur reste utilisable", async () => {
    let n = 0;
    const { renderer, pages } = build(() => new FakePage(() => { if (n++ === 0) throw new Error("page plantée"); }));
    await expect(renderer.render("https://exemple.test/1")).rejects.toThrow(/échoué/);
    await expect(renderer.render("https://exemple.test/2")).resolves.toMatchObject({ status: 200 });
    expect(pages.every((p) => p.closed)).toBe(true);
  });

  it("lève une erreur de délai en français et ferme l'onglet", async () => {
    const { renderer, pages } = build(() => new FakePage(() => new Promise(() => undefined)));
    await expect(renderer.render("https://exemple.test/", { timeoutMs: 20 })).rejects.toThrow(/dépassé le délai/);
    expect(pages[0].closed).toBe(true);
  }, 15_000);

  it("replie sur le contenu déjà chargé si seul networkidle2 expire", async () => {
    const page = new FakePage();
    page.goto = async () => {
      for (const h of page.handlers.get("response") ?? []) h({ status: () => 404, request: () => ({ isNavigationRequest: () => true }) });
      const e = new Error("Navigation timeout of 10 ms exceeded");
      e.name = "TimeoutError";
      throw e;
    };
    const { renderer } = build(() => page);
    await expect(renderer.render("https://exemple.test/")).resolves.toMatchObject({ status: 404 });
  });

  it("plafonne le HTML à 5 Mio", async () => {
    const { renderer } = build(() => new FakePage(undefined, "a".repeat(6 * 1024 * 1024)));
    const page = await renderer.render("https://exemple.test/");
    expect(Buffer.byteLength(page.html)).toBe(5 * 1024 * 1024);
  });

  it("erreur française si le lancement échoue, sans chemin, proxy refermé, puis nouvel essai possible", async () => {
    const launcher = vi.fn().mockRejectedValueOnce(new Error("spawn /chemin/secret ENOENT")).mockResolvedValue(fakeBrowser(() => new FakePage()).browser);
    const proxy = fakeProxy();
    const renderer = createPageRenderer({ executablePath: "/chemin/secret", guard, userAgent: "UA", bot: "DESKTOP", launcher, proxyStarter: proxy.starter });
    const err = (await renderer.render("https://exemple.test/").catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/^Le navigateur Chromium n'a pas pu démarrer/);
    expect(err.message).not.toContain("/chemin/secret");
    expect(proxy.closes).toHaveLength(1);
    await expect(renderer.render("https://exemple.test/")).resolves.toBeDefined();
    expect(proxy.starter).toHaveBeenCalledTimes(2);
  });

  it("erreur française si le proxy ne démarre pas, sans lancer Chromium", async () => {
    const launcher = vi.fn();
    const renderer = createPageRenderer({ executablePath: "x", guard, userAgent: "UA", bot: "DESKTOP", launcher, proxyStarter: async () => { throw new Error("EADDRINUSE secret"); } });
    const err = (await renderer.render("https://exemple.test/").catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/^Le navigateur Chromium n'a pas pu démarrer/);
    expect(err.message).not.toContain("EADDRINUSE");
    expect(launcher).not.toHaveBeenCalled();
  });

  it("close() est idempotent, ne lève jamais, ferme le navigateur et le proxy une seule fois", async () => {
    const { renderer, browser, proxy } = build(() => new FakePage());
    await renderer.close(); // avant tout lancement
    await renderer.render("https://exemple.test/");
    expect(proxy.closes).toHaveLength(0);
    await renderer.close();
    await renderer.close();
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(proxy.closes).toHaveLength(1);

    const failing = build(() => new FakePage());
    failing.browser.close.mockRejectedValue(new Error("boum"));
    await failing.renderer.render("https://exemple.test/");
    await expect(failing.renderer.close()).resolves.toBeUndefined();
    expect(failing.proxy.closes).toHaveLength(1); // même si la fermeture du navigateur échoue
  });

  it("tue le processus si le navigateur ne se ferme pas en 5 s", async () => {
    vi.useFakeTimers();
    try {
      const kill = vi.fn(() => true);
      const browser: BrowserLike = { newPage: async () => new FakePage(), close: () => new Promise<void>(() => undefined), process: () => ({ kill }) };
      const proxy = fakeProxy();
      const renderer = createPageRenderer({ executablePath: "x", guard, userAgent: "UA", bot: "DESKTOP", launcher: async () => browser, proxyStarter: proxy.starter });
      await renderer.render("https://exemple.test/");
      const closing = renderer.close();
      await vi.advanceTimersByTimeAsync(5_001);
      await closing;
      expect(kill).toHaveBeenCalledWith("SIGKILL");
      expect(proxy.closes).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("n'importe pas puppeteer-core au chargement du module", () => {
    const source = readFileSync(path.join(__dirname, "render.ts"), "utf8");
    expect(source).not.toMatch(/^\s*import[^\n]*["']puppeteer-core["']/m);
    expect(source).toMatch(/await import\("puppeteer-core"\)/);
  });
});
