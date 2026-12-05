import { describe, expect, it } from "vitest";
import { SITE_CHECKS } from "./checks-logic-site";
import { AUDIT_CHECKS } from "./checks-catalog";
import { defaultParams, makeFacts, makeSiteEnv } from "./checks-logic-testkit";
import type { AuditSiteFactsExtended as AuditSiteFacts } from "./site-facts";

const IDS = [
  "robots-missing", "robots-invalid", "robots-blocks-all", "robots-sitemap-not-declared", "robots-sitemap-unreachable",
  "robots-crawl-delay", "robots-too-large", "robots-ai-gptbot-blocked", "robots-ai-claudebot-blocked",
  "robots-ai-perplexitybot-blocked", "robots-ai-google-extended-blocked", "robots-ai-ccbot-blocked", "cert-expired",
  "cert-expiring-soon", "cert-hostname-mismatch", "http-no-redirect-to-https", "http-redirect-temporary", "site-not-https", "sitemap-missing",
  "hreflang-missing-multilingual", "site-no-organization-schema", "gsc-known-not-crawled",
  "security-hsts-missing", "security-csp-missing", "security-x-content-type-options-missing", "security-frame-protection-missing",
  "security-referrer-policy-missing",
];

function run(id: string, facts: AuditSiteFacts = makeFacts(), env = makeSiteEnv()) {
  return SITE_CHECKS[id](facts, env, defaultParams(id));
}
function withRobots(text: string, valid = true): AuditSiteFacts {
  return makeFacts({ robotsTxt: { present: true, valid, text } });
}
const ABSENT = makeFacts({ robotsTxt: { present: false, valid: false, text: null } });
const DAY = 86_400_000;

describe("registre SITE_CHECKS", () => {
  it("couvre exactement les 27 identifiants, avec la portée site", () => {
    expect(Object.keys(SITE_CHECKS).sort()).toEqual([...IDS].sort());
    for (const id of IDS) expect(AUDIT_CHECKS.find((c) => c.id === id)?.scope).toBe("site");
  });
  it("le cas sain ne déclenche rien", () => {
    for (const id of IDS.filter((i) => i !== "robots-missing")) expect(run(id), id).toBeNull();
    expect(run("robots-missing")).toBeNull();
  });
});

describe("robots.txt absent : seul robots-missing se déclenche", () => {
  it("robots-missing", () => expect(run("robots-missing", ABSENT)).not.toBeNull());
  it.each(IDS.filter((i) => i.startsWith("robots-") && i !== "robots-missing"))("%s se tait", (id) => {
    expect(run(id, ABSENT)).toBeNull();
  });
});

describe("robots-invalid", () => {
  it("valid faux", () => expect(run("robots-invalid", withRobots("User-agent: *\nDisallow:\n", false))).not.toBeNull());
  it("lignes invalides", () => expect(run("robots-invalid", withRobots("User-agent: *\nFoo: bar\n"))).toMatchObject({ lignesInvalides: 1 }));
  it("HTML renvoyé", () => expect(run("robots-invalid", withRobots("<!doctype html><html>"))).toMatchObject({ htmlRenvoye: true }));
  it("valide : rien", () => expect(run("robots-invalid", withRobots("User-agent: *\nDisallow:\n"))).toBeNull());
  it("le détail ne contient jamais le fichier entier", () => {
    const d = run("robots-invalid", withRobots("User-agent: *\n" + "x".repeat(1000)));
    expect(JSON.stringify(d).length).toBeLessThan(600);
  });
});

describe("robots-blocks-all", () => {
  it("Disallow: / pour *", () => expect(run("robots-blocks-all", withRobots("User-agent: *\nDisallow: /\n"))).toMatchObject({ agents: ["*", "Googlebot"] }));
  it("Googlebot seul", () => expect(run("robots-blocks-all", withRobots("User-agent: *\nDisallow:\n\nUser-agent: Googlebot\nDisallow: /\n"))).toMatchObject({ agents: ["Googlebot"] }));
  it("dossier seulement : rien", () => expect(run("robots-blocks-all", withRobots("User-agent: *\nDisallow: /admin/\n"))).toBeNull());
  it("Allow: / : rien", () => expect(run("robots-blocks-all", withRobots("User-agent: *\nDisallow: /\nAllow: /\n"))).toBeNull());
});

describe("robots-sitemap-not-declared", () => {
  it("aucune ligne Sitemap", () => expect(run("robots-sitemap-not-declared", withRobots("User-agent: *\nDisallow:\n"))).not.toBeNull());
  it("déclaré : rien", () => expect(run("robots-sitemap-not-declared")).toBeNull());
});

describe("robots-sitemap-unreachable", () => {
  const robots = "User-agent: *\nDisallow:\nSitemap: https://exemple.com/sitemap.xml/\n";
  it("introuvable (comparaison sans / final)", () => {
    const f = makeFacts({ robotsTxt: { present: true, valid: true, text: robots }, sitemaps: [{ url: "https://exemple.com/sitemap.xml", found: false, urlCount: null }] });
    expect(run("robots-sitemap-unreachable", f)).toMatchObject({ total: 1 });
  });
  it("trouvé : rien", () => {
    const f = makeFacts({ robotsTxt: { present: true, valid: true, text: robots } });
    expect(run("robots-sitemap-unreachable", f)).toBeNull();
  });
  it("sans entrée = inconnu : rien", () => {
    const f = makeFacts({ robotsTxt: { present: true, valid: true, text: robots }, sitemaps: [] });
    expect(run("robots-sitemap-unreachable", f)).toBeNull();
  });
});

describe("robots-crawl-delay", () => {
  it("présent", () => expect(run("robots-crawl-delay", withRobots("User-agent: *\nCrawl-delay: 5\n"))).toMatchObject({ valeur: "5" }));
  it("absent", () => expect(run("robots-crawl-delay")).toBeNull());
});

describe("robots-too-large", () => {
  const big = (n: number) => withRobots("User-agent: *\n#" + "a".repeat(n - 15) + "\n");
  it("strictement supérieur au seuil", () => {
    const text = "a".repeat(101);
    const f = makeFacts({ robotsTxt: { present: true, valid: true, text } });
    expect(SITE_CHECKS["robots-too-large"](f, makeSiteEnv(), { maxBytes: 100 })).toMatchObject({ octets: 101 });
    expect(SITE_CHECKS["robots-too-large"](makeFacts({ robotsTxt: { present: true, valid: true, text: "a".repeat(100) } }), makeSiteEnv(), { maxBytes: 100 })).toBeNull();
  });
  it("compte les octets UTF-8", () => {
    const f = makeFacts({ robotsTxt: { present: true, valid: true, text: "é".repeat(60) } });
    expect(SITE_CHECKS["robots-too-large"](f, makeSiteEnv(), { maxBytes: 100 })).toMatchObject({ octets: 120 });
  });
  it("seuil du catalogue", () => {
    expect(run("robots-too-large", big(600_000))).not.toBeNull();
    expect(run("robots-too-large", big(1000))).toBeNull();
  });
});

describe("robots-ai-*", () => {
  it.each([
    ["robots-ai-gptbot-blocked", "GPTBot"],
    ["robots-ai-claudebot-blocked", "ClaudeBot"],
    ["robots-ai-perplexitybot-blocked", "PerplexityBot"],
    ["robots-ai-google-extended-blocked", "Google-Extended"],
    ["robots-ai-ccbot-blocked", "CCBot"],
  ])("%s", (id, agent) => {
    expect(run(id, withRobots(`User-agent: ${agent.toUpperCase()}\nDisallow: /\n`))).toEqual({ agent });
    expect(run(id, withRobots(`User-agent: ${agent}\nDisallow: /prive/\n`))).toBeNull();
    expect(run(id)).toBeNull();
  });
});

describe("certificat", () => {
  const now = new Date("2026-06-01T00:00:00Z");
  const env = makeSiteEnv({ now });
  const cert = (ms: number | null, extra: object = {}) => makeFacts({ certificate: { valid: true, validUntil: ms === null ? null : new Date(now.getTime() + ms), ...extra } as AuditSiteFacts["certificate"] });

  it("cert-expired", () => {
    expect(run("cert-expired", cert(-1), env)).not.toBeNull();
    expect(run("cert-expired", cert(0), env)).toBeNull();
    expect(run("cert-expired", cert(null), env)).toBeNull();
    expect(run("cert-expired", makeFacts({ certificate: null }), env)).toBeNull();
  });
  it("cert-expiring-soon : bornes (30 jours)", () => {
    expect(run("cert-expiring-soon", cert(29 * DAY), env)).toMatchObject({ joursRestants: 29 });
    expect(run("cert-expiring-soon", cert(0), env)).toMatchObject({ joursRestants: 0 });
    expect(run("cert-expiring-soon", cert(30 * DAY), env)).toBeNull();
    expect(run("cert-expiring-soon", cert(-DAY), env)).toBeNull();
    expect(run("cert-expiring-soon", makeFacts({ certificate: null }), env)).toBeNull();
  });
  it("cert-hostname-mismatch : hostnameMatches", () => {
    expect(run("cert-hostname-mismatch", cert(100 * DAY, { hostnameMatch: false }), env)).not.toBeNull();
    expect(run("cert-hostname-mismatch", cert(100 * DAY, { hostnameMatch: true }), env)).toBeNull();
  });
  it("cert-hostname-mismatch : names", () => {
    expect(run("cert-hostname-mismatch", cert(100 * DAY, { subjectNames: ["autre.com"] }), env)).not.toBeNull();
    expect(run("cert-hostname-mismatch", cert(100 * DAY, { subjectNames: ["exemple.com"] }), env)).toBeNull();
    expect(run("cert-hostname-mismatch", cert(100 * DAY, { subjectNames: ["www.exemple.com"] }), env)).toBeNull();
    expect(run("cert-hostname-mismatch", cert(100 * DAY, { subjectNames: ["*.exemple.com"] }), env)).toBeNull();
    expect(run("cert-hostname-mismatch", cert(100 * DAY, { subjectNames: ["*.autre.com"] }), env)).not.toBeNull();
  });
  it("cert-hostname-mismatch : aucune information ou non vérifié = rien", () => {
    expect(run("cert-hostname-mismatch", cert(100 * DAY), env)).toBeNull();
    expect(run("cert-hostname-mismatch", makeFacts({ certificate: null }), env)).toBeNull();
  });
});

describe("redirection HTTP vers HTTPS", () => {
  it("http-no-redirect-to-https", () => {
    expect(run("http-no-redirect-to-https", makeFacts({ httpRedirectsToHttps: false }))).not.toBeNull();
    expect(run("http-no-redirect-to-https", makeFacts({ httpRedirectsToHttps: null }))).toBeNull();
    expect(run("http-no-redirect-to-https", makeFacts({ httpRedirectsToHttps: true }))).toBeNull();
    expect(run("http-no-redirect-to-https", makeFacts({ httpRedirectsToHttps: false }), makeSiteEnv({ site: { isHttps: false } }))).toBeNull();
  });
  it.each([302, 303, 307])("http-redirect-temporary : %i", (code) => {
    expect(run("http-redirect-temporary", makeFacts({ http: { redirectStatus: code } }))).toEqual({ code });
  });
  it.each([301, 308])("http-redirect-temporary : %i permanent = rien", (code) => {
    expect(run("http-redirect-temporary", makeFacts({ http: { redirectStatus: code } }))).toBeNull();
  });
  it("http-redirect-temporary : code absent ou pas de redirection = rien", () => {
    expect(run("http-redirect-temporary")).toBeNull();
    expect(run("http-redirect-temporary", makeFacts({ httpRedirectsToHttps: false, http: { redirectStatus: 302 } }))).toBeNull();
  });
});

describe("site-not-https", () => {
  const http = makeSiteEnv({ site: { isHttps: false } });
  it("se déclenche : site exploré, accueil en http, aucune redirection vers https", () => {
    expect(run("site-not-https", makeFacts({ httpRedirectsToHttps: false }), http)).toEqual({ pagesExplorees: 10 });
    expect(run("site-not-https", makeFacts({ httpRedirectsToHttps: null }), http)).not.toBeNull();
  });
  it("ne se déclenche pas : site déjà en https", () => {
    expect(run("site-not-https", makeFacts({ httpRedirectsToHttps: false }), makeSiteEnv())).toBeNull();
  });
  it("ne se déclenche pas : http mais redirection vers https vraie (faits ou http.redirectsToHttps)", () => {
    expect(run("site-not-https", makeFacts({ httpRedirectsToHttps: true }), http)).toBeNull();
    expect(run("site-not-https", makeFacts({ httpRedirectsToHttps: null, http: { redirectsToHttps: true } }), http)).toBeNull();
  });
  it("ne se déclenche pas : aucune page explorée", () => {
    expect(run("site-not-https", makeFacts({ httpRedirectsToHttps: false }), makeSiteEnv({ site: { isHttps: false }, stats: { pagesCrawled: 0 } }))).toBeNull();
  });
});

describe("sitemap-missing", () => {
  it("aucun sitemap trouvé", () => {
    expect(run("sitemap-missing", makeFacts({ sitemaps: [{ url: "https://exemple.com/s.xml", found: false, urlCount: null }] }))).not.toBeNull();
    expect(run("sitemap-missing", makeFacts({ sitemaps: [] }))).not.toBeNull();
  });
  it("au moins un trouvé", () => expect(run("sitemap-missing")).toBeNull());
});

describe("hreflang-missing-multilingual", () => {
  it("2 langues sans hreflang", () => {
    expect(run("hreflang-missing-multilingual", makeFacts(), makeSiteEnv({ stats: { distinctLangs: ["fr", "en"], pagesWithHreflang: 0 } }))).not.toBeNull();
  });
  it("x-default exclu", () => {
    expect(run("hreflang-missing-multilingual", makeFacts(), makeSiteEnv({ stats: { distinctLangs: ["fr", "x-default"], pagesWithHreflang: 0 } }))).toBeNull();
  });
  it("hreflang présent ou une seule langue", () => {
    expect(run("hreflang-missing-multilingual", makeFacts(), makeSiteEnv({ stats: { distinctLangs: ["fr", "en"], pagesWithHreflang: 3 } }))).toBeNull();
    expect(run("hreflang-missing-multilingual", makeFacts(), makeSiteEnv({ stats: { distinctLangs: ["fr"], pagesWithHreflang: 0 } }))).toBeNull();
  });
});

describe("site-no-organization-schema", () => {
  it("pages explorées sans balisage", () => {
    expect(run("site-no-organization-schema", makeFacts(), makeSiteEnv({ stats: { pagesCrawled: 5, pagesWithOrganizationSchema: 0 } }))).not.toBeNull();
  });
  it("balisage présent ou aucune page", () => {
    expect(run("site-no-organization-schema", makeFacts(), makeSiteEnv({ stats: { pagesCrawled: 5, pagesWithOrganizationSchema: 1 } }))).toBeNull();
    expect(run("site-no-organization-schema", makeFacts(), makeSiteEnv({ stats: { pagesCrawled: 0, pagesWithOrganizationSchema: 0 } }))).toBeNull();
  });
});

describe("champs étendus des faits (lus en priorité) et repli sur le texte", () => {
  const robots = (extra: object, text: string | null = "User-agent: *\nDisallow: /admin/\nSitemap: https://exemple.com/sitemap.xml\n") =>
    makeFacts({ robotsTxt: { present: true, valid: true, text, ...extra } });

  it("robots-missing : 404 = absent ; 5xx, erreur réseau ou HTML = illisible, pas absent", () => {
    const absent = (extra: object) => makeFacts({ robotsTxt: { present: false, valid: false, text: null, ...extra } });
    expect(run("robots-missing", absent({ status: 404 }))).not.toBeNull();
    expect(run("robots-missing", absent({ status: null }))).not.toBeNull();
    expect(run("robots-missing", absent({ status: 503 }))).toBeNull();
    expect(run("robots-missing", absent({ fetchError: "ETIMEDOUT" }))).toBeNull();
    expect(run("robots-missing", absent({ isHtml: true }))).toBeNull();
  });
  it("robots-invalid : isHtml, 5xx, erreur réseau (même absent), syntaxErrors", () => {
    const absent = (extra: object) => makeFacts({ robotsTxt: { present: false, valid: false, text: null, ...extra } });
    expect(run("robots-invalid", absent({ isHtml: true }))).toMatchObject({ htmlRenvoye: true });
    expect(run("robots-invalid", absent({ status: 500 }))).toMatchObject({ codeHttp: 500 });
    expect(run("robots-invalid", absent({ fetchError: "ECONNRESET" }))).toMatchObject({ erreurReseau: "ECONNRESET" });
    expect(run("robots-invalid", absent({ status: 404 }))).toBeNull();
    expect(run("robots-invalid", robots({ syntaxErrors: [{ line: 3, text: "Foo: bar" }] }))).toMatchObject({ lignesInvalides: 1 });
    expect(run("robots-invalid", robots({ syntaxErrors: [] }))).toBeNull();
  });
  it("robots-blocks-all : blocksAll prime, repli sur le texte", () => {
    expect(run("robots-blocks-all", robots({ blocksAll: true }))).not.toBeNull();
    expect(run("robots-blocks-all", robots({ blocksAll: false }, "User-agent: *\nDisallow: /\n"))).toBeNull();
    expect(run("robots-blocks-all", robots({}, "User-agent: *\nDisallow: /\n"))).not.toBeNull();
    expect(run("robots-blocks-all", robots({}))).toBeNull();
  });
  it("robots-sitemap-not-declared : sitemapsDeclared prime, repli sur le texte", () => {
    expect(run("robots-sitemap-not-declared", robots({ sitemapsDeclared: [] }))).not.toBeNull();
    expect(run("robots-sitemap-not-declared", robots({ sitemapsDeclared: ["https://exemple.com/s.xml"] }, "User-agent: *\n"))).toBeNull();
    expect(run("robots-sitemap-not-declared", robots({}, "User-agent: *\n"))).not.toBeNull();
  });
  it("robots-sitemap-unreachable : declaredInRobots, sitemapsDeclared ou texte ; détail status / erreur", () => {
    const sm = (over: object) => [{ url: "https://exemple.com/sitemap.xml", found: false, urlCount: null, ...over }];
    expect(run("robots-sitemap-unreachable", { ...robots({}, "User-agent: *\n"), sitemaps: sm({ declaredInRobots: true, status: 404 }) })).toMatchObject({ sitemaps: [{ status: 404 }] });
    expect(run("robots-sitemap-unreachable", { ...robots({ sitemapsDeclared: ["https://exemple.com/sitemap.xml"] }, "User-agent: *\n"), sitemaps: sm({ error: "timeout" }) })).toMatchObject({ sitemaps: [{ erreur: "timeout" }] });
    expect(run("robots-sitemap-unreachable", { ...robots({}, "User-agent: *\n"), sitemaps: sm({}) })).toBeNull();
    expect(run("robots-sitemap-unreachable", { ...robots({}, "User-agent: *\n"), sitemaps: sm({ declaredInRobots: false }) })).toBeNull();
  });
  it("robots-crawl-delay : crawlDelay positif prime, repli sur le texte", () => {
    expect(run("robots-crawl-delay", robots({ crawlDelay: 10 }))).toMatchObject({ secondes: 10 });
    expect(run("robots-crawl-delay", robots({ crawlDelay: 0 }, "User-agent: *\nCrawl-delay: 5\n"))).toBeNull();
    // null = le robot a lu le fichier et n'a trouvé aucun délai pour lui : le fait fait foi, pas le texte
    expect(run("robots-crawl-delay", robots({ crawlDelay: null }, "User-agent: *\nCrawl-delay: 5\n"))).toBeNull();
    // champ absent (undefined) : repli sur l'analyse du texte
    expect(run("robots-crawl-delay", robots({}, "User-agent: *\nCrawl-delay: 5\n"))).not.toBeNull();
    expect(run("robots-crawl-delay", robots({}, "User-agent: *\nDisallow:\n"))).toBeNull();
  });
  it("robots-invalid : un tableau syntaxErrors (même vide) fait foi, l'analyseur de texte sert seulement si le champ est absent", () => {
    const badText = "User-agent: *\nFoo: bar\n";
    expect(run("robots-invalid", robots({ syntaxErrors: [] }, badText))).toBeNull();
    expect(run("robots-invalid", robots({ syntaxErrors: [{ line: 2, text: "Foo: bar" }] }, "User-agent: *\n"))).toMatchObject({ lignesInvalides: 1, exemples: [{ ligne: 2 }] });
    expect(run("robots-invalid", robots({}, badText))).toMatchObject({ lignesInvalides: 1 });
    expect(run("robots-invalid", robots({}, "User-agent: *\nDisallow:\n"))).toBeNull();
    // valid === false reste un motif, même avec un tableau vide
    expect(run("robots-invalid", makeFacts({ robotsTxt: { present: true, valid: false, text: "User-agent: *\n", syntaxErrors: [] } }))).toMatchObject({ rejeteParLeVerificateur: true });
  });
  it("robots-too-large : bytes prime sur le texte", () => {
    expect(run("robots-too-large", robots({ bytes: 512_001 }))).toMatchObject({ octets: 512_001 });
    expect(run("robots-too-large", robots({ bytes: 512_000 }))).toBeNull();
    expect(run("robots-too-large", robots({ bytes: 10 }, "a".repeat(600_000)))).toBeNull();
  });
  it("robots-ai-* : aiBots prime, repli sur le texte", () => {
    expect(run("robots-ai-gptbot-blocked", robots({ aiBots: { gptbot: true } }))).toEqual({ agent: "GPTBot" });
    expect(run("robots-ai-gptbot-blocked", robots({ aiBots: { gptbot: false } }, "User-agent: GPTBot\nDisallow: /\n"))).toBeNull();
    expect(run("robots-ai-ccbot-blocked", robots({ aiBots: { gptbot: true } }, "User-agent: CCBot\nDisallow: /\n"))).toEqual({ agent: "CCBot" });
  });
  it("cert-hostname-mismatch : hostnameMatch null ou noms vides = rien", () => {
    const c = (extra: object) => makeFacts({ certificate: { valid: true, validUntil: new Date(Date.now() + 100 * DAY), ...extra } });
    expect(run("cert-hostname-mismatch", c({ hostnameMatch: null }))).toBeNull();
    expect(run("cert-hostname-mismatch", c({ subjectNames: [] }))).toBeNull();
    expect(run("cert-hostname-mismatch", c({ hostnameMatch: false, subjectNames: ["exemple.com"] }))).not.toBeNull();
  });
  it("http : http.redirectsToHttps et redirectStatus", () => {
    expect(run("http-no-redirect-to-https", makeFacts({ httpRedirectsToHttps: null, http: { redirectsToHttps: false } }))).not.toBeNull();
    expect(run("http-redirect-temporary", makeFacts({ httpRedirectsToHttps: null, http: { redirectsToHttps: true, redirectStatus: 307 } }))).toEqual({ code: 307 });
    expect(run("http-redirect-temporary", makeFacts({ http: { redirectsToHttps: true, redirectStatus: 301 } }))).toBeNull();
  });
});

describe.each([
  ["security-hsts-missing", "hsts"],
  ["security-csp-missing", "csp"],
  ["security-x-content-type-options-missing", "xContentTypeOptions"],
  ["security-frame-protection-missing", "xFrameOptions"],
  ["security-referrer-policy-missing", "referrerPolicy"],
] as const)("%s (contrôle de site)", (id, key) => {
  const stat = { pages: 3, measuredPages: 40, sampleUrls: ["https://exemple.com/a", "https://exemple.com/b", "https://exemple.com/c"] };
  const none = { pages: 0, measuredPages: 40, sampleUrls: [] };
  const agg = (s: typeof stat) => ({ hsts: none, csp: none, xContentTypeOptions: none, xFrameOptions: none, referrerPolicy: none, [key]: s });
  it("positif : au moins une page sans l'en-tête, détail { pages, measuredPages, sampleUrls }", () => {
    expect(run(id, makeFacts(), makeSiteEnv({ security: agg(stat) }))).toEqual({ pages: 3, measuredPages: 40, sampleUrls: stat.sampleUrls });
  });
  it("négatif : l'en-tête est présent partout (les autres absents ne comptent pas)", () => {
    const others = Object.fromEntries(["hsts", "csp", "xContentTypeOptions", "xFrameOptions", "referrerPolicy"].map((k) => [k, { pages: 40, measuredPages: 40, sampleUrls: ["https://exemple.com/x"] }]));
    expect(run(id, makeFacts(), makeSiteEnv({ security: { ...others, [key]: none } as never }))).toBeNull();
  });
  it("limite : aucune donnée agrégée (audit antérieur, colonnes nulles) ou aucune page mesurée = silence", () => {
    expect(run(id, makeFacts(), makeSiteEnv())).toBeNull();
    expect(run(id, makeFacts(), makeSiteEnv({ security: null }))).toBeNull();
    expect(run(id, makeFacts(), makeSiteEnv({ security: agg({ pages: 0, measuredPages: 0, sampleUrls: [] }) }))).toBeNull();
  });
  it("limite : une seule page sans l'en-tête suffit ; le détail est plafonné à 10 adresses", () => {
    expect(run(id, makeFacts(), makeSiteEnv({ security: agg({ pages: 1, measuredPages: 1, sampleUrls: ["https://exemple.com/"] }) }))).toEqual({ pages: 1, measuredPages: 1, sampleUrls: ["https://exemple.com/"] });
    const many = Array.from({ length: 15 }, (_, i) => `https://exemple.com/u${i}`);
    const d = run(id, makeFacts(), makeSiteEnv({ security: agg({ pages: 15, measuredPages: 15, sampleUrls: many }) })) as { sampleUrls: string[] };
    expect(d.sampleUrls).toEqual(many.slice(0, 10));
  });
});

describe("gsc-known-not-crawled", () => {
  const unseen = { count: 2, windowStart: "2026-01-01", windowEnd: "2026-01-28", urls: [{ url: "https://exemple.com/vieille", impressions: 90, clicks: 4 }, { url: "https://exemple.com/autre", impressions: 10, clicks: 0 }] };
  const withGsc = (g: typeof unseen | null | undefined) => makeSiteEnv({ gscUnseen: g });

  it("positif : détail avec le nombre, la fenêtre et les adresses", () => {
    expect(run("gsc-known-not-crawled", makeFacts(), withGsc(unseen))).toEqual(unseen);
  });
  it("négatif : aucune donnée Search Console ou rien de manquant", () => {
    expect(run("gsc-known-not-crawled", makeFacts(), withGsc(null))).toBeNull();
    expect(run("gsc-known-not-crawled", makeFacts(), makeSiteEnv())).toBeNull();
    expect(run("gsc-known-not-crawled", makeFacts(), withGsc({ ...unseen, count: 0, urls: [] }))).toBeNull();
  });
  it.each([["limitReached"], ["stoppedByTimeBudget"], ["sitemapTruncated"]])("limite : exploration partielle (%s) = silence", (flag) => {
    expect(run("gsc-known-not-crawled", makeFacts({ crawl: { [flag]: true } }), withGsc(unseen))).toBeNull();
  });
  it("limite : exploration complète (drapeaux faux) = problème", () => {
    expect(run("gsc-known-not-crawled", makeFacts({ crawl: { limitReached: false, stoppedByTimeBudget: false, sitemapTruncated: false } }), withGsc(unseen))).not.toBeNull();
  });
  it("limite : le détail est plafonné à 50 adresses", () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ url: `https://exemple.com/u${i}`, impressions: 100 - i, clicks: 0 }));
    const d = run("gsc-known-not-crawled", makeFacts(), withGsc({ ...unseen, count: 80, urls: many })) as { count: number; urls: unknown[] };
    expect(d.count).toBe(80);
    expect(d.urls).toHaveLength(50);
  });
});
