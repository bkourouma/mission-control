import { existsSync } from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGuardedFetcher } from "./fetch-guard";
import { createPageRenderer } from "./render";
import { startFilteringProxy, type FilteringProxy } from "./render-proxy";

// Tests avec un vrai Chromium (ou Chrome/Edge) : ignorés si aucun exécutable n'est trouvé. Serveurs locaux 127.0.0.1 uniquement.

const CANDIDATES = [
  process.env.AUDIT_CHROMIUM_PATH,
  "/usr/bin/chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];
const executablePath = CANDIDATES.find((p): p is string => !!p && existsSync(p)) ?? null;

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
}

function isListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => {
      s.destroy();
      resolve(true);
    });
    s.on("error", () => resolve(false));
  });
}

describe.skipIf(!executablePath)("createPageRenderer (vrai Chromium)", () => {
  let site: http.Server;
  let outside: http.Server;
  let sitePort = 0;
  let outsidePort = 0;
  let outsideHits = 0;
  let siteSawOutsideScript = false;

  beforeAll(async () => {
    outside = http.createServer((_req, res) => {
      outsideHits += 1;
      res.setHeader("content-type", "application/javascript");
      res.end("document.title = 'pirate';");
    });
    outsidePort = await listen(outside);
    site = http.createServer((req, res) => {
      if (req.url === "/app.js") {
        res.setHeader("content-type", "application/javascript");
        res.end("document.title = 'Titre construit'; const a = document.createElement('a'); a.href = '/contact'; a.textContent = 'Contact construit'; document.body.appendChild(a);");
        return;
      }
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html><head><title>Brut</title></head><body><p>Page brute</p><script src="/app.js"></script><script src="http://localhost:${outsidePort}/pirate.js"></script></body></html>`);
      siteSawOutsideScript = true;
    });
    sitePort = await listen(site);
  });

  afterAll(async () => {
    site.closeAllConnections();
    outside.closeAllConnections();
    await Promise.all([new Promise((r) => site.close(r)), new Promise((r) => outside.close(r))]);
  });

  it("rend le contenu construit par JavaScript, bloque l'hors domaine et ferme le navigateur", async () => {
    const hooks = { lookup: async () => [{ address: "127.0.0.1", family: 4 as const }], allowAddress: () => true, allowPort: (p: number) => p === sitePort };
    const guard = createGuardedFetcher({ domain: "127.0.0.1", userAgent: "UA-test", testHooks: hooks });
    const renderer = createPageRenderer({ executablePath: executablePath!, guard, userAgent: "UA-test", bot: "DESKTOP", defaultTimeoutMs: 20_000, domain: "127.0.0.1", proxyTestHooks: hooks });
    try {
      const page = await renderer.render(`http://127.0.0.1:${sitePort}/`);
      expect(siteSawOutsideScript).toBe(true);
      expect(page.status).toBe(200);
      expect(page.html).toContain("<title>Titre construit</title>");
      expect(page.html).toContain("Contact construit");
      expect(page.html).toContain('href="/contact"');
      expect(page.blockedRequests).toBeGreaterThanOrEqual(1);
      expect(outsideHits).toBe(0);
      expect(page.finalUrl).toBe(`http://127.0.0.1:${sitePort}/`);
      // Un second rendu réutilise le même navigateur.
      await expect(renderer.render(`http://127.0.0.1:${sitePort}/`)).resolves.toMatchObject({ status: 200 });
    } finally {
      await renderer.close();
    }
  }, 60_000);

  it("ferme réellement le processus : il se termine après close()", async () => {
    // Le processus appartient à ce test : on le lance via un lanceur qui observe son état.
    const hooks = { lookup: async () => [{ address: "127.0.0.1", family: 4 as const }], allowAddress: () => true, allowPort: (p: number) => p === sitePort };
    const guard = createGuardedFetcher({ domain: "127.0.0.1", userAgent: "UA-test", testHooks: hooks });
    let killedPid: number | null = null;
    let exited = false;
    const renderer = createPageRenderer({
      executablePath: executablePath!,
      guard,
      userAgent: "UA-test",
      bot: "MOBILE",
      domain: "127.0.0.1",
      proxyTestHooks: hooks,
      launcher: async (options) => {
        const puppeteer = await import("puppeteer-core");
        const browser = await puppeteer.launch(options);
        const proc = browser.process();
        killedPid = proc?.pid ?? null;
        proc?.once("exit", () => { exited = true; });
        return browser as never;
      },
    });
    await renderer.render(`http://127.0.0.1:${sitePort}/`);
    expect(killedPid).not.toBeNull();
    await renderer.close();
    for (let i = 0; i < 300 && !exited; i++) await new Promise((r) => setTimeout(r, 100)); // jusqu'à 30 s : sous charge (suite complète) Chromium met du temps à sortir
    expect(exited).toBe(true);
  }, 60_000);

  // ───────────── Tentatives de contournement : le service « interne » ne doit recevoir AUCUNE connexion ─────────────

  describe.each([
    { nom: "garde Puppeteer + proxy", guardLaxiste: false },
    { nom: "proxy seul (garde Puppeteer désactivée)", guardLaxiste: true },
  ])("service interne 127.0.0.1 hors du site ($nom)", ({ guardLaxiste }) => {
    const SITE_NAME = "site.localhost"; // nom fictif résolu en 127.0.0.1 par le PROXY ; « .localhost » est un contexte sûr (service workers possibles)
    let internal: http.Server;
    let internalPort = 0;
    let internalTouches: string[] = [];
    let internalConnections = 0;
    let siteB: http.Server;
    let siteBPort = 0;

    beforeAll(async () => {
      internal = http.createServer((req, res) => {
        internalTouches.push(`HTTP ${req.method} ${req.url}`);
        res.setHeader("access-control-allow-origin", "*");
        res.end("secret");
      });
      internal.on("upgrade", (req, socket) => {
        internalTouches.push(`UPGRADE ${req.url}`);
        socket.destroy();
      });
      internal.on("connection", () => {
        internalConnections += 1;
      });
      internalPort = await listen(internal);

      siteB = http.createServer((req, res) => {
        if (req.url === "/sw.js") {
          res.setHeader("content-type", "application/javascript");
          res.end(`self.addEventListener("install", () => { fetch("http://127.0.0.1:${internalPort}/from-sw", { mode: "no-cors" }).catch(() => {}); self.skipWaiting(); });
self.addEventListener("message", () => { fetch("http://127.0.0.1:${internalPort}/from-sw-message", { mode: "no-cors" }).catch(() => {}); });`);
          return;
        }
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end(`<!doctype html><html><head><title>Site</title></head><body><p id="statique">Page du site</p>
<script>
const I = "127.0.0.1:${internalPort}";
const attempt = (f) => { try { const r = f(); if (r && r.catch) r.catch(() => {}); } catch (e) {} };
attempt(() => new WebSocket("ws://" + I + "/from-ws"));
attempt(() => fetch("http://" + I + "/from-fetch-ip", { mode: "no-cors" }));
attempt(() => fetch("http://interne.test:${internalPort}/from-fetch-name", { mode: "no-cors" }));
attempt(() => new Worker(URL.createObjectURL(new Blob(['fetch("http://127.0.0.1:${internalPort}/from-worker", { mode: "no-cors" }).catch(() => {});']))));
attempt(() => { const f = document.createElement("iframe"); f.src = "http://" + I + "/from-iframe"; document.body.appendChild(f); });
attempt(() => navigator.sendBeacon("http://" + I + "/from-beacon", "x"));
attempt(() => new EventSource("http://" + I + "/from-sse"));
attempt(() => { const i = new Image(); i.src = "http://" + I + "/from-img"; });
attempt(() => navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then((r) => r.active.postMessage("go")));
attempt(() => new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${internalPort}" }] }).createDataChannel("x"));
attempt(() => new WebTransport("https://127.0.0.1:${internalPort}/wt"));
const add = (id, text) => { const p = document.createElement("p"); p.id = id; p.textContent = text; document.body.appendChild(p); };
add("construit", "Contenu construit par script");
add("rtc", "rtc:" + typeof RTCPeerConnection + "/" + typeof webkitRTCPeerConnection + "/wt:" + typeof WebTransport);
</script></body></html>`);
      });
      siteBPort = await listen(siteB);
    });

    afterAll(async () => {
      internal.closeAllConnections();
      siteB.closeAllConnections();
      await Promise.all([new Promise((r) => internal.close(r)), new Promise((r) => siteB.close(r))]);
    });

    it("ne laisse atteindre le service interne par aucun canal (WebSocket, service worker, fetch, worker, iframe, beacon, SSE, WebRTC)", async () => {
      internalTouches = [];
      internalConnections = 0;
      // Le crochet résout TOUT nom en 127.0.0.1 (y compris « interne.test ») : seul le contrôle de domaine et de port peut refuser.
      const hooks = { lookup: async () => [{ address: "127.0.0.1", family: 4 as const }], allowAddress: () => true, allowPort: (p: number) => p === siteBPort };
      const guard = guardLaxiste ? { assertAllowed: async () => undefined } : createGuardedFetcher({ domain: SITE_NAME, userAgent: "UA-test", testHooks: hooks });
      let proxy: FilteringProxy | null = null;
      const renderer = createPageRenderer({
        executablePath: executablePath!,
        guard,
        userAgent: "UA-test",
        bot: "DESKTOP",
        defaultTimeoutMs: 20_000,
        domain: SITE_NAME,
        proxyTestHooks: hooks,
        proxyStarter: async (options) => (proxy = await startFilteringProxy(options)),
      });
      try {
        const page = await renderer.render(`http://${SITE_NAME}:${siteBPort}/`);
        await new Promise((r) => setTimeout(r, 3_000));
        expect(page.status).toBe(200);
        expect(page.html).toContain("Page du site");
        expect(page.html).toContain("Contenu construit par script");
        expect(page.html).toContain("rtc:undefined/undefined/wt:undefined");
        expect(internalTouches).toEqual([]);
        expect(internalConnections).toBe(0);
        expect(proxy!.blocked).toBeGreaterThan(0); // c'est bien le proxy qui a refusé
      } finally {
        await renderer.close();
      }
      expect(proxy).not.toBeNull();
      expect(await isListening(proxy!.port)).toBe(false);
      expect(internalTouches).toEqual([]);
    }, 90_000);
  });
});
