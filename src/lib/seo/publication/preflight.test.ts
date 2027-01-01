import { describe, expect, it, vi } from "vitest";
import type { FetchRequest, FetchResponse, FollowResult, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import {
  PREFLIGHT_CONCURRENCY,
  PREFLIGHT_MAX_HREFLANG_TARGETS,
  PREFLIGHT_MAX_INTERNAL_LINKS,
  PREFLIGHT_TOTAL_CONCURRENCY,
  hasXRobotsNoindex,
  runPagePreflight,
  validatePreflightTargetUrl,
  type PreflightOptions,
} from "./preflight";
import type { PreflightCheckId, PreflightReport } from "./types";

const SITE = { id: "s1", domain: "exemple.test" };
const FIXED_NOW = () => new Date("2026-12-31T10:00:00.000Z");

interface MockSpec {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  finalUrl?: string;
  chain?: FollowResult["chain"];
  leftDomain?: string | null;
  loop?: boolean;
  tooManyRedirects?: boolean;
  truncated?: boolean;
  delayMs?: number;
  error?: Error;
}

type MockHandler = (req: FetchRequest) => MockSpec | Promise<MockSpec>;

function makeResponse(url: string, spec: MockSpec): FetchResponse {
  const buf = Buffer.from(spec.body ?? "", "utf8");
  return {
    url,
    status: spec.status ?? 200,
    headers: { "content-type": "text/html; charset=utf-8", ...(spec.headers ?? {}) },
    body: buf,
    bodyBytes: buf.length,
    contentLength: buf.length,
    truncated: spec.truncated ?? false,
    elapsedMs: 5,
    ttfbMs: 2,
  };
}

function createMockFetcher(routes: Record<string, MockSpec | MockHandler>, fallback?: MockHandler): {
  fetcher: GuardedFetcher;
  calls: Array<{ url: string; method: string }>;
  maxInFlight: () => number;
} {
  const calls: Array<{ url: string; method: string }> = [];
  let inFlight = 0;
  let peak = 0;

  async function dispatch(req: FetchRequest): Promise<FollowResult> {
    calls.push({ url: req.url, method: req.method ?? "GET" });
    inFlight++;
    if (inFlight > peak) peak = inFlight;
    try {
      const entry = routes[req.url] ?? routes[`${req.method ?? "GET"} ${req.url}`];
      const spec =
        typeof entry === "function"
          ? await entry(req)
          : entry
            ? entry
            : fallback
              ? await fallback(req)
              : { status: 404, body: "Not found" };

      if (spec.delayMs) {
        await new Promise((resolve) => setTimeout(resolve, spec.delayMs));
      }
      if (spec.error) throw spec.error;
      const response = makeResponse(req.url, spec);
      return {
        response,
        chain: spec.chain ?? [],
        finalUrl: spec.finalUrl ?? req.url,
        loop: spec.loop ?? false,
        tooManyRedirects: spec.tooManyRedirects ?? false,
        leftDomain: spec.leftDomain ?? null,
      };
    } finally {
      inFlight--;
    }
  }

  return {
    calls,
    maxInFlight: () => peak,
    fetcher: {
      async fetchOnce(req) {
        return (await dispatch(req)).response;
      },
      async fetchFollow(req) {
        return dispatch(req);
      },
      async assertAllowed() {},
    },
  };
}

function checkOf(report: PreflightReport, id: PreflightCheckId) {
  const found = report.checks.find((c) => c.id === id);
  if (!found) throw new Error(`Check ${id} manquant dans le rapport.`);
  return found;
}

function htmlPage(opts: {
  canonical?: string | null;
  robotsMeta?: string;
  googlebotMeta?: string;
  links?: string[];
  hreflangs?: Array<{ lang: string; href: string }>;
  body?: string;
} = {}): string {
  const headParts: string[] = ["<title>Guide SEO</title>"];
  if (opts.canonical !== null) {
    const href = opts.canonical ?? "https://exemple.test/guide";
    headParts.push(`<link rel="canonical" href="${href}" />`);
  }
  if (opts.robotsMeta) headParts.push(`<meta name="robots" content="${opts.robotsMeta}" />`);
  if (opts.googlebotMeta) headParts.push(`<meta name="googlebot" content="${opts.googlebotMeta}" />`);
  for (const h of opts.hreflangs ?? []) {
    headParts.push(`<link rel="alternate" hreflang="${h.lang}" href="${h.href}" />`);
  }
  const linksHtml = (opts.links ?? []).map((u) => `<a href="${u}">Lien</a>`).join("");
  return `<!doctype html><html lang="fr"><head>${headParts.join("")}</head><body><h1>Guide</h1>${linksHtml}${opts.body ?? ""}</body></html>`;
}

describe("validatePreflightTargetUrl", () => {
  it("accepte le domaine du site, www et les alias officiels, et refuse le reste", () => {
    expect(validatePreflightTargetUrl(SITE, "https://exemple.test/guide").ok).toBe(true);
    expect(validatePreflightTargetUrl(SITE, "https://www.exemple.test/guide#top")).toMatchObject({
      ok: true,
      url: "https://www.exemple.test/guide",
    });
    expect(
      validatePreflightTargetUrl(
        { domain: "cliniquepro.cloud" },
        "https://cliniquepro-web.allianceconsultants.net/guides/dossier",
      ).ok,
    ).toBe(true);

    expect(validatePreflightTargetUrl(SITE, "https://autre.org/guide").ok).toBe(false);
    expect(validatePreflightTargetUrl(SITE, "pas une url").ok).toBe(false);
    expect(validatePreflightTargetUrl(SITE, "ftp://exemple.test/guide").ok).toBe(false);
    expect(validatePreflightTargetUrl(SITE, "https://user:pass@exemple.test/guide").ok).toBe(false);
    expect(validatePreflightTargetUrl(SITE, "https://exemple.test:8443/guide").ok).toBe(false);
    expect(validatePreflightTargetUrl({ domain: "127.0.0.1" }, "http://127.0.0.1/guide").ok).toBe(false);
    // allowNonStandardPort seul ne doit jamais désactiver le blocage des IP privées.
    expect(
      validatePreflightTargetUrl({ domain: "127.0.0.1" }, "http://127.0.0.1:4321/guide", {
        allowNonStandardPort: true,
      }).ok,
    ).toBe(false);
    expect(
      validatePreflightTargetUrl({ domain: "127.0.0.1" }, "http://127.0.0.1:4321/guide", {
        allowNonStandardPort: true,
        allowPrivateAddress: true,
      }).ok,
    ).toBe(true);
  });
});

describe("runPagePreflight — cas nominal et statut HTTP", () => {
  it("passe tous les contrôles sur une page 200 parfaite", async () => {
    const { fetcher } = createMockFetcher({
      "https://exemple.test/guide": {
        status: 200,
        body: htmlPage({ links: ["/tarifs", "/contact", "https://externe.org/doc"] }),
      },
      "https://exemple.test/tarifs": { status: 200 },
      "https://exemple.test/contact": { status: 200 },
    });

    const report = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher,
      sitemapUrls: ["https://exemple.test/guide/"],
      now: FIXED_NOW,
    });

    expect(report.passed).toBe(true);
    expect(report.httpStatus).toBe(200);
    expect(report.checkedAt).toBe("2026-12-31T10:00:00.000Z");
    expect(report.truncated).toBeUndefined();
    expect(checkOf(report, "http_status").status).toBe("pass");
    expect(checkOf(report, "noindex_meta").status).toBe("pass");
    expect(checkOf(report, "noindex_header").status).toBe("pass");
    expect(checkOf(report, "canonical").status).toBe("pass");
    expect(checkOf(report, "sitemap").status).toBe("pass");
    expect(checkOf(report, "internal_links").status).toBe("pass");
    expect(checkOf(report, "hreflang").status).toBe("skipped");
    expect(report.inconclusive).toBe(false);
    expect(report.summary).toEqual({ errors: 0, warnings: 0, passed: 7 });
  });

  it.each([404, 500])("échoue sur HTTP %i et ignore les contrôles HTML", async (status) => {
    const { fetcher } = createMockFetcher({
      "https://exemple.test/cassee": { status, body: "Erreur" },
    });

    const report = await runPagePreflight(SITE, "https://exemple.test/cassee", {
      fetcher,
      sitemapUrls: ["https://exemple.test/cassee"],
      now: FIXED_NOW,
    });

    expect(report.passed).toBe(false);
    expect(report.httpStatus).toBe(status);
    expect(checkOf(report, "http_status").status).toBe("error");
    expect(checkOf(report, "noindex_meta").status).toBe("skipped");
    expect(checkOf(report, "canonical").status).toBe("skipped");
    expect(checkOf(report, "sitemap").status).toBe("skipped");
    expect(checkOf(report, "internal_links").status).toBe("skipped");
    expect(checkOf(report, "hreflang").status).toBe("skipped");
    expect(report.summary).toEqual({ errors: 1, warnings: 0, passed: 0 });
  });

  it("échoue sur une redirection hors domaine", async () => {
    const { fetcher } = createMockFetcher({
      "https://exemple.test/promo": {
        status: 301,
        chain: [{ url: "https://exemple.test/promo", status: 301 }],
        finalUrl: "https://externe.org/landing",
        leftDomain: "https://externe.org/landing",
      },
    });

    const report = await runPagePreflight(SITE, "https://exemple.test/promo", {
      fetcher,
      sitemapUrls: ["https://exemple.test/promo"],
      now: FIXED_NOW,
    });

    expect(report.passed).toBe(false);
    expect(report.httpStatus).toBe(301);
    const http = checkOf(report, "http_status");
    expect(http.status).toBe("error");
    expect(http.message).toMatch(/hors du domaine/i);
    expect(checkOf(report, "canonical").status).toBe("skipped");
  });
});

describe("runPagePreflight — indexabilité (noindex meta, X-Robots-Tag, canonical)", () => {
  it("détecte <meta name=\"robots\" content=\"noindex\"> et <meta name=\"googlebot\" content=\"none\">", async () => {
    for (const opts of [{ robotsMeta: "noindex, follow" }, { googlebotMeta: "none" }]) {
      const { fetcher } = createMockFetcher({
        "https://exemple.test/guide": { status: 200, body: htmlPage(opts) },
      });
      const report = await runPagePreflight(SITE, "https://exemple.test/guide", {
        fetcher,
        sitemapUrls: ["https://exemple.test/guide"],
      });
      expect(report.passed).toBe(false);
      expect(checkOf(report, "noindex_meta").status).toBe("error");
      expect(checkOf(report, "noindex_header").status).toBe("pass");
    }
  });

  it("détecte X-Robots-Tag: noindex (et ignore bingbot: noindex)", async () => {
    const blocked = createMockFetcher({
      "https://exemple.test/guide": {
        status: 200,
        headers: { "X-Robots-Tag": "noindex, noarchive" },
        body: htmlPage(),
      },
    });
    const rBlocked = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher: blocked.fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
    });
    expect(rBlocked.passed).toBe(false);
    expect(checkOf(rBlocked, "noindex_header").status).toBe("error");
    expect(checkOf(rBlocked, "noindex_meta").status).toBe("pass");

    const bingOnly = createMockFetcher({
      "https://exemple.test/guide": {
        status: 200,
        headers: { "x-robots-tag": "bingbot: noindex" },
        body: htmlPage(),
      },
    });
    const rBing = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher: bingOnly.fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
    });
    expect(rBing.passed).toBe(true);
    expect(checkOf(rBing, "noindex_header").status).toBe("pass");
  });

  it("signale une canonique absente, relative/invalide ou hors domaine", async () => {
    const cases: Array<{ label: string; canonical: string | null; expectedReason: string }> = [
      { label: "absente", canonical: null, expectedReason: "missing" },
      { label: "relative", canonical: "/guide", expectedReason: "invalid" },
      { label: "invalide", canonical: "pas-une-url", expectedReason: "invalid" },
      { label: "hors domaine", canonical: "https://autre.org/guide", expectedReason: "out_of_domain" },
    ];

    for (const c of cases) {
      const { fetcher } = createMockFetcher({
        "https://exemple.test/guide": { status: 200, body: htmlPage({ canonical: c.canonical }) },
      });
      const report = await runPagePreflight(SITE, "https://exemple.test/guide", {
        fetcher,
        sitemapUrls: ["https://exemple.test/guide"],
      });
      expect(report.passed, c.label).toBe(false);
      const canon = checkOf(report, "canonical");
      expect(canon.status, c.label).toBe("error");
      expect(canon.details?.reason, c.label).toBe(c.expectedReason);
    }
  });

  it("sonde une canonique différente : 404 => error, noindex => error, 200 indexable => warn", async () => {
    // Cible 404
    const f404 = createMockFetcher({
      "https://exemple.test/guide": { status: 200, body: htmlPage({ canonical: "https://exemple.test/autre" }) },
      "https://exemple.test/autre": { status: 404, body: "introuvable" },
    });
    const r404 = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher: f404.fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
    });
    expect(r404.passed).toBe(false);
    expect(checkOf(r404, "canonical")).toMatchObject({ status: "error", details: { reason: "target_status", status: 404 } });

    // Cible noindex (en-tête)
    const fNoindex = createMockFetcher({
      "https://exemple.test/guide": { status: 200, body: htmlPage({ canonical: "https://exemple.test/autre" }) },
      "https://exemple.test/autre": {
        status: 200,
        headers: { "x-robots-tag": "noindex" },
        body: htmlPage({ canonical: "https://exemple.test/autre" }),
      },
    });
    const rNoindex = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher: fNoindex.fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
    });
    expect(rNoindex.passed).toBe(false);
    expect(checkOf(rNoindex, "canonical")).toMatchObject({ status: "error", details: { reason: "target_noindex" } });

    // Cible 200 indexable -> warn (n'empêche pas passed)
    const fWarn = createMockFetcher({
      "https://exemple.test/guide": { status: 200, body: htmlPage({ canonical: "https://exemple.test/reference" }) },
      "https://exemple.test/reference": {
        status: 200,
        body: htmlPage({ canonical: "https://exemple.test/reference" }),
      },
    });
    const rWarn = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher: fWarn.fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
    });
    expect(rWarn.passed).toBe(true);
    expect(checkOf(rWarn, "canonical")).toMatchObject({ status: "warn", details: { reason: "points_elsewhere" } });
    expect(rWarn.summary.warnings).toBe(1);

    // Cible qui redirige hors domaine sans renseigner leftDomain (finalUrl externe) => error
    const fCrossDomain = createMockFetcher({
      "https://exemple.test/guide": { status: 200, body: htmlPage({ canonical: "https://exemple.test/redir" }) },
      "https://exemple.test/redir": {
        status: 200,
        finalUrl: "https://externe.org/cible",
        leftDomain: null,
        body: htmlPage({ canonical: "https://externe.org/cible" }),
      },
    });
    const rCrossDomain = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher: fCrossDomain.fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
    });
    expect(rCrossDomain.passed).toBe(false);
    expect(checkOf(rCrossDomain, "canonical")).toMatchObject({
      status: "error",
      details: { reason: "target_out_of_domain" },
    });
  });
});

describe("runPagePreflight — sitemap", () => {
  it("avertit sans jamais bloquer si la page est absente du sitemap, et charge sitemap.xml via loadSitemaps", async () => {
    const { fetcher } = createMockFetcher({
      "https://exemple.test/nouvelle": { status: 200, body: htmlPage({ canonical: "https://exemple.test/nouvelle" }) },
      "https://exemple.test/robots.txt": {
        status: 200,
        headers: { "content-type": "text/plain" },
        body: "User-agent: *\nSitemap: https://exemple.test/sitemap.xml\n",
      },
      "https://exemple.test/sitemap.xml": {
        status: 200,
        headers: { "content-type": "application/xml" },
        body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://exemple.test/existante</loc></url></urlset>`,
      },
    });

    const rWarn = await runPagePreflight(SITE, "https://exemple.test/nouvelle", { fetcher });
    expect(rWarn.passed).toBe(true);
    expect(checkOf(rWarn, "sitemap").status).toBe("warn");
    expect(checkOf(rWarn, "sitemap").inconclusive).toBeUndefined();

    const rInjected = await runPagePreflight(SITE, "https://exemple.test/nouvelle", { fetcher, sitemapUrls: [] });
    expect(rInjected.passed).toBe(true);
    expect(checkOf(rInjected, "sitemap").status).toBe("warn");

    const fPresent = createMockFetcher({
      "https://exemple.test/existante": { status: 200, body: htmlPage({ canonical: "https://exemple.test/existante" }) },
      "https://exemple.test/robots.txt": { status: 404, headers: { "content-type": "text/plain" }, body: "" },
      "https://exemple.test/sitemap.xml": {
        status: 200,
        headers: { "content-type": "application/xml" },
        body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://exemple.test/existante/</loc></url></urlset>`,
      },
    });
    const rOk = await runPagePreflight(SITE, "https://exemple.test/existante", { fetcher: fPresent.fetcher });
    expect(rOk.passed).toBe(true);
    expect(checkOf(rOk, "sitemap").status).toBe("pass");
  });

  const TARGET = "https://exemple.test/p";
  const xml = (root: "urlset" | "sitemapindex", locs: string[]): MockSpec => ({
    status: 200,
    headers: { "content-type": "application/xml" },
    body: `<?xml version="1.0"?><${root}>${locs
      .map((u) => (root === "urlset" ? `<url><loc>${u}</loc></url>` : `<sitemap><loc>${u}</loc></sitemap>`))
      .join("")}</${root}>`,
  });
  const indexOf = (children: number, over: Record<string, MockSpec>) => {
    const urls = Array.from({ length: children }, (_, i) => `https://exemple.test/s${i}.xml`);
    return createMockFetcher(
      {
        [TARGET]: { status: 200, body: htmlPage({ canonical: TARGET }) },
        "https://exemple.test/robots.txt": {
          status: 200,
          headers: { "content-type": "text/plain" },
          body: "Sitemap: https://exemple.test/index.xml",
        },
        "https://exemple.test/index.xml": xml("sitemapindex", urls),
        ...over,
      },
      async () => xml("urlset", ["https://exemple.test/autre"]),
    ).fetcher;
  };

  it("sitemap lu en partie (enfant en erreur, ou index au-delà du plafond) : à revérifier, jamais « absente »", async () => {
    const childDown = await runPagePreflight(SITE, TARGET, {
      fetcher: indexOf(4, { "https://exemple.test/s3.xml": { status: 503 } }),
    });
    const tooMany = await runPagePreflight(SITE, TARGET, {
      fetcher: indexOf(25, { "https://exemple.test/s21.xml": xml("urlset", [TARGET]) }),
    });
    for (const report of [childDown, tooMany]) {
      expect(report.passed).toBe(true);
      expect(checkOf(report, "sitemap")).toMatchObject({ status: "warn", inconclusive: true });
      expect(checkOf(report, "sitemap").message).not.toMatch(/ne figure pas/);
    }
  });

  it("un enfant en erreur n'empêche pas de trouver la page dans un autre", async () => {
    const report = await runPagePreflight(SITE, TARGET, {
      fetcher: indexOf(4, {
        "https://exemple.test/s1.xml": { status: 503 },
        "https://exemple.test/s2.xml": xml("urlset", [TARGET]),
      }),
    });
    expect(checkOf(report, "sitemap").status).toBe("pass");
  });
});

describe("runPagePreflight — liens internes sortants", () => {
  it("détecte les liens internes cassés (404, 500), et confirme par GET toute réponse HEAD en erreur", async () => {
    const { fetcher, calls } = createMockFetcher({
      "https://exemple.test/guide": {
        status: 200,
        body: htmlPage({
          links: ["/ok", "/fallback-405", "/fallback-501", "/introuvable", "/serveur", "/panne"],
        }),
      },
      "HEAD https://exemple.test/ok": { status: 200 },
      "HEAD https://exemple.test/fallback-405": { status: 405 },
      "GET https://exemple.test/fallback-405": { status: 200 },
      "HEAD https://exemple.test/fallback-501": { status: 501 },
      "GET https://exemple.test/fallback-501": { status: 200 },
      "HEAD https://exemple.test/introuvable": { status: 404 },
      "GET https://exemple.test/introuvable": { status: 404 },
      "HEAD https://exemple.test/serveur": { status: 500 },
      "GET https://exemple.test/serveur": { status: 500 },
      "GET https://exemple.test/panne": { error: new FetchGuardError("CONNECT", "connexion refusée") },
      "HEAD https://exemple.test/panne": { error: new FetchGuardError("CONNECT", "connexion refusée") },
    });

    const report = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
    });

    expect(report.passed).toBe(false);
    const linksCheck = checkOf(report, "internal_links");
    expect(linksCheck.status).toBe("error");
    const broken = linksCheck.details?.broken as Array<{ url: string; status: number | null }>;
    expect(broken.map((b) => b.url).sort()).toEqual([
      "https://exemple.test/introuvable",
      "https://exemple.test/serveur",
    ]);
    // Une erreur réseau n'est pas la preuve d'un lien cassé.
    expect(linksCheck.details?.unverified).toEqual([
      { url: "https://exemple.test/panne", status: null, reason: "connexion impossible" },
    ]);
    // Fallback GET bien exécuté sur 405 et 501 mais pas sur /ok
    expect(calls).toContainEqual({ url: "https://exemple.test/fallback-405", method: "HEAD" });
    expect(calls).toContainEqual({ url: "https://exemple.test/fallback-405", method: "GET" });
    expect(calls).toContainEqual({ url: "https://exemple.test/fallback-501", method: "GET" });
    expect(calls).not.toContainEqual({ url: "https://exemple.test/ok", method: "GET" });
  });

  const withLink = (href: string, head: MockSpec, get: MockSpec = head, opts: PreflightOptions = {}) => {
    const url = new URL(href, "https://exemple.test").href;
    const { fetcher } = createMockFetcher({
      "https://exemple.test/guide": { status: 200, body: htmlPage({ links: [href] }) },
      [`HEAD ${url}`]: head,
      [`GET ${url}`]: get,
    });
    return runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
      ...opts,
    });
  };

  it.each([403, 404, 429, 500])("lien sain malgré un HEAD refusé en %i : le GET fait foi", async (status) => {
    const report = await withLink("/a", { status }, { status: 200 });
    expect(checkOf(report, "internal_links").status).toBe("pass");
  });

  it.each([401, 403, 429, 503])("lien en %i même en GET : non vérifiable, jamais cassé", async (status) => {
    const report = await withLink("/espace-client", { status });
    expect(report.passed).toBe(true);
    expect(checkOf(report, "internal_links")).toMatchObject({
      status: "warn",
      inconclusive: true,
      details: { unverified: [{ url: "https://exemple.test/espace-client", status }] },
    });
  });

  it.each([404, 410, 500, 502])("lien en %i confirmé par GET : cassé", async (status) => {
    const report = await withLink("/a", { status });
    expect(report.passed).toBe(false);
    expect(report.inconclusive).toBe(false);
    expect(checkOf(report, "internal_links")).toMatchObject({
      status: "error",
      details: { broken: [{ url: "https://exemple.test/a", status }] },
    });
  });

  it("ignore les adresses techniques /cdn-cgi/ de Cloudflare", async () => {
    const report = await withLink("/cdn-cgi/l/email-protection", { status: 404 });
    expect(checkOf(report, "internal_links")).toMatchObject({ status: "pass", details: { checked: 0 } });
  });

  it("un seul lien lent ne consomme que son propre délai et donne un avertissement", async () => {
    const report = await withLink("/lent", { status: 200, delayMs: 400 }, undefined, { probeTimeoutMs: 40 });
    expect(report.passed).toBe(true);
    expect(checkOf(report, "internal_links")).toMatchObject({
      status: "warn",
      inconclusive: true,
      details: { timedOut: true, truncated: true },
    });
    expect(checkOf(report, "internal_links").message).toMatch(/revérifier/);
  });

  it("borne les requêtes simultanées tous contrôles confondus", async () => {
    const links = Array.from({ length: 20 }, (_, i) => `/page-${i}`);
    const hreflangs = ["en", "es", "de", "it", "pt"].map((lang) => ({ lang, href: `https://exemple.test/${lang}` }));
    const { fetcher, maxInFlight } = createMockFetcher(
      {
        "https://exemple.test/guide": {
          status: 200,
          body: htmlPage({ links, hreflangs, canonical: "https://exemple.test/autre" }),
        },
      },
      async () => ({ status: 200, delayMs: 5 }),
    );
    await runPagePreflight(SITE, "https://exemple.test/guide", { fetcher });
    expect(maxInFlight()).toBeLessThanOrEqual(PREFLIGHT_TOTAL_CONCURRENCY);
    expect(PREFLIGHT_TOTAL_CONCURRENCY).toBe(4);
  });

  it("plafonne à 50 liens internes (truncated: true) avec concurrence bornée à 3", async () => {
    const manyLinks = Array.from({ length: PREFLIGHT_MAX_INTERNAL_LINKS + 12 }, (_, i) => `/page-${i + 1}`);
    const { fetcher, calls, maxInFlight } = createMockFetcher(
      {
        "https://exemple.test/guide": { status: 200, body: htmlPage({ links: manyLinks }) },
      },
      async () => ({ status: 200, delayMs: 3 }),
    );

    const report = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher,
      sitemapUrls: ["https://exemple.test/guide"],
    });

    expect(report.passed).toBe(true);
    expect(report.truncated).toBe(true);
    const linksCheck = checkOf(report, "internal_links");
    expect(linksCheck.status).toBe("pass");
    expect(linksCheck.details).toMatchObject({
      checked: PREFLIGHT_MAX_INTERNAL_LINKS,
      totalFound: PREFLIGHT_MAX_INTERNAL_LINKS + 12,
      truncated: true,
    });
    const headCalls = calls.filter((c) => c.method === "HEAD");
    expect(headCalls).toHaveLength(PREFLIGHT_MAX_INTERNAL_LINKS);
    expect(maxInFlight()).toBeLessThanOrEqual(PREFLIGHT_CONCURRENCY + 1); // liens, et robots.txt en parallèle
  });
});

describe("runPagePreflight — hreflang", () => {
  it("valide un ensemble hreflang complet avec retour réciproque", async () => {
    const { fetcher } = createMockFetcher({
      "https://exemple.test/fr/guide": {
        status: 200,
        body: htmlPage({
          canonical: "https://exemple.test/fr/guide",
          hreflangs: [
            { lang: "fr", href: "https://exemple.test/fr/guide" },
            { lang: "en-US", href: "https://exemple.test/en/guide" },
            { lang: "x-default", href: "https://exemple.test/fr/guide" },
          ],
        }),
      },
      "https://exemple.test/en/guide": {
        status: 200,
        body: htmlPage({
          canonical: "https://exemple.test/en/guide",
          hreflangs: [
            { lang: "fr", href: "https://exemple.test/fr/guide" },
            { lang: "en-US", href: "https://exemple.test/en/guide" },
            { lang: "x-default", href: "https://exemple.test/fr/guide" },
          ],
        }),
      },
    });

    const report = await runPagePreflight(SITE, "https://exemple.test/fr/guide", {
      fetcher,
      sitemapUrls: ["https://exemple.test/fr/guide"],
    });

    expect(report.passed).toBe(true);
    expect(checkOf(report, "hreflang").status).toBe("pass");
    expect(report.summary).toEqual({ errors: 0, warnings: 0, passed: 8 });
  });

  it("détecte code invalide, doublon de langue, cible 404, cible noindex et lien retour manquant", async () => {
    // Code invalide + doublon
    const fInvalidDup = createMockFetcher({
      "https://exemple.test/fr/guide": {
        status: 200,
        body: htmlPage({
          canonical: "https://exemple.test/fr/guide",
          hreflangs: [
            { lang: "fr_FR", href: "https://exemple.test/fr/guide" },
            { lang: "en", href: "https://exemple.test/en/guide" },
            { lang: "en", href: "https://exemple.test/en-bis/guide" },
          ],
        }),
      },
      "https://exemple.test/en/guide": {
        status: 200,
        body: htmlPage({
          canonical: "https://exemple.test/en/guide",
          hreflangs: [{ lang: "fr", href: "https://exemple.test/fr/guide" }],
        }),
      },
      "https://exemple.test/en-bis/guide": {
        status: 200,
        body: htmlPage({
          canonical: "https://exemple.test/en-bis/guide",
          hreflangs: [{ lang: "fr", href: "https://exemple.test/fr/guide" }],
        }),
      },
    });
    const rInvalidDup = await runPagePreflight(SITE, "https://exemple.test/fr/guide", {
      fetcher: fInvalidDup.fetcher,
      sitemapUrls: ["https://exemple.test/fr/guide"],
    });
    expect(rInvalidDup.passed).toBe(false);
    expect(checkOf(rInvalidDup, "hreflang")).toMatchObject({
      status: "error",
      details: { invalidCodes: ["fr_FR"], duplicateCodes: ["en"] },
    });

    // Cible 404, cible noindex, cible sans retour
    const fTargets = createMockFetcher({
      "https://exemple.test/fr/guide": {
        status: 200,
        body: htmlPage({
          canonical: "https://exemple.test/fr/guide",
          hreflangs: [
            { lang: "en", href: "https://exemple.test/en-404" },
            { lang: "es", href: "https://exemple.test/es-noindex" },
            { lang: "de", href: "https://exemple.test/de-no-return" },
          ],
        }),
      },
      "https://exemple.test/en-404": { status: 404, body: "Not found" },
      "https://exemple.test/es-noindex": {
        status: 200,
        body: htmlPage({
          canonical: "https://exemple.test/es-noindex",
          robotsMeta: "noindex",
          hreflangs: [{ lang: "fr", href: "https://exemple.test/fr/guide" }],
        }),
      },
      "https://exemple.test/de-no-return": {
        status: 200,
        body: htmlPage({
          canonical: "https://exemple.test/de-no-return",
          hreflangs: [{ lang: "de", href: "https://exemple.test/de-no-return" }],
        }),
      },
    });
    const rTargets = await runPagePreflight(SITE, "https://exemple.test/fr/guide", {
      fetcher: fTargets.fetcher,
      sitemapUrls: ["https://exemple.test/fr/guide"],
    });
    expect(rTargets.passed).toBe(false);
    const hl = checkOf(rTargets, "hreflang");
    expect(hl.status).toBe("error");
    expect(hl.details?.targetErrors).toEqual([{ url: "https://exemple.test/en-404", status: 404 }]);
    expect(hl.details?.targetNoindex).toEqual(["https://exemple.test/es-noindex"]);
    expect(hl.details?.missingReturn).toEqual(["https://exemple.test/de-no-return"]);
  });

  it("plafonne le sondage hreflang à 10 cibles et marque truncated: true", async () => {
    const langs = ["en", "es", "de", "it", "pt", "nl", "sv", "da", "fi", "no", "pl", "cs"];
    const hreflangs = langs.map((lang) => ({ lang, href: `https://exemple.test/${lang}/guide` }));
    const routes: Record<string, MockSpec> = {
      "https://exemple.test/fr/guide": {
        status: 200,
        body: htmlPage({ canonical: "https://exemple.test/fr/guide", hreflangs }),
      },
    };
    for (const h of hreflangs) {
      routes[h.href] = {
        status: 200,
        body: htmlPage({
          canonical: h.href,
          hreflangs: [{ lang: "fr", href: "https://exemple.test/fr/guide" }],
        }),
      };
    }

    const { fetcher } = createMockFetcher(routes);
    const report = await runPagePreflight(SITE, "https://exemple.test/fr/guide", {
      fetcher,
      sitemapUrls: ["https://exemple.test/fr/guide"],
    });

    expect(report.passed).toBe(true);
    expect(report.truncated).toBe(true);
    expect(checkOf(report, "hreflang")).toMatchObject({
      status: "pass",
      details: { probedTargets: PREFLIGHT_MAX_HREFLANG_TARGETS, truncated: true },
    });
  });
});

describe("runPagePreflight — timeout global", () => {
  it("échoue proprement si la page principale dépasse le délai global", async () => {
    const hangingFetcher: GuardedFetcher = {
      fetchOnce: () => new Promise(() => {}),
      fetchFollow: () => new Promise(() => {}),
      assertAllowed: async () => {},
    };

    const started = Date.now();
    const report = await runPagePreflight(SITE, "https://exemple.test/lente", {
      fetcher: hangingFetcher,
      timeoutMs: 60,
      sitemapUrls: ["https://exemple.test/lente"],
    });
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(1500);
    expect(report.passed).toBe(false);
    expect(report.inconclusive).toBe(true);
    expect(report.httpStatus).toBeNull();
    expect(checkOf(report, "http_status")).toMatchObject({
      status: "error",
      inconclusive: true,
      details: { timedOut: true },
    });
    expect(checkOf(report, "canonical").status).toBe("skipped");
  });

  it("interrompt les sondes secondaires si le délai global expire après le fetch principal", async () => {
    const { fetcher } = createMockFetcher({
      "https://exemple.test/guide": {
        status: 200,
        body: htmlPage({ links: ["/lent"] }),
      },
      "HEAD https://exemple.test/lent": async () => new Promise<MockSpec>(() => {}),
    });

    const started = Date.now();
    const report = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher,
      timeoutMs: 80,
      sitemapUrls: ["https://exemple.test/guide"],
    });
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(1500);
    expect(report.passed).toBe(true);
    expect(checkOf(report, "http_status").status).toBe("pass");
    expect(checkOf(report, "internal_links")).toMatchObject({
      status: "warn",
      inconclusive: true,
      details: { timedOut: true },
    });
  });

  it("avertit (timedOut, truncated) sans bloquer si un sitemap enfant expire après lecture d'un sitemap_index.xml", async () => {
    const { fetcher } = createMockFetcher({
      "https://exemple.test/guide": { status: 200, body: htmlPage() },
      "https://exemple.test/robots.txt": { status: 404, headers: { "content-type": "text/plain" }, body: "" },
      "https://exemple.test/sitemap.xml": {
        status: 200,
        headers: { "content-type": "application/xml" },
        body: `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://exemple.test/sitemap-enfant.xml</loc></sitemap></sitemapindex>`,
      },
      "https://exemple.test/sitemap-enfant.xml": async () => new Promise<MockSpec>(() => {}),
    });

    const started = Date.now();
    const report = await runPagePreflight(SITE, "https://exemple.test/guide", {
      fetcher,
      timeoutMs: 80,
    });
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(1500);
    expect(report.passed).toBe(true);
    expect(report.truncated).toBe(true);
    expect(checkOf(report, "sitemap")).toMatchObject({
      status: "warn",
      inconclusive: true,
      details: { timedOut: true },
    });
  });

  it("sonde bornée par le délai global et coupée 1 ms avant lui : compte comme délai dépassé (sitemap, canonique, hreflang, liens)", async () => {
    const never = () => new Promise<MockSpec>(() => {});
    const xml = { "content-type": "application/xml" };
    const index = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://exemple.test/enfant.xml</loc></sitemap></sitemapindex>`;
    const cases: Array<{ id: PreflightCheckId; page: Parameters<typeof htmlPage>[0]; slow: string; sitemapUrls?: string[]; details: Record<string, unknown> }> = [
      { id: "sitemap", page: {}, slow: "https://exemple.test/enfant.xml", details: { timedOut: true } },
      { id: "canonical", page: { canonical: "https://exemple.test/autre" }, slow: "https://exemple.test/autre", sitemapUrls: [], details: { reason: "timeout" } },
      { id: "hreflang", page: { hreflangs: [{ lang: "en", href: "https://exemple.test/en" }] }, slow: "https://exemple.test/en", sitemapUrls: [], details: { timedOut: true } },
      { id: "internal_links", page: { links: ["/lent"] }, slow: "https://exemple.test/lent", sitemapUrls: [], details: { timedOut: true } },
    ];
    for (const { id, page, slow, sitemapUrls, details } of cases) {
      // Seules les minuteries sont simulées ; l'horloge est réglée à la main, en avance de 1 ms sur elles.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const start = 1_800_000_000_000;
      let clock = start;
      const spy = vi.spyOn(Date, "now").mockImplementation(() => clock);
      try {
        const { fetcher } = createMockFetcher({
          "https://exemple.test/guide": () => {
            clock = start + 1;
            return { status: 200, body: htmlPage(page) };
          },
          "https://exemple.test/robots.txt": { status: 404, body: "" },
          "https://exemple.test/sitemap.xml": { status: 200, headers: xml, body: index },
          [slow]: never,
        });
        const running = runPagePreflight(SITE, "https://exemple.test/guide", { fetcher, timeoutMs: 80, now: FIXED_NOW, ...(sitemapUrls ? { sitemapUrls } : {}) });
        await vi.advanceTimersByTimeAsync(78);
        clock = start + 79; // le délai global (80 ms) n'est pas encore atteint, ni pour l'horloge ni pour sa minuterie
        await vi.advanceTimersByTimeAsync(1);
        const report = await running;
        expect(checkOf(report, id), id).toMatchObject({ status: "warn", inconclusive: true, details });
        expect(report.truncated, id).toBe(true);
        expect(report.passed, id).toBe(true);
      } finally {
        spy.mockRestore();
        vi.useRealTimers();
      }
    }
  });

  it("cible canonique ou hreflang trop lente ou refusée : avertissement à revérifier", async () => {
    for (const slow of [{ status: 200, delayMs: 400 }, { status: 503 }, { error: new FetchGuardError("CONNECT", "x") }]) {
      const { fetcher } = createMockFetcher({
        "https://exemple.test/guide": {
          status: 200,
          body: htmlPage({
            canonical: "https://exemple.test/reference",
            hreflangs: [{ lang: "en", href: "https://exemple.test/en" }],
          }),
        },
        "https://exemple.test/reference": slow,
        "https://exemple.test/en": slow,
      });
      const report = await runPagePreflight(SITE, "https://exemple.test/guide", {
        fetcher,
        probeTimeoutMs: 40,
        sitemapUrls: ["https://exemple.test/guide"],
      });
      expect(report.passed).toBe(true);
      expect(checkOf(report, "canonical")).toMatchObject({ status: "warn", inconclusive: true });
      expect(checkOf(report, "hreflang")).toMatchObject({ status: "warn", inconclusive: true });
    }
  });
});

describe("runPagePreflight — site injoignable ou page cassée", () => {
  const PAGE = "https://exemple.test/p";
  const HOME = "https://exemple.test/";
  const run = (routes: Record<string, MockSpec | MockHandler>, url = PAGE) =>
    runPagePreflight(SITE, url, { fetcher: createMockFetcher(routes).fetcher, retryDelayMs: 1, sitemapUrls: [url] });

  it("5xx passager : la seconde lecture suffit", async () => {
    let n = 0;
    const report = await run({ [PAGE]: () => (n++ === 0 ? { status: 502 } : { status: 200, body: htmlPage({ canonical: PAGE }) }) });
    expect(report.passed).toBe(true);
    expect(n).toBe(2);
  });

  it.each([
    ["page en 503", { [PAGE]: { status: 503 }, [HOME]: { status: 200 } }],
    ["tout le site en 500", { [PAGE]: { status: 500 }, [HOME]: { status: 500 } }],
    ["connexion refusée", { [PAGE]: { error: new FetchGuardError("CONNECT", "x") } }],
    ["accès refusé au robot", { [PAGE]: { status: 403 } }],
  ])("%s : non conclu, à retenter", async (_label, routes) => {
    const report = await run(routes);
    expect(report).toMatchObject({ passed: false, inconclusive: true });
    expect(checkOf(report, "http_status")).toMatchObject({ status: "error", inconclusive: true });
  });

  it.each([
    ["404", { [PAGE]: { status: 404 } }],
    ["500 alors que l'accueil répond", { [PAGE]: { status: 500 }, [HOME]: { status: 200 } }],
    ["certificat invalide", { [PAGE]: { error: new FetchGuardError("TLS", "x") } }],
  ])("%s : page cassée, pas de nouvelle tentative", async (_label, routes) => {
    expect(await run(routes)).toMatchObject({ passed: false, inconclusive: false });
  });
});

describe("runPagePreflight — préversion (publicUrl)", () => {
  const PREVIEW = "http://localhost:3000/nouvelle";
  const PROD = "https://exemple.test/nouvelle";
  const LOCAL: PreflightOptions = {
    domainAliases: ["localhost"],
    allowNonStandardPort: true,
    allowPrivateAddress: true,
    publicUrl: PROD,
  };

  it("compare canonique, sitemap et hreflang à l'adresse de production, sans rien lire en production", async () => {
    const { fetcher, calls } = createMockFetcher({
      [PREVIEW]: {
        status: 200,
        body: htmlPage({
          canonical: PROD,
          links: ["https://exemple.test/autre-nouvelle"],
          hreflangs: [
            { lang: "fr", href: PROD },
            { lang: "en", href: "https://exemple.test/en/new" },
          ],
        }),
      },
      "http://localhost:3000/autre-nouvelle": { status: 200 },
      "http://localhost:3000/en/new": { status: 200, body: htmlPage({ hreflangs: [{ lang: "fr", href: PROD }] }) },
      "http://localhost:3000/robots.txt": {
        status: 200,
        headers: { "content-type": "text/plain" },
        body: "Sitemap: https://exemple.test/sitemap.xml",
      },
      "http://localhost:3000/sitemap.xml": {
        status: 200,
        headers: { "content-type": "application/xml" },
        body: `<urlset><url><loc>${PROD}</loc></url></urlset>`,
      },
    });
    const report = await runPagePreflight(SITE, PREVIEW, { ...LOCAL, fetcher });
    expect(report).toMatchObject({ url: PREVIEW, publicUrl: PROD, passed: true, summary: { errors: 0, warnings: 0, passed: 8 } });
    expect(calls.every((c) => c.url.startsWith("http://localhost:3000/"))).toBe(true);
  });

  it("signale une canonique restée sur l'adresse de préversion, et refuse une adresse publique hors domaine", async () => {
    const { fetcher } = createMockFetcher({ [PREVIEW]: { status: 200, body: htmlPage({ canonical: PREVIEW }) } });
    const report = await runPagePreflight(SITE, PREVIEW, { ...LOCAL, fetcher, sitemapUrls: [PROD] });
    expect(checkOf(report, "canonical")).toMatchObject({ status: "warn", details: { reason: "preview_origin" } });

    const foreign = await runPagePreflight(SITE, PREVIEW, { ...LOCAL, fetcher, publicUrl: "https://autre.org/nouvelle" });
    expect(foreign).toMatchObject({ passed: false, inconclusive: false });
  });
});

describe("runPagePreflight — comparaison d'adresses, robots.txt et redirections", () => {
  const PAGE = "https://exemple.test/p";

  it("ignore www et les paramètres de suivi, mais pas un vrai paramètre", async () => {
    const { fetcher } = createMockFetcher({}, async (req) =>
      req.url.endsWith("/robots.txt") ? { status: 404 } : { status: 200, body: htmlPage({ canonical: PAGE }) },
    );
    const run = (url: string) => runPagePreflight(SITE, url, { fetcher, sitemapUrls: ["https://www.exemple.test/p/"] });
    for (const url of [`${PAGE}?utm_source=x&gclid=1&fbclid=2`, "https://www.exemple.test/p"]) {
      const report = await run(url);
      expect(checkOf(report, "canonical").status, url).toBe("pass");
      expect(checkOf(report, "sitemap").status, url).toBe("pass");
    }
    const other = await run(`${PAGE}?page=2`);
    expect(checkOf(other, "canonical").status).toBe("warn");
    expect(checkOf(other, "sitemap").status).toBe("warn");
  });

  it("Disallow de robots.txt visant la page : error ; visant une autre page ou un autre robot : pass ; illisible : à revérifier", async () => {
    const run = async (robots: MockSpec) => {
      const { fetcher } = createMockFetcher({
        [PAGE]: { status: 200, body: htmlPage({ canonical: PAGE }) },
        "https://exemple.test/robots.txt": { headers: { "content-type": "text/plain" }, ...robots },
      });
      return runPagePreflight(SITE, PAGE, { fetcher, sitemapUrls: [PAGE] });
    };
    const blocked = await run({ body: "User-agent: *\nDisallow: /p" });
    expect(blocked.passed).toBe(false);
    expect(checkOf(blocked, "robots_txt").status).toBe("error");
    for (const body of ["User-agent: *\nDisallow: /q", "User-agent: GPTBot\nDisallow: /"]) {
      expect(checkOf(await run({ body }), "robots_txt").status, body).toBe("pass");
    }
    const down = await run({ status: 503 });
    expect(down.passed).toBe(true);
    expect(checkOf(down, "robots_txt")).toMatchObject({ status: "warn", inconclusive: true });
  });

  it("redirection vers une autre page du site : avertissement ; http vers https ou www : aucun", async () => {
    const run = async (from: string, finalUrl: string) => {
      const { fetcher } = createMockFetcher({
        [from]: { status: 200, chain: [{ url: from, status: 301 }], finalUrl, body: htmlPage({ canonical: finalUrl }) },
      });
      return checkOf(await runPagePreflight(SITE, from, { fetcher, sitemapUrls: [finalUrl] }), "http_status");
    };
    expect(await run(PAGE, "https://exemple.test/")).toMatchObject({ status: "warn", details: { reason: "redirected_elsewhere" } });
    expect((await run("http://exemple.test/p", "https://www.exemple.test/p/")).status).toBe("pass");
  });

  it("X-Robots-Tag : en-têtes fusionnés et unavailable_after dépassé", async () => {
    const now = new Date("2027-01-01T00:00:00Z");
    const cases: Array<[string, boolean]> = [
      ["bingbot: noindex", false],
      ["bingbot: noindex, nofollow", false],
      ["bingbot: nofollow, noindex", true], // deux en-têtes fusionnés : le noindex peut viser tous les robots
      ["googlebot: noindex", true],
      ["bingbot: noindex, googlebot: nofollow", false],
      ["max-snippet: 20, noarchive", false],
      ["unavailable_after: 2020-01-01", true],
      ["unavailable_after: 25 Jun 2010 15:00:00 PST", true],
      ["unavailable_after: Friday, 25-Jun-10 15:00:00 UTC", true],
      ["unavailable_after: 2030-01-01", false],
      ["bingbot: unavailable_after: 2020-01-01", false],
      ["unavailable_after: pas une date", false],
    ];
    for (const [value, expected] of cases) expect(hasXRobotsNoindex(value, now), value).toBe(expected);
  });
});
