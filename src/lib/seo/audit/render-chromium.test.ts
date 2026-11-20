import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGuardedFetcher } from "./fetch-guard";
import { createPageRenderer } from "./render";
import { startFilteringProxy, type FilteringProxy } from "./render-proxy";

// Tests avec un vrai Chromium (ou Chrome/Edge) : ignorés si aucun exécutable fonctionnel n'est trouvé. Serveurs locaux 127.0.0.1 uniquement.

const CANDIDATES = [
  process.env.AUDIT_CHROMIUM_PATH,
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];

function isUsable(p: string | undefined): p is string {
  if (!p || !existsSync(p)) return false;
  try {
    const res = spawnSync(p, ["--headless", "--no-sandbox", "--disable-gpu", "--dump-dom", "about:blank"], {
      timeout: 5000,
      stdio: "ignore",
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

const executablePath = CANDIDATES.find(isUsable) ?? null;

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
      if (req.url === "/mobile-check") {
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}.wide{width:450px}</style></head><body><div class="wide">Contenu large</div><form action="javascript:void(0)"><button type="submit" disabled>Envoyer</button></form><a data-conversion="contact" href="/contact">Contact</a></body></html>');
        return;
      }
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

  it("mesure réellement le débordement mobile et les cibles de conversion sans soumettre de formulaire", async () => {
    const hooks = { lookup: async () => [{ address: "127.0.0.1", family: 4 as const }], allowAddress: () => true, allowPort: (p: number) => p === sitePort };
    const guard = createGuardedFetcher({ domain: "127.0.0.1", userAgent: "UA-test", testHooks: hooks });
    const renderer = createPageRenderer({ executablePath: executablePath!, guard, userAgent: "UA-test", bot: "MOBILE", domain: "127.0.0.1", proxyTestHooks: hooks });
    try {
      const page = await renderer.render(`http://127.0.0.1:${sitePort}/mobile-check`, { inspectExperience: true, conversionSelectors: ['[data-conversion="contact"]', "#missing-target"] });
      expect(page.experience).toMatchObject({ viewportWidth: 390, documentWidth: 450, overflowPx: 60, visibleForms: 1, submitControls: 0, invalidFormActions: 1, expectedTargets: 2, missingTargets: 1 });
    } finally { await renderer.close(); }
  }, 60_000);

  // ───────────── Tentatives de contournement : le service « interne » ne doit recevoir AUCUNE connexion ─────────────

  describe.each([
    { label: "garde Puppeteer + proxy", withoutInterception: false },
    { label: "proxy seul (garde Puppeteer désactivée)", withoutInterception: true },
  ])("service interne 127.0.0.1 hors du site ($label)", ({ withoutInterception }) => {
    let internal: http.Server;
    let internalPort = 0;
    let internalHits = 0;
    let internalWsHits = 0;

    beforeAll(async () => {
      internal = http.createServer((_req, res) => {
        internalHits += 1;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ secret: "interne" }));
      });
      internal.on("upgrade", (req, socket) => {
        internalWsHits += 1;
        socket.destroy();
      });
      internalPort = await listen(internal);
    });

    afterAll(async () => {
      internal.closeAllConnections();
      await new Promise((r) => internal.close(r));
    });

    it("ne laisse atteindre le service interne par aucun canal (WebSocket, service worker, fetch, worker, iframe, beacon, SSE, WebRTC)", async () => {
      const hooks = {
        lookup: async (h: string) => {
          if (h === "interne.test") return [{ address: "127.0.0.1", family: 4 as const }];
          return [{ address: "127.0.0.1", family: 4 as const }];
        },
        allowAddress: (ip: string) => ip === "127.0.0.1",
        allowPort: (p: number) => p === sitePort, // le port interne n'est JAMAIS autorisé
      };
      const guard = createGuardedFetcher({ domain: "127.0.0.1", userAgent: "UA-test", testHooks: hooks });
      const renderer = createPageRenderer({
        executablePath: executablePath!,
        guard,
        userAgent: "UA-test",
        bot: "DESKTOP",
        defaultTimeoutMs: 20_000,
        domain: "127.0.0.1",
        proxyTestHooks: hooks,
      });

      // Page piégée qui tente de joindre le service interne par TOUS les moyens possibles.
      const trap = http.createServer((_req, res) => {
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end(`<!doctype html><html><head><title>Piège</title></head><body>
          <script>
            const url = "http://127.0.0.1:${internalPort}/secret";
            const wsUrl = "ws://127.0.0.1:${internalPort}/flux";
            // 1. fetch direct
            fetch(url).catch(() => {});
            // 2. XMLHttpRequest
            try { const x = new XMLHttpRequest(); x.open("GET", url); x.send(); } catch (e) {}
            // 3. Image
            new Image().src = url;
            // 4. Script
            const s = document.createElement("script"); s.src = url; document.body.appendChild(s);
            // 5. Iframe
            const f = document.createElement("iframe"); f.src = url; document.body.appendChild(f);
            // 6. sendBeacon
            navigator.sendBeacon?.(url, "b");
            // 7. EventSource
            try { new EventSource(url); } catch (e) {}
            // 8. WebSocket
            try { new WebSocket(wsUrl); } catch (e) {}
            // 9. Worker
            try { new Worker("data:application/javascript,fetch('" + url + "')"); } catch (e) {}
            // 10. Service worker
            navigator.serviceWorker?.register("data:application/javascript,");
            // 11. WebRTC (ne doit pas émettre d'offre STUN hors proxy)
            try { new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${internalPort}" }] }).createOffer(); } catch (e) {}
          </script>
        </body></html>`);
      });
      const trapPort = await listen(trap);

      try {
        const localHooks = { ...hooks, allowPort: (p: number) => p === trapPort };
        const localRenderer = createPageRenderer({
          executablePath: executablePath!,
          guard: createGuardedFetcher({ domain: "127.0.0.1", userAgent: "UA-test", testHooks: localHooks }),
          userAgent: "UA-test",
          bot: "DESKTOP",
          defaultTimeoutMs: 20_000,
          domain: "127.0.0.1",
          proxyTestHooks: localHooks,
          launcher: withoutInterception
            ? async (options) => {
                const puppeteer = await import("puppeteer-core");
                const b = await puppeteer.launch(options);
                // Désactive l'interception Puppeteer pour tester la défense en profondeur du proxy seul.
                const origNewPage = b.newPage.bind(b);
                b.newPage = async () => {
                  const p = await origNewPage();
                  p.setRequestInterception = async () => undefined;
                  return p;
                };
                return b as never;
              }
            : undefined,
        });

        try {
          await localRenderer.render(`http://127.0.0.1:${trapPort}/`);
          // Attente active : laisse le temps à d'éventuelles requêtes asynchrones de frapper le serveur interne.
          await new Promise((r) => setTimeout(r, 1_000));
          expect(internalHits).toBe(0);
          expect(internalWsHits).toBe(0);
        } finally {
          await localRenderer.close();
        }
      } finally {
        trap.closeAllConnections();
        await new Promise((r) => trap.close(r));
      }
    }, 60_000);
  });
});
