import { describe, expect, it } from "vitest";
import type { FetchRequest, FetchResponse, FollowResult, GuardedFetcher } from "./crawl-types";
import { AI_BOTS, AUDIT_BOT_TOKEN } from "./crawl-types";
import {
  aiBotsBlocked,
  blocksAll,
  createRobotsAccess,
  crawlDelayFor,
  isAgentAllowed,
  isBotBlocked,
  loadRobots,
  parseRobots,
} from "./robots";

/** Faux GuardedFetcher : une table adresse → réponse (ou erreur à lever). */
type Canned = { status: number; body?: string | Buffer; headers?: Record<string, string>; truncated?: boolean; contentLength?: number | null } | Error;

function fakeFetcher(table: Record<string, Canned>): GuardedFetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  const respond = (req: FetchRequest): FetchResponse => {
    calls.push(req);
    const entry = table[req.url];
    if (!entry) throw new Error(`Adresse inattendue dans le test : ${req.url}`);
    if (entry instanceof Error) throw entry;
    const body = Buffer.from(entry.body ?? "");
    return {
      url: req.url,
      status: entry.status,
      headers: entry.headers ?? { "content-type": "text/plain" },
      body,
      bodyBytes: body.length,
      contentLength: entry.contentLength ?? body.length,
      truncated: entry.truncated ?? false,
      elapsedMs: 1,
      ttfbMs: 1,
    };
  };
  return {
    calls,
    async fetchOnce(req) {
      return respond(req);
    },
    async fetchFollow(req): Promise<FollowResult> {
      const response = respond(req);
      return { response, chain: [], finalUrl: req.url, loop: false, tooManyRedirects: false, leftDomain: null };
    },
    async assertAllowed() {},
  };
}

const allowed = (txt: string, agent: string, path: string) => isAgentAllowed(parseRobots(txt), agent, path);

describe("parseRobots : syntaxe", () => {
  it("lit les groupes, Allow, Disallow, Crawl-delay et Sitemap", () => {
    const p = parseRobots(
      ["User-agent: *", "Disallow: /prive/", "Allow: /prive/ok", "Crawl-delay: 5", "", "User-agent: Googlebot", "Disallow:", "Sitemap: https://x.test/s.xml"].join("\n"),
    );
    expect(p.groups).toHaveLength(2);
    expect(p.groups[0]).toEqual({ agents: ["*"], rules: [{ allow: false, pattern: "/prive/" }, { allow: true, pattern: "/prive/ok" }], crawlDelay: 5 });
    expect(p.groups[1].agents).toEqual(["googlebot"]);
    expect(p.groups[1].rules).toEqual([]);
    expect(p.sitemaps).toEqual(["https://x.test/s.xml"]);
    expect(p.syntaxErrors).toEqual([]);
  });

  it("tolère BOM, CRLF, commentaires, casse et espaces", () => {
    const p = parseRobots("﻿USER-AGENT :  *  # tout le monde\r\n  disallow:/a  \r\n# commentaire seul\r\n\r\nSITEMAP:https://x.test/s.xml\r\n");
    expect(p.syntaxErrors).toEqual([]);
    expect(p.groups[0].rules).toEqual([{ allow: false, pattern: "/a" }]);
    expect(p.sitemaps).toEqual(["https://x.test/s.xml"]);
  });

  it("accepte plusieurs User-agent consécutifs dans un même groupe", () => {
    const p = parseRobots("User-agent: a\nUser-agent: b\nDisallow: /x\nUser-agent: c\nDisallow: /y");
    expect(p.groups).toHaveLength(2);
    expect(p.groups[0].agents).toEqual(["a", "b"]);
    expect(p.groups[1].agents).toEqual(["c"]);
  });

  it("ne signale pas les directives connues sans effet", () => {
    const p = parseRobots("User-agent: *\nHost: x.test\nClean-param: a /b\nRequest-rate: 1/5\nVisit-time: 0100-0200\nNoindex: /z\nDisallow: /q");
    expect(p.syntaxErrors).toEqual([]);
  });

  it("signale directive inconnue, ligne sans deux-points, règle avant User-agent, User-agent vide, Crawl-delay non numérique", () => {
    const p = parseRobots(["Disallow: /avant", "User-agent:", "User-agent: *", "Foo: bar", "ligne sans separateur", "Crawl-delay: vite", "Sitemap:", "Disallow: /ok"].join("\n"));
    expect(p.syntaxErrors.map((e) => e.line)).toEqual([1, 2, 4, 5, 6, 7]);
    expect(p.syntaxErrors[0].text).toBe("Disallow: /avant");
    expect(p.groups[0].rules).toEqual([{ allow: false, pattern: "/ok" }]);
  });

  it("coupe le texte d'une erreur à 200 caractères", () => {
    const p = parseRobots(`n'importe quoi ${"x".repeat(500)}`);
    expect(p.syntaxErrors).toHaveLength(1);
    expect(p.syntaxErrors[0].text).toHaveLength(200);
  });

  it("dédoublonne les lignes Sitemap multiples et les garde dans l'ordre", () => {
    const p = parseRobots("Sitemap: https://x.test/a.xml\nUser-agent: *\nSitemap: https://x.test/b.xml\nSitemap: https://x.test/a.xml");
    expect(p.sitemaps).toEqual(["https://x.test/a.xml", "https://x.test/b.xml"]);
  });

  it("ne lève jamais sur un contenu vide ou binaire", () => {
    expect(parseRobots("")).toEqual({ groups: [], sitemaps: [], syntaxErrors: [] });
    expect(() => parseRobots("\u0000\u0001�:::")).not.toThrow();
  });
});

describe("isAgentAllowed : groupes", () => {
  it("sans règle, tout est autorisé ; « Disallow: » vide aussi", () => {
    expect(allowed("", "Bot", "/a")).toBe(true);
    expect(allowed("User-agent: *\nDisallow:", "Bot", "/a")).toBe(true);
  });

  it("le groupe dédié l'emporte sur « * » (même plus permissif)", () => {
    const txt = "User-agent: *\nDisallow: /\n\nUser-agent: MissionControlAudit\nAllow: /";
    expect(allowed(txt, AUDIT_BOT_TOKEN, "/page")).toBe(true);
    expect(allowed(txt, "AutreBot", "/page")).toBe(false);
  });

  it("le groupe dédié n'hérite pas des règles de « * »", () => {
    const txt = "User-agent: *\nDisallow: /secret\n\nUser-agent: GPTBot\nDisallow: /gpt";
    expect(allowed(txt, "GPTBot", "/secret")).toBe(true);
    expect(allowed(txt, "GPTBot", "/gpt")).toBe(false);
  });

  it("le jeton produit doit correspondre exactement, sans tenir compte de la casse", () => {
    const txt = "User-agent: google\nDisallow: /g\n\nUser-agent: googlebot-news\nDisallow: /n\n\nUser-agent: GoogleBot\nDisallow: /b";
    expect(allowed(txt, "Googlebot-News", "/n")).toBe(false);
    expect(allowed(txt, "Googlebot-News", "/b")).toBe(true);
    expect(allowed(txt, "googlebot", "/b")).toBe(false);
    expect(allowed(txt, "googlebot", "/g")).toBe(true);
  });

  it("« User-agent: bot » ne vise ni GPTBot, ni ClaudeBot, ni MissionControlAudit", () => {
    const txt = "User-agent: *\nAllow: /\n\nUser-agent: bot\nDisallow: /";
    expect(allowed(txt, "GPTBot", "/a")).toBe(true);
    expect(allowed(txt, "ClaudeBot", "/a")).toBe(true);
    expect(allowed(txt, AUDIT_BOT_TOKEN, "/a")).toBe(true);
    expect(allowed(txt, "bot", "/a")).toBe(false);
  });

  it("« User-agent: GPTBot » (ou « gptbot ») vise GPTBot", () => {
    expect(allowed("User-agent: GPTBot\nDisallow: /", "GPTBot", "/a")).toBe(false);
    expect(allowed("User-agent: gptbot\nDisallow: /", "GPTBot", "/a")).toBe(false);
    expect(allowed("User-agent: GPTBot\nDisallow: /", "gptbot", "/a")).toBe(false);
  });

  it("le jeton produit est l'élément avant « / » (MissionControlAudit/1.0)", () => {
    const txt = "User-agent: *\nAllow: /\n\nUser-agent: MissionControlAudit\nDisallow: /x";
    expect(allowed(txt, "MissionControlAudit/1.0", "/x")).toBe(false);
    expect(allowed(txt, "MissionControlAudit/1.0 (+https://exemple.fr)", "/x")).toBe(false);
    expect(allowed("User-agent: MissionControlAudit/1.0\nDisallow: /x", AUDIT_BOT_TOKEN, "/x")).toBe(false);
  });

  it("fusionne les groupes de même agent", () => {
    const txt = "User-agent: bot\nDisallow: /a\n\nUser-agent: x\nDisallow: /z\n\nUser-agent: BOT\nDisallow: /b";
    expect(allowed(txt, "bot", "/a")).toBe(false);
    expect(allowed(txt, "bot", "/b")).toBe(false);
    expect(allowed(txt, "bot", "/c")).toBe(true);
  });

  it("un groupe à plusieurs agents s'applique à chacun", () => {
    const txt = "User-agent: a\nUser-agent: b\nDisallow: /x";
    expect(allowed(txt, "a", "/x")).toBe(false);
    expect(allowed(txt, "b", "/x")).toBe(false);
    expect(allowed(txt, "c", "/x")).toBe(true);
  });
});

describe("isAgentAllowed : règles", () => {
  it("la règle la plus spécifique (motif le plus long) gagne", () => {
    const txt = "User-agent: *\nDisallow: /dossier/\nAllow: /dossier/public/";
    expect(allowed(txt, "x", "/dossier/prive")).toBe(false);
    expect(allowed(txt, "x", "/dossier/public/a")).toBe(true);
    expect(allowed(txt, "x", "/autre")).toBe(true);
  });

  it("Allow l'emporte à égalité de longueur, quel que soit l'ordre", () => {
    expect(allowed("User-agent: *\nDisallow: /page\nAllow: /page", "x", "/page")).toBe(true);
    expect(allowed("User-agent: *\nAllow: /page\nDisallow: /page", "x", "/page")).toBe(true);
  });

  it("les motifs sont des préfixes, sensibles à la casse", () => {
    const txt = "User-agent: *\nDisallow: /Admin";
    expect(allowed(txt, "x", "/Administration")).toBe(false);
    expect(allowed(txt, "x", "/admin")).toBe(true);
  });

  it("joker « * »", () => {
    const txt = "User-agent: *\nDisallow: /*.pdf\nDisallow: /a*/b*c\nDisallow: /*?session=";
    expect(allowed(txt, "x", "/docs/f.pdf")).toBe(false);
    expect(allowed(txt, "x", "/docs/f.pdf?x=1")).toBe(false);
    expect(allowed(txt, "x", "/doc.html")).toBe(true);
    expect(allowed(txt, "x", "/aXX/bYYc")).toBe(false);
    expect(allowed(txt, "x", "/aXX/bYY")).toBe(true);
    expect(allowed(txt, "x", "/page?session=1")).toBe(false);
    expect(allowed(txt, "x", "/page?autre=1")).toBe(true);
  });

  it("ancre « $ »", () => {
    const txt = "User-agent: *\nDisallow: /*.pdf$\nDisallow: /exact$";
    expect(allowed(txt, "x", "/f.pdf")).toBe(false);
    expect(allowed(txt, "x", "/f.pdf?x=1")).toBe(true);
    expect(allowed(txt, "x", "/f.pdfx")).toBe(true);
    expect(allowed(txt, "x", "/exact")).toBe(false);
    expect(allowed(txt, "x", "/exact/suite")).toBe(true);
  });

  it("« Allow: /$ » autorise la racine seule", () => {
    const txt = "User-agent: *\nDisallow: /\nAllow: /$";
    expect(allowed(txt, "x", "/")).toBe(true);
    expect(allowed(txt, "x", "/page")).toBe(false);
  });

  it("compare le chemin avec ses paramètres", () => {
    const txt = "User-agent: *\nDisallow: /search?q=";
    expect(allowed(txt, "x", "/search?q=chat")).toBe(false);
    expect(allowed(txt, "x", "/search")).toBe(true);
  });

  it("normalise le pourcentage-encodage et l'Unicode", () => {
    expect(allowed("User-agent: *\nDisallow: /a b", "x", "/a%20b")).toBe(false);
    expect(allowed("User-agent: *\nDisallow: /%7Euser", "x", "/~user")).toBe(false);
    expect(allowed("User-agent: *\nDisallow: /caf%c3%a9", "x", "/caf%C3%A9")).toBe(false);
    expect(allowed("User-agent: *\nDisallow: /café", "x", "/caf%C3%A9")).toBe(false);
  });

  it("résiste à une rafale de jokers sans blocage", () => {
    const txt = `User-agent: *\nDisallow: /${"a*".repeat(60)}b`;
    const start = Date.now();
    expect(allowed(txt, "x", `/${"a".repeat(5000)}`)).toBe(true);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe("robots d'IA, blocksAll, Crawl-delay", () => {
  it("détecte les robots d'IA bloqués par groupe dédié ou par « * »", () => {
    const parsed = parseRobots("User-agent: GPTBot\nDisallow: /\n\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: Google-Extended\nDisallow: /\n\nUser-agent: *\nAllow: /");
    expect(aiBotsBlocked(parsed)).toEqual({ gptbot: true, claudebot: false, perplexitybot: false, "google-extended": true, ccbot: true });
    const tout = parseRobots("User-agent: *\nDisallow: /");
    expect(Object.values(aiBotsBlocked(tout))).toEqual([true, true, true, true, true]);
    expect(Object.keys(aiBotsBlocked(tout))).toEqual(Object.keys(AI_BOTS));
  });

  it("un dossier interdit ne bloque pas le robot ; un robot dédié autorisé échappe à « * »", () => {
    expect(isBotBlocked(parseRobots("User-agent: GPTBot\nDisallow: /prive"), "GPTBot")).toBe(false);
    expect(isBotBlocked(parseRobots("User-agent: *\nDisallow: /\n\nUser-agent: ClaudeBot\nAllow: /"), "ClaudeBot")).toBe(false);
    expect(isBotBlocked(null, "GPTBot")).toBe(false);
  });

  it("blocksAll : « Disallow: / » pour « * » ou Googlebot", () => {
    expect(blocksAll(parseRobots("User-agent: *\nDisallow: /"))).toBe(true);
    expect(blocksAll(parseRobots("User-agent: Googlebot\nDisallow: /"))).toBe(true);
    expect(blocksAll(parseRobots("User-agent: Bingbot\nDisallow: /"))).toBe(false);
    expect(blocksAll(parseRobots("User-agent: *\nDisallow: /prive"))).toBe(false);
    expect(blocksAll(parseRobots("User-agent: *\nDisallow:"))).toBe(false);
    expect(blocksAll(null)).toBe(false);
  });

  it("Crawl-delay : jeton dédié, à défaut « * »", () => {
    const txt = "User-agent: *\nCrawl-delay: 10\n\nUser-agent: MissionControlAudit\nCrawl-delay: 2.5\n\nUser-agent: Autre\nDisallow: /";
    const parsed = parseRobots(txt);
    expect(crawlDelayFor(parsed, AUDIT_BOT_TOKEN)).toBe(2.5);
    expect(crawlDelayFor(parsed, "Autre")).toBe(10);
    expect(crawlDelayFor(parseRobots("User-agent: Autre\nCrawl-delay: 3"), AUDIT_BOT_TOKEN)).toBeNull();
    expect(crawlDelayFor(null, AUDIT_BOT_TOKEN)).toBeNull();
  });
});

describe("createRobotsAccess", () => {
  it("null = tout autorisé", () => {
    const access = createRobotsAccess(null);
    expect(access.isAllowed("https://x.test/anything")).toBe(true);
    expect(access.crawlDelay).toBeNull();
  });

  it("applique le jeton de l'audit, chemin et paramètres compris", () => {
    const access = createRobotsAccess(parseRobots("User-agent: *\nDisallow: /prive\nCrawl-delay: 4\n\nUser-agent: MissionControlAudit\nDisallow: /admin\nDisallow: /*?debug="));
    expect(access.isAllowed("https://x.test/admin/users")).toBe(false);
    expect(access.isAllowed("https://x.test/prive")).toBe(true); // groupe dédié : « * » ignoré
    expect(access.isAllowed("https://x.test/page?debug=1")).toBe(false);
    expect(access.isAllowed("https://x.test/page")).toBe(true);
    expect(access.isAllowed("pas une url")).toBe(true);
    expect(access.crawlDelay).toBe(4);
  });

  it("accepte un autre jeton", () => {
    const parsed = parseRobots("User-agent: Autre\nDisallow: /");
    expect(createRobotsAccess(parsed, "Autre").isAllowed("https://x.test/")).toBe(false);
    expect(createRobotsAccess(parsed).isAllowed("https://x.test/")).toBe(true);
  });
});

describe("loadRobots", () => {
  const origin = "https://x.test/";
  const url = "https://x.test/robots.txt";

  it("200 : analyse le fichier", async () => {
    const fetcher = fakeFetcher({ [url]: { status: 200, body: "User-agent: *\nDisallow: /a\nSitemap: https://x.test/s.xml" } });
    const r = await loadRobots(fetcher, origin);
    expect(r.status).toBe(200);
    expect(r.isHtml).toBe(false);
    expect(r.fetchError).toBeNull();
    expect(r.bytes).toBe(Buffer.byteLength("User-agent: *\nDisallow: /a\nSitemap: https://x.test/s.xml"));
    expect(r.text).toContain("Disallow: /a");
    expect(r.parsed?.sitemaps).toEqual(["https://x.test/s.xml"]);
    expect(fetcher.calls[0]).toMatchObject({ url, maxBytes: 512 * 1024 + 1 });
  });

  it("404 et autres 4xx : pas de restriction, rien d'analysé", async () => {
    for (const status of [404, 403, 410]) {
      const r = await loadRobots(fakeFetcher({ [url]: { status, body: "Introuvable" } }), origin);
      expect(r).toEqual({ status, bytes: null, text: null, isHtml: false, parsed: null, fetchError: null });
      expect(createRobotsAccess(r.parsed).isAllowed("https://x.test/a")).toBe(true);
    }
  });

  it("5xx : non analysé, erreur signalée, tout autorisé", async () => {
    const r = await loadRobots(fakeFetcher({ [url]: { status: 503, body: "User-agent: *\nDisallow: /" } }), origin);
    expect(r.status).toBe(503);
    expect(r.parsed).toBeNull();
    expect(r.fetchError).toContain("503");
  });

  it("page HTML à la place du fichier : isHtml, non analysée (en-tête ou contenu)", async () => {
    const a = await loadRobots(fakeFetcher({ [url]: { status: 200, body: "<html><body>Bienvenue</body></html>", headers: { "content-type": "text/html; charset=utf-8" } } }), origin);
    expect(a).toMatchObject({ status: 200, isHtml: true, parsed: null, text: null });
    const b = await loadRobots(fakeFetcher({ [url]: { status: 200, body: "\n <!DOCTYPE html><html>", headers: { "content-type": "text/plain" } } }), origin);
    expect(b.isHtml).toBe(true);
    expect(b.parsed).toBeNull();
  });

  it("fichier trop volumineux : taille signalée, seuls les 500 premiers Kio sont analysés", async () => {
    const head = "User-agent: *\nDisallow: /debut\n";
    const body = Buffer.concat([Buffer.from(head), Buffer.from("#".repeat(512_000 - head.length - 1)), Buffer.from("\nDisallow: /fin-ignoree\n")]).subarray(0, 512 * 1024 + 1);
    const r = await loadRobots(fakeFetcher({ [url]: { status: 200, body, truncated: true, contentLength: 900_000 } }), origin);
    expect(r.bytes).toBe(900_000);
    expect(r.bytes!).toBeGreaterThan(512_000);
    expect(r.text!.length).toBeLessThanOrEqual(512_000);
    expect(r.parsed?.groups[0].rules.map((x) => x.pattern)).toEqual(["/debut"]);
  });

  it("erreur réseau : parsed nul, message français sans secret", async () => {
    const err = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443 secret=abc"), { code: "CONNECT" });
    const r = await loadRobots(fakeFetcher({ [url]: err }), origin);
    expect(r.status).toBeNull();
    expect(r.parsed).toBeNull();
    expect(r.fetchError).toBe("Le fichier robots.txt n'a pas pu être récupéré (connexion impossible).");
    expect(r.fetchError).not.toContain("secret");
  });

  it("erreur inconnue : message générique", async () => {
    const r = await loadRobots(fakeFetcher({ [url]: new Error("boum") }), origin);
    expect(r.fetchError).toContain("erreur réseau");
  });

  it("redirection non suivie : erreur signalée", async () => {
    const fetcher: GuardedFetcher = {
      async fetchOnce() {
        throw new Error("non utilisé");
      },
      async fetchFollow(req) {
        const response: FetchResponse = { url: req.url, status: 301, headers: {}, body: Buffer.alloc(0), bodyBytes: 0, contentLength: null, truncated: false, elapsedMs: 1, ttfbMs: 1 };
        return { response, chain: [{ url: req.url, status: 301 }], finalUrl: req.url, loop: false, tooManyRedirects: false, leftDomain: "https://autre.test/robots.txt" };
      },
      async assertAllowed() {},
    };
    const r = await loadRobots(fetcher, origin);
    expect(r.parsed).toBeNull();
    expect(r.fetchError).toContain("autre domaine");
  });
});

describe("isAgentAllowed : motifs pathologiques (temps borné)", () => {
  const longA = "a".repeat(2000);
  const patterns = ["/*a*a*a*a*b$", "*a*a*a*a*a*a*a*a*b", `/${"*".repeat(200)}b$`, `/${"a*".repeat(200)}b$`, "*".repeat(200)];
  it.each(patterns)("règle %# en moins de 50 ms sur une URL de 2 000 caractères", (pattern) => {
    for (const path of [`/${longA}`, `/${"a".repeat(1500)}`]) {
      const parsed = parseRobots(`User-agent: *\nDisallow: ${pattern}\nAllow: ${pattern}`);
      const t0 = performance.now();
      isAgentAllowed(parsed, "x", path);
      expect(performance.now() - t0).toBeLessThan(50);
    }
  });

  it("jokers consécutifs, ancre et motif sans joker", () => {
    const rules = "User-agent: *\nDisallow: /a**c$\nDisallow: /fixe";
    expect(allowed(rules, "x", "/abc")).toBe(false);
    expect(allowed(rules, "x", "/abc/d")).toBe(true);
    expect(allowed(rules, "x", "/fixe/page")).toBe(false);
    expect(allowed(rules, "x", "/autre")).toBe(true);
  });
});
