/**
 * Outils de test du robot d'exploration (lot 1 « seo-audit ») : un petit site servi par `node:http` sur 127.0.0.1 et un récupérateur
 * sûr qui l'atteint sous un nom fictif (« exemple.test »). Aucune requête ne quitte la machine. Fichier réservé aux tests.
 *
 * Les adresses du site de test contiennent le port (`http://exemple.test:54321/page`). Le port n'entre pas dans la comparaison de
 * domaine de `createScopeMatcher` (`inDomain` ne regarde que l'hôte) : le site est donc bien « interne ».
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createGuardedFetcher } from "./fetch-guard";
import type { GuardedFetcher } from "./crawl-types";

/** Réponse décrite pour une route. `{{origin}}` dans un corps texte est remplacé par l'origine du serveur (« http://exemple.test:port »). */
export type TestResponse = {
  status?: number;
  headers?: Record<string, string | string[]>;
  /** Corps ; une chaîne est envoyée en UTF-8. */
  body?: string | Buffer;
  /** Content-Type (défaut : text/html; charset=utf-8). */
  type?: string;
  /** Attente avant de répondre, en ms (page lente). */
  delayMs?: number;
};

export type TestHandler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

/** Clé = chemin avec ou sans paramètres (« /a », « /a?x=1 ») ; la clé exacte l'emporte sur le chemin seul. Une chaîne = page HTML 200. */
export type TestRoutes = Record<string, TestResponse | TestHandler | string>;

export type TestRequest = { method: string; path: string; headers: http.IncomingHttpHeaders };

export interface TestSite {
  /** Origine sans barre finale : « http://exemple.test:54321 ». */
  url: string;
  port: number;
  /** Adresse complète d'un chemin. */
  at(path: string): string;
  /** Requêtes reçues, dans l'ordre. */
  requests: TestRequest[];
  /** Plus grand nombre de requêtes traitées en même temps. */
  readonly maxConcurrent: number;
  close(): Promise<void>;
}

export const TEST_DOMAIN = "exemple.test";

/** Page HTML minimale pour les tests : titre, description, H1, liens (adresses relatives ou absolues). */
export function htmlPage(opts: { title?: string; links?: string[]; head?: string; body?: string; h1?: string } = {}): string {
  const title = opts.title ?? "Page de test";
  const links = (opts.links ?? []).map((href) => `<a href="${href}">lien ${href}</a>`).join("\n");
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${title}</title><meta name="description" content="Description de ${title}">${opts.head ?? ""}</head><body><h1>${opts.h1 ?? title}</h1>${opts.body ?? "<p>Un peu de texte pour la page.</p>"}${links}</body></html>`;
}

/** Démarre le site de test. `opts.domain` : nom utilisé dans les adresses (défaut « exemple.test »). */
export async function startTestSite(routes: TestRoutes, opts: { domain?: string } = {}): Promise<TestSite> {
  const domain = opts.domain ?? TEST_DOMAIN;
  const requests: TestRequest[] = [];
  let inFlight = 0;
  let maxConcurrent = 0;
  let origin = "";

  const server = http.createServer((req, res) => {
    inFlight++;
    if (inFlight > maxConcurrent) maxConcurrent = inFlight;
    res.on("close", () => {
      inFlight--;
    });
    const path = req.url ?? "/";
    requests.push({ method: req.method ?? "GET", path, headers: req.headers });

    const pathOnly = path.split("?")[0];
    const route = routes[path] ?? routes[pathOnly];
    if (route === undefined) {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Introuvable</title><h1>Introuvable</h1>");
      return;
    }
    if (typeof route === "function") {
      route(req, res);
      return;
    }
    const spec: TestResponse = typeof route === "string" ? { body: route } : route;
    const send = () => {
      const raw = spec.body ?? "";
      const body = typeof raw === "string" ? Buffer.from(raw.split("{{origin}}").join(origin), "utf8") : raw;
      const headers: Record<string, string | string[]> = { "content-type": spec.type ?? "text/html; charset=utf-8", ...spec.headers };
      if (req.method === "HEAD") {
        // HEAD : mêmes en-têtes que GET (dont la longueur), sans corps.
        res.writeHead(spec.status ?? 200, { "content-length": String(body.length), ...headers });
        res.end();
        return;
      }
      res.writeHead(spec.status ?? 200, { "content-length": String(body.length), ...headers });
      res.end(body);
    };
    if (spec.delayMs && spec.delayMs > 0) setTimeout(send, spec.delayMs);
    else send();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  origin = `http://${domain}:${port}`;

  return {
    url: origin,
    port,
    at: (path) => `${origin}${path}`,
    requests,
    get maxConcurrent() {
      return maxConcurrent;
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Récupérateur sûr pour le site de test : le nom fictif est résolu vers 127.0.0.1 par le crochet `lookup`, le port est celui du serveur
 * (tous les ports si `port` est omis). POUR LES TESTS SEULEMENT.
 */
export function testFetcher(domain: string = TEST_DOMAIN, port?: number): GuardedFetcher {
  return createGuardedFetcher({
    domain,
    userAgent: "MissionControlAuditTest/1.0",
    testHooks: {
      lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      allowAddress: () => true,
      allowPort: (p) => port === undefined || p === port,
    },
  });
}

/** Récupérateur de sonde externe pour les tests : tout nom résolu vers 127.0.0.1, ports libres (le seul garde-fou est le port demandé). */
export function testExternalFetcher(port?: number): GuardedFetcher {
  return createGuardedFetcher({
    domain: TEST_DOMAIN,
    userAgent: "MissionControlAuditTest/1.0",
    allowAnyHost: true,
    testHooks: {
      lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      allowAddress: () => true,
      allowPort: (p) => port === undefined || p === port,
    },
  });
}
