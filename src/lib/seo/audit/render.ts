/**
 * Rendu JavaScript des pages pour le robot d'audit : un seul Chromium sans tête, lancé au premier rendu, piloté par
 * `puppeteer-core` (importé paresseusement : ce fichier ne coûte rien tant que le rendu est désactivé).
 *
 * Garanties :
 * - TOUTE requête du navigateur passe par `guard.assertAllowed` (même domaine, port autorisé, adresse non privée) ; sinon elle est
 *   abandonnée et comptée dans `blockedRequests`. Les schémas autres que http(s) sont refusés (sauf data: et blob:) ;
 * - téléchargements, permissions, fenêtres surgissantes et boîtes de dialogue sont neutralisés ;
 * - les identifiants HTTP ne sont transmis qu'à `page.authenticate` et ne figurent dans aucun message d'erreur ;
 * - un onglet par page, toujours fermé (`finally`) ; le navigateur est fermé par `close()`, qui ne lève jamais.
 *
 * Défense principale (correctif de sécurité) : TOUT le trafic de Chromium passe par un proxy local de filtrage (`render-proxy.ts`,
 * `--proxy-server` + `--proxy-bypass-list=<-loopback>`, sans quoi Chromium contourne le proxy pour localhost et 127.0.0.1). Le proxy
 * applique la même décision que `fetch-guard.ts`, résout le DNS UNE fois et se connecte à l'adresse validée : les WebSocket, les
 * service workers, les workers, EventSource, sendBeacon et le « DNS rebinding » sont couverts. L'interception de requêtes de
 * Puppeteer et `guard.assertAllowed` restent en défense en profondeur.
 *
 * Durcissements complémentaires : service workers contournés (`setBypassServiceWorker`) et `navigator.serviceWorker.register`
 * rejeté ; `RTCPeerConnection` et `WebTransport` supprimés ; WebRTC limité aux chemins passant par le proxy
 * (`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`).
 *
 * Identifiants HTTP : `page.authenticate` répond à TOUT défi 401 de la page, sans distinction d'origine ni de schéma. On ne
 * l'active donc que si la page demandée est en https, ou si l'appelant l'autorise explicitement (`allowCredentialsOverHttp`, pour un
 * site dont l'adresse de départ est elle-même en http). Quand `authenticate` est actif sans cette autorisation, toute requête http
 * (redirection https vers http, sous-ressource) est abandonnée avant l'envoi : aucun défi ne peut donc venir d'une requête http.
 *
 * Ce que le proxy ne couvre pas :
 * - le contenu d'un tunnel CONNECT n'est pas inspecté (aucun déchiffrement) : on juge l'hôte, le port et l'adresse, pas ce qui
 *   transite ; un site peut donc toujours parler à son propre domaine (voulu : même domaine, port 80/443, adresse publique) ;
 * - le mode `--no-sandbox` reste nécessaire dans les conteneurs : une faille de Chromium lui-même n'est pas prévenue par ce filtre ;
 * - les requêtes d'arrière-plan de Chromium passent aussi par le proxy et sont refusées (compteur du proxy, pas celui de la page).
 */
import type { GuardedFetcher, PageRenderer, RenderedPage } from "./crawl-types";
import { startFilteringProxy, type FilteringProxy, type FilteringProxyOptions } from "./render-proxy";
import type { AuditBotValue } from "./types-settings";
import { pageExperienceScript, parsePageExperience } from "./render-experience";

// ───────────── Types minimaux du navigateur (permettent un faux navigateur dans les tests) ─────────────

export interface RenderRequestLike {
  url(): string;
  abort(errorCode?: string): Promise<void> | void;
  continue(): Promise<void> | void;
  isInterceptResolutionHandled?(): boolean;
}

export interface RenderResponseLike {
  status(): number;
  request?(): { isNavigationRequest?(): boolean; frame?(): unknown };
}

export interface RenderPageLike {
  evaluate?(expression: string): Promise<unknown>;
  setUserAgent(userAgent: string): Promise<void>;
  setViewport(viewport: { width: number; height: number; isMobile: boolean; hasTouch: boolean; deviceScaleFactor: number }): Promise<void>;
  setRequestInterception(enabled: boolean): Promise<void>;
  authenticate(credentials: { username: string; password: string }): Promise<void>;
  evaluateOnNewDocument?(script: string): Promise<unknown>;
  setBypassServiceWorker?(bypass: boolean): Promise<void>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, handler: (arg: any) => unknown): unknown;
  goto(url: string, options: { waitUntil: "networkidle2"; timeout: number }): Promise<RenderResponseLike | null>;
  content(): Promise<string>;
  url(): string;
  mainFrame?(): unknown;
  close(): Promise<void>;
  createCDPSession?(): Promise<{ send(method: string, params?: Record<string, unknown>): Promise<unknown> }>;
}

export interface BrowserLike {
  newPage(): Promise<RenderPageLike>;
  close(): Promise<void>;
  process?(): { kill(signal?: NodeJS.Signals | number): boolean } | null;
}

export interface LaunchOptions {
  executablePath: string;
  headless: boolean;
  args: string[];
}

export interface PageRendererOptions {
  executablePath: string;
  guard: Pick<GuardedFetcher, "assertAllowed">;
  userAgent: string;
  bot: AuditBotValue;
  credentials?: { utilisateur: string; motDePasse: string } | null;
  defaultTimeoutMs?: number;
  /** Domaine du site pour le proxy de filtrage. Absent : hôte de la première page rendue (la garde vérifie ensuite chaque requête). */
  domain?: string;
  /** Autorise l'envoi des identifiants sur des requêtes http (site dont l'adresse de départ est en http). Défaut : faux. */
  allowCredentialsOverHttp?: boolean;
  /** POUR LES TESTS SEULEMENT : crochets transmis au proxy de filtrage (serveur local 127.0.0.1). */
  proxyTestHooks?: FilteringProxyOptions["testHooks"];
  /** Remplace le démarrage du proxy (tests). */
  proxyStarter?: (options: FilteringProxyOptions) => Promise<FilteringProxy>;
  /** Remplace le lancement de Chromium (tests). */
  launcher?: (options: LaunchOptions) => Promise<BrowserLike>;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_HTML_BYTES = 5 * 1024 * 1024;
const CLOSE_GRACE_MS = 5_000;
/** Marge accordée après le délai de navigation pour lire le DOM. */
const CONTENT_MARGIN_MS = 5_000;
const LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-extensions",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
];

/** Arguments qui forcent tout le trafic de Chromium à passer par le proxy de filtrage. */
export function proxyLaunchArgs(port: number): string[] {
  return [`--proxy-server=http://127.0.0.1:${port}`, "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"];
}

/** Exécuté avant tout script de chaque document : pas de service worker, de WebRTC ni de WebTransport. */
const HARDENING_SCRIPT = `(() => {
  try {
    if (navigator.serviceWorker) {
      Object.defineProperty(navigator.serviceWorker, "register", { configurable: true, writable: true, value: () => Promise.reject(new DOMException("Service worker désactivé.", "SecurityError")) });
    }
  } catch (e) {}
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) {
    try { delete window[name]; } catch (e) {}
    try { if (name in window) Object.defineProperty(window, name, { configurable: true, writable: true, value: undefined }); } catch (e) {}
  }
})();`;

const VIEWPORTS = {
  MOBILE: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  DESKTOP: { width: 1366, height: 768, isMobile: false, hasTouch: false, deviceScaleFactor: 1 },
} as const;

const LAUNCH_ERROR = "Le navigateur Chromium n'a pas pu démarrer. Vérifiez l'installation de Chromium et la variable AUDIT_CHROMIUM_PATH.";

async function defaultLauncher(options: LaunchOptions): Promise<BrowserLike> {
  const puppeteer = await import("puppeteer-core");
  return (await puppeteer.launch({ executablePath: options.executablePath, headless: options.headless, args: options.args })) as unknown as BrowserLike;
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || /timeout/i.test(error.message));
}

class RenderTimeoutError extends Error {}

/** Attend `promise` au plus `ms` ; lève `RenderTimeoutError` sinon. */
function withDeadline<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RenderTimeoutError(message)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/** Plafonne le HTML à 5 Mio (en octets UTF-8). */
function capHtml(html: string): string {
  if (Buffer.byteLength(html, "utf8") <= MAX_HTML_BYTES) return html;
  return Buffer.from(html, "utf8").subarray(0, MAX_HTML_BYTES).toString("utf8");
}

export function createPageRenderer(opts: PageRendererOptions): PageRenderer {
  const launcher = opts.launcher ?? defaultLauncher;
  const defaultTimeout = opts.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  let browserPromise: Promise<BrowserLike> | null = null;
  let proxy: FilteringProxy | null = null;

  /** Retire tout secret d'un message avant de le remonter. */
  function scrub(message: string): string {
    let text = message;
    for (const secret of [opts.credentials?.motDePasse, opts.credentials?.utilisateur]) {
      if (secret) text = text.split(secret).join("***");
    }
    return text.slice(0, 300);
  }

  /** Démarre le proxy puis Chromium (une seule fois) ; en cas d'échec, le proxy est refermé et un nouvel essai reste possible. */
  function getBrowser(firstUrl: string): Promise<BrowserLike> {
    if (!browserPromise) {
      const start = async (): Promise<BrowserLike> => {
        let started: FilteringProxy | null = null;
        try {
          const domain = opts.domain ?? new URL(firstUrl).hostname;
          started = await (opts.proxyStarter ?? startFilteringProxy)({ domain, testHooks: opts.proxyTestHooks });
          const browser = await launcher({ executablePath: opts.executablePath, headless: true, args: [...LAUNCH_ARGS, ...proxyLaunchArgs(started.port)] });
          proxy = started;
          return browser;
        } catch (error) {
          await started?.close().catch(() => undefined);
          throw error;
        }
      };
      browserPromise = start().catch(() => {
        browserPromise = null; // le lancement suivant pourra réessayer
        throw new Error(LAUNCH_ERROR);
      });
    }
    return browserPromise;
  }

  async function renderInTab(page: RenderPageLike, url: string, timeoutMs: number, counters: { blocked: number }, inspection?: { inspectExperience?: boolean; conversionSelectors?: string[] }): Promise<RenderedPage> {
    const started = Date.now();
    await page.setUserAgent(opts.userAgent);
    await page.setViewport({ ...VIEWPORTS[opts.bot] });

    // Téléchargements refusés (au mieux : l'absence de session CDP ne doit pas empêcher le rendu).
    try {
      const cdp = await page.createCDPSession?.();
      await cdp?.send("Page.setDownloadBehavior", { behavior: "deny" });
    } catch {
      /* sans effet */
    }

    // Boîtes de dialogue ignorées, fenêtres surgissantes fermées (les permissions sont refusées par défaut en mode sans tête).
    page.on("dialog", (dialog: { dismiss(): Promise<void> }) => void dialog.dismiss().catch(() => undefined));
    page.on("popup", (popup: { close(): Promise<void> } | null) => void popup?.close().catch(() => undefined));

    // Dernière réponse de navigation du cadre principal (sert si seul « networkidle2 » expire).
    let mainStatus: number | null = null;
    page.on("response", (response: RenderResponseLike) => {
      try {
        const req = response.request?.();
        if (req?.isNavigationRequest?.() && (!page.mainFrame || req.frame?.() === page.mainFrame())) mainStatus = response.status();
      } catch {
        /* réponse déjà libérée */
      }
    });

    // Garde de TOUTES les requêtes ; verdict mémorisé par origine pour ne pas résoudre le DNS à chaque ressource.
    const verdicts = new Map<string, Promise<boolean>>();
    const isAllowed = (target: string): Promise<boolean> => {
      let origin: string;
      try {
        origin = new URL(target).origin;
      } catch {
        return Promise.resolve(false);
      }
      let verdict = verdicts.get(origin);
      if (!verdict) {
        verdict = opts.guard.assertAllowed(target).then(
          () => true,
          () => false,
        );
        verdicts.set(origin, verdict);
      }
      return verdict;
    };
    // Identifiants : seulement en https, ou http explicitement autorisé (voir l'en-tête du fichier).
    const credentialsActive = !!opts.credentials && (new URL(url).protocol === "https:" || opts.allowCredentialsOverHttp === true);
    const refuseHttp = credentialsActive && opts.allowCredentialsOverHttp !== true;

    // Pas de service worker (le proxy couvre déjà leur trafic), ni de WebRTC / WebTransport.
    try {
      if (page.setBypassServiceWorker) await page.setBypassServiceWorker(true);
      else {
        const cdp = await page.createCDPSession?.();
        await cdp?.send("Network.setBypassServiceWorker", { bypass: true });
      }
    } catch {
      /* sans effet : le proxy reste la défense principale */
    }
    await page.evaluateOnNewDocument?.(HARDENING_SCRIPT);

    await page.setRequestInterception(true);
    page.on("request", (request: RenderRequestLike) => {
      void (async () => {
        try {
          if (request.isInterceptResolutionHandled?.()) return;
          const target = request.url();
          let protocol = "";
          try {
            protocol = new URL(target).protocol;
          } catch {
            protocol = "";
          }
          if (protocol === "data:" || protocol === "blob:") return void (await request.continue());
          if (refuseHttp && protocol === "http:") {
            counters.blocked += 1;
            return void (await request.abort("blockedbyclient")); // jamais de défi 401 venu d'une requête http avec identifiants
          }
          if ((protocol === "http:" || protocol === "https:") && (await isAllowed(target))) return void (await request.continue());
          counters.blocked += 1;
          await request.abort("blockedbyclient");
        } catch {
          /* requête déjà traitée ou onglet fermé */
        }
      })();
    });

    if (credentialsActive && opts.credentials) await page.authenticate({ username: opts.credentials.utilisateur, password: opts.credentials.motDePasse });

    let responseStatus: number | null = null;
    try {
      const response = await page.goto(url, { waitUntil: "networkidle2", timeout: timeoutMs });
      responseStatus = response ? response.status() : null;
    } catch (error) {
      // Seul « networkidle2 » a expiré : la page est chargée, on lit ce qu'elle a construit.
      if (!(isTimeoutError(error) && mainStatus !== null)) throw error;
    }

    const html = capHtml(await page.content());
    const experience = inspection?.inspectExperience && page.evaluate ? parsePageExperience(await page.evaluate(pageExperienceScript(inspection.conversionSelectors))) : null;
    return { html, status: responseStatus ?? mainStatus, finalUrl: page.url(), elapsedMs: Date.now() - started, blockedRequests: counters.blocked, ...(inspection?.inspectExperience ? { experience } : {}) };
  }

  return {
    async render(url, renderOpts) {
      const timeoutMs = renderOpts?.timeoutMs ?? defaultTimeout;
      const timeoutMessage = `Le rendu de la page a dépassé le délai de ${Math.round(timeoutMs / 1000)} s.`;
      const browser = await getBrowser(url);
      let page: RenderPageLike | null = null;
      const counters = { blocked: 0 };
      try {
        page = await browser.newPage();
        return await withDeadline(renderInTab(page, url, timeoutMs, counters, renderOpts), timeoutMs + CONTENT_MARGIN_MS, timeoutMessage);
      } catch (error) {
        if (error instanceof RenderTimeoutError || isTimeoutError(error)) throw new Error(timeoutMessage);
        const detail = error instanceof Error ? scrub(error.message) : "";
        throw new Error(`Le rendu JavaScript de la page a échoué${detail ? ` : ${detail}` : "."}`);
      } finally {
        if (page) await page.close().catch(() => undefined);
      }
    },

    async close() {
      const pending = browserPromise;
      browserPromise = null;
      if (!pending) return;
      let browser: BrowserLike;
      try {
        browser = await pending;
      } catch {
        return;
      }
      try {
        await withDeadline(browser.close(), CLOSE_GRACE_MS, "fermeture trop longue");
      } catch {
        try {
          browser.process?.()?.kill("SIGKILL");
        } catch {
          /* processus déjà terminé */
        }
      } finally {
        const toClose = proxy;
        proxy = null;
        await toClose?.close().catch(() => undefined);
      }
    },
  };
}
