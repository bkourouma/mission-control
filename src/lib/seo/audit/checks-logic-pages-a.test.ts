import { describe, expect, it } from "vitest";
import { AUDIT_CHECKS } from "./checks-catalog";
import { isTimedHtmlPage, PAGE_CHECKS_A, RESPONSE_TIME_BANDS } from "./checks-logic-pages-a";
import { defaultParams, makeEnv, makePage, makeTarget } from "./checks-logic-testkit";
import type { PageCheckEnv, PageRow } from "./checks-logic-types";

const IDS = [
  "page-http-4xx", "page-http-5xx", "page-no-response", "page-redirect-permanent", "page-redirect-temporary", "redirect-chain",
  "redirect-loop", "redirect-to-error", "page-too-deep", "sitemap-url-error", "sitemap-url-redirected", "sitemap-url-noindex",
  "sitemap-url-blocked", "page-not-in-sitemap", "url-too-many-params", "url-too-long", "url-uppercase", "url-underscore",
  "robots-blocks-important-page", "page-blocked-by-robots",
  "page-served-over-http", "mixed-content", "internal-link-http", "canonical-http", "hreflang-http", "sitemap-url-http",
  "response-fast", "response-correct", "response-slow", "response-very-slow", "html-too-heavy", "css-too-heavy", "js-too-heavy",
  "images-too-heavy", "page-total-too-heavy", "page-too-many-images",
];

const run = (id: string, page: PageRow, env: PageCheckEnv = makeEnv()) => PAGE_CHECKS_A[id](page, env, defaultParams(id));
const fires = (id: string, page: PageRow, env?: PageCheckEnv) => run(id, page, env) !== null;

describe("registre PAGE_CHECKS_A", () => {
  it("couvre exactement les 36 identifiants attendus", () => {
    expect(Object.keys(PAGE_CHECKS_A).sort()).toEqual([...IDS].sort());
    expect(IDS).toHaveLength(36);
  });
  it.each(IDS)("%s existe au catalogue avec la portée page", (id) => {
    expect(AUDIT_CHECKS.find((c) => c.id === id)?.scope).toBe("page");
  });
  it("la page saine ne déclenche aucun contrôle sauf les tranches d'information « rapide »", () => {
    const page = makePage();
    const hit = IDS.filter((id) => fires(id, page));
    expect(hit).toEqual(["response-fast"]);
  });
});

describe("codes HTTP", () => {
  it.each([[399, false], [400, true], [499, true], [500, false]])("page-http-4xx statut %i -> %s", (code, expected) => {
    expect(fires("page-http-4xx", makePage({ statusCode: code }))).toBe(expected);
  });
  it.each([[499, false], [500, true], [599, true], [600, false]])("page-http-5xx statut %i -> %s", (code, expected) => {
    expect(fires("page-http-5xx", makePage({ statusCode: code }))).toBe(expected);
  });
  it("statut nul : ni 4xx ni 5xx", () => {
    expect(fires("page-http-4xx", makePage({ statusCode: null }))).toBe(false);
    expect(fires("page-http-5xx", makePage({ statusCode: null }))).toBe(false);
  });
});

describe("page-no-response", () => {
  const base = { statusCode: null, fetchError: "timeout" };
  it("déclenche si liée", () => expect(fires("page-no-response", makePage({ ...base, inlinks: 2, inSitemap: false }))).toBe(true));
  it("déclenche si dans le sitemap", () => expect(fires("page-no-response", makePage({ ...base, inlinks: 0, inSitemap: true }))).toBe(true));
  it("ne déclenche pas si bloquée par robots.txt (statusCode et fetchError nuls)", () => {
    expect(fires("page-no-response", makePage({ statusCode: null, fetchError: null, blockedByRobots: true }))).toBe(false);
    expect(fires("page-no-response", makePage({ ...base, blockedByRobots: true }))).toBe(false);
  });
  it("ne déclenche pas sans erreur de récupération", () => expect(fires("page-no-response", makePage({ statusCode: null, fetchError: null }))).toBe(false));
  it("ne déclenche pas si orpheline hors sitemap", () => expect(fires("page-no-response", makePage({ ...base, inlinks: 0, inSitemap: false }))).toBe(false));
  it("ne déclenche pas si une réponse existe", () => expect(fires("page-no-response", makePage({ statusCode: 200 }))).toBe(false));
});

describe("redirections", () => {
  const chain = (...steps: [string, number][]) => steps.map(([url, status]) => ({ url, status }));
  const A = "https://exemple.com/a";
  const B = "https://exemple.com/b";
  const C = "https://exemple.com/c";
  // Une URL redirigée a sa propre ligne : statusCode = première réponse, chaîne = les sauts, finalUrl = destination.
  const redirected = (code: number) => makePage({ url: A, statusCode: code, redirectChain: chain([A, code]), finalUrl: B });
  it.each([[301, true], [308, true], [302, false], [307, false], [200, false]])("permanente : statusCode %i -> %s", (code, expected) => {
    expect(fires("page-redirect-permanent", code === 200 ? makePage() : redirected(code))).toBe(expected);
  });
  it.each([[302, true], [303, true], [307, true], [301, false], [308, false]])("temporaire : statusCode %i -> %s", (code, expected) => {
    expect(fires("page-redirect-temporary", redirected(code))).toBe(expected);
  });
  it("ne se déclenchent pas sur la page de destination (200, sans chaîne)", () => {
    expect(fires("page-redirect-permanent", makePage({ url: B }))).toBe(false);
    expect(fires("page-redirect-temporary", makePage({ url: B }))).toBe(false);
  });
  it("redirect-chain : strictement plus que maxHops", () => {
    expect(fires("redirect-chain", makePage({ url: A, statusCode: 301, redirectChain: chain([A, 301]), finalUrl: B }))).toBe(false);
    expect(fires("redirect-chain", makePage({ url: A, statusCode: 301, redirectChain: chain([A, 301], [B, 301]), finalUrl: C }))).toBe(true);
  });
  it("redirect-loop : une adresse revient", () => {
    expect(fires("redirect-loop", makePage({ url: A, statusCode: 301, redirectChain: chain([A, 301], [B, 301]), finalUrl: A }))).toBe(true);
    expect(fires("redirect-loop", makePage({ url: A, statusCode: null, fetchError: "boucle", redirectChain: chain([A, 301], [B, 301], [A, 301]), finalUrl: null }))).toBe(true);
  });
  it("redirect-loop : chaîne normale sans boucle", () => {
    expect(fires("redirect-loop", makePage({ url: A, statusCode: 301, redirectChain: chain([A, 301], [B, 301]), finalUrl: C }))).toBe(false);
    expect(fires("redirect-loop", makePage())).toBe(false);
  });
  describe("redirect-to-error : le statut final se lit sur la cible (env.targets)", () => {
    const page = redirected(301);
    const env = (t: Parameters<typeof makeTarget>[1]) => makeEnv({ targets: [makeTarget(B, t)] });
    it("cible en 404 ou 500 : problème", () => {
      expect(fires("redirect-to-error", page, env({ statusCode: 404 }))).toBe(true);
      expect(fires("redirect-to-error", page, env({ statusCode: 500 }))).toBe(true);
    });
    it("cible en échec de récupération : problème", () => {
      expect(fires("redirect-to-error", page, env({ statusCode: null, fetchError: "dns" }))).toBe(true);
    });
    it("cible saine : pas de problème", () => expect(fires("redirect-to-error", page, env({ statusCode: 200 }))).toBe(false));
    it("cible bloquée par robots.txt (statusCode et fetchError nuls) : pas une erreur", () => {
      expect(fires("redirect-to-error", page, env({ statusCode: null, blockedByRobots: true }))).toBe(false);
    });
    it("cible inconnue : pas de problème", () => expect(fires("redirect-to-error", page, makeEnv())).toBe(false));
    it("sans chaîne : pas de problème", () => expect(fires("redirect-to-error", makePage({ url: B, statusCode: 404 }), env({ statusCode: 404 }))).toBe(false));
    it("page en échec avec chaîne (boucle) : non signalée ici", () => {
      const loop = makePage({ url: A, statusCode: null, fetchError: "boucle", redirectChain: chain([A, 301], [B, 301]), finalUrl: null });
      expect(fires("redirect-to-error", loop, env({ statusCode: 404 }))).toBe(false);
    });
  });
});

describe("profondeur", () => {
  it.each([[3, false], [4, true]])("profondeur %i -> %s", (depth, expected) => expect(fires("page-too-deep", makePage({ depth }))).toBe(expected));
  it("profondeur nulle : pas de problème", () => expect(fires("page-too-deep", makePage({ depth: null }))).toBe(false));
});

describe("pages du sitemap", () => {
  it("sitemap-url-error", () => {
    expect(fires("sitemap-url-error", makePage({ statusCode: 404 }))).toBe(true);
    expect(fires("sitemap-url-error", makePage({ statusCode: null, fetchError: "timeout" }))).toBe(true);
    expect(fires("sitemap-url-error", makePage({ statusCode: 404, inSitemap: false }))).toBe(false);
    expect(fires("sitemap-url-error", makePage({ statusCode: null, fetchError: null, blockedByRobots: true }))).toBe(false);
    expect(fires("sitemap-url-error", makePage())).toBe(false);
  });
  it("sitemap-url-redirected : statusCode 3xx ou chaîne non vide", () => {
    const redirected = { statusCode: 301, redirectChain: [{ url: "https://exemple.com/page", status: 301 }], finalUrl: "https://exemple.com/x" };
    expect(fires("sitemap-url-redirected", makePage(redirected))).toBe(true);
    expect(fires("sitemap-url-redirected", makePage({ statusCode: 302 }))).toBe(true);
    expect(fires("sitemap-url-redirected", makePage({ ...redirected, inSitemap: false }))).toBe(false);
    expect(fires("sitemap-url-redirected", makePage())).toBe(false);
  });
  it("sitemap-url-noindex", () => {
    expect(fires("sitemap-url-noindex", makePage({ robotsMeta: "noindex, follow", indexable: false }))).toBe(true);
    expect(fires("sitemap-url-noindex", makePage({ xRobotsTag: "noindex" }))).toBe(true);
    expect(fires("sitemap-url-noindex", makePage({ robotsMeta: "noindex", inSitemap: false }))).toBe(false);
    expect(fires("sitemap-url-noindex", makePage())).toBe(false);
  });
  it("sitemap-url-blocked", () => {
    expect(fires("sitemap-url-blocked", makePage({ blockedByRobots: true }))).toBe(true);
    expect(fires("sitemap-url-blocked", makePage({ blockedByRobots: true, inSitemap: false }))).toBe(false);
    expect(fires("sitemap-url-blocked", makePage())).toBe(false);
  });
  it("page-not-in-sitemap : page indexable hors sitemap, sitemap présent", () => {
    expect(fires("page-not-in-sitemap", makePage({ inSitemap: false }))).toBe(true);
    expect(fires("page-not-in-sitemap", makePage({ inSitemap: false }), makeEnv({ site: { hasSitemap: false } }))).toBe(false);
    expect(fires("page-not-in-sitemap", makePage({ inSitemap: false, robotsMeta: "noindex", indexable: false }))).toBe(false);
    expect(fires("page-not-in-sitemap", makePage({ inSitemap: false, statusCode: 404 }))).toBe(false);
    expect(fires("page-not-in-sitemap", makePage({ inSitemap: false, blockedByRobots: true }))).toBe(false);
    expect(fires("page-not-in-sitemap", makePage())).toBe(false);
  });
});

describe("forme de l'URL", () => {
  it("url-too-many-params : strictement plus de 2", () => {
    expect(fires("url-too-many-params", makePage({ url: "https://exemple.com/p?a=1&b=2" }))).toBe(false);
    expect(fires("url-too-many-params", makePage({ url: "https://exemple.com/p?a=1&b=2&c=3" }))).toBe(true);
  });
  it("url-too-long : longueur de l'URL entière, strictement plus de 115", () => {
    const base = "https://exemple.com/";
    expect(fires("url-too-long", makePage({ url: base + "a".repeat(115 - base.length) }))).toBe(false);
    expect(fires("url-too-long", makePage({ url: base + "a".repeat(116 - base.length) }))).toBe(true);
  });
  it("url-uppercase : chemin seulement", () => {
    expect(fires("url-uppercase", makePage({ url: "https://exemple.com/Page" }))).toBe(true);
    expect(fires("url-uppercase", makePage({ url: "https://exemple.com/page?Q=A" }))).toBe(false);
    expect(fires("url-uppercase", makePage({ url: "https://Exemple.com/page" }))).toBe(false);
  });
  it("url-underscore : chemin seulement", () => {
    expect(fires("url-underscore", makePage({ url: "https://exemple.com/ma_page" }))).toBe(true);
    expect(fires("url-underscore", makePage({ url: "https://exemple.com/page?a_b=1" }))).toBe(false);
    expect(fires("url-underscore", makePage({ url: "https://exemple.com/ma-page" }))).toBe(false);
  });
  it("ne jugent que les pages HTML lues sans redirection (isTimedHtmlPage)", () => {
    const cases: Array<[string, string]> = [
      ["url-too-many-params", "https://exemple.com/p?a=1&b=2&c=3"],
      ["url-too-long", "https://exemple.com/" + "a".repeat(120)],
      ["url-uppercase", "https://exemple.com/Page"],
      ["url-underscore", "https://exemple.com/a_b"],
    ];
    for (const [id, url] of cases) {
      expect(fires(id, makePage({ url })), `${id} page saine`).toBe(true);
      expect(fires(id, makePage({ url, statusCode: 404 })), `${id} 404`).toBe(false);
      expect(fires(id, makePage({ url, statusCode: 301, redirectChain: [{ url, status: 301 }], finalUrl: "https://exemple.com/z" })), `${id} redirigée`).toBe(false);
      expect(fires(id, makePage({ url, statusCode: null, fetchError: "timeout" })), `${id} échec`).toBe(false);
      expect(fires(id, makePage({ url, statusCode: null, blockedByRobots: true })), `${id} bloquée`).toBe(false);
      expect(fires(id, makePage({ url, contentType: "application/pdf" })), `${id} non HTML`).toBe(false);
    }
  });
});

describe("robots (page)", () => {
  it("robots-blocks-important-page", () => {
    expect(fires("robots-blocks-important-page", makePage({ blockedByRobots: true, inSitemap: true, inlinks: 0, indexable: false }))).toBe(true);
    expect(fires("robots-blocks-important-page", makePage({ blockedByRobots: true, inSitemap: false, inlinks: 3 }))).toBe(true);
    expect(fires("robots-blocks-important-page", makePage({ blockedByRobots: true, inSitemap: false, inlinks: 2 }))).toBe(false);
    expect(fires("robots-blocks-important-page", makePage({ blockedByRobots: false, inSitemap: true, inlinks: 9 }))).toBe(false);
  });
  it("page-blocked-by-robots", () => {
    expect(fires("page-blocked-by-robots", makePage({ blockedByRobots: true }))).toBe(true);
    expect(fires("page-blocked-by-robots", makePage())).toBe(false);
  });
});

describe("HTTPS (page)", () => {
  const httpEnv = makeEnv({ site: { isHttps: false } });
  it("page-served-over-http : url en http, ou retour en http dans la chaîne", () => {
    expect(fires("page-served-over-http", makePage({ url: "http://exemple.com/p", canonical: null }))).toBe(true);
    const back = makePage({
      url: "https://exemple.com/p",
      redirectChain: [{ url: "https://exemple.com/p", status: 302 }],
      finalUrl: "http://exemple.com/q",
    });
    expect(fires("page-served-over-http", back)).toBe(true);
    expect(fires("page-served-over-http", makePage())).toBe(false);
  });
  it("page-served-over-http : http -> https n'est pas un problème de page finale ... mais l'url de départ en http est signalée", () => {
    const up = makePage({ url: "http://exemple.com/p", statusCode: 301, redirectChain: [{ url: "http://exemple.com/p", status: 301 }], finalUrl: "https://exemple.com/p" });
    expect(fires("page-served-over-http", up)).toBe(false); // redirigée : non jugée ici
  });
  it("page-served-over-http : seulement les pages en 2xx", () => {
    const url = "http://exemple.com/p";
    expect(fires("page-served-over-http", makePage({ url, statusCode: 200 }))).toBe(true);
    expect(fires("page-served-over-http", makePage({ url, statusCode: 404 }))).toBe(false);
    expect(fires("page-served-over-http", makePage({ url, statusCode: 500 }))).toBe(false);
    expect(fires("page-served-over-http", makePage({ url, statusCode: 302 }))).toBe(false);
    expect(fires("page-served-over-http", makePage({ url, statusCode: null, blockedByRobots: true }))).toBe(false);
    expect(fires("page-served-over-http", makePage({ url, statusCode: null, fetchError: "timeout" }))).toBe(false);
  });
  it("tous exigent un site en https", () => {
    expect(fires("page-served-over-http", makePage({ url: "http://exemple.com/p" }), httpEnv)).toBe(false);
    expect(fires("internal-link-http", makePage(), makeEnv({ site: { isHttps: false }, links: { internalToHttp: 2 } }))).toBe(false);
    expect(fires("canonical-http", makePage({ canonical: "http://exemple.com/p" }), httpEnv)).toBe(false);
    expect(fires("hreflang-http", makePage({ hreflang: [{ lang: "en", url: "http://exemple.com/en" }] }), httpEnv)).toBe(false);
    expect(fires("sitemap-url-http", makePage({ url: "http://exemple.com/p" }), httpEnv)).toBe(false);
  });
  it("mixed-content : exige une page en https, pas un site en https", () => {
    expect(fires("mixed-content", makePage({ mixedContentCount: 2 }))).toBe(true);
    expect(fires("mixed-content", makePage({ mixedContentCount: 2 }), httpEnv)).toBe(true);
    expect(fires("mixed-content", makePage({ mixedContentCount: 0 }))).toBe(false);
    expect(fires("mixed-content", makePage({ url: "http://exemple.com/p", mixedContentCount: 2 }))).toBe(false);
  });
  it("internal-link-http", () => {
    expect(fires("internal-link-http", makePage(), makeEnv({ links: { internalToHttp: 1 } }))).toBe(true);
    expect(fires("internal-link-http", makePage())).toBe(false);
  });
  it("canonical-http", () => {
    expect(fires("canonical-http", makePage({ canonical: "http://exemple.com/p" }))).toBe(true);
    expect(fires("canonical-http", makePage({ canonical: "https://exemple.com/p" }))).toBe(false);
    expect(fires("canonical-http", makePage({ canonical: null }))).toBe(false);
  });
  it("hreflang-http", () => {
    expect(fires("hreflang-http", makePage({ hreflang: [{ lang: "fr", url: "https://exemple.com/" }, { lang: "en", url: "http://exemple.com/en" }] }))).toBe(true);
    expect(fires("hreflang-http", makePage({ hreflang: [{ lang: "fr", url: "https://exemple.com/" }] }))).toBe(false);
  });
  it("sitemap-url-http", () => {
    expect(fires("sitemap-url-http", makePage({ url: "http://exemple.com/p", inSitemap: true }))).toBe(true);
    expect(fires("sitemap-url-http", makePage({ url: "http://exemple.com/p", inSitemap: false }))).toBe(false);
    expect(fires("sitemap-url-http", makePage())).toBe(false);
  });
});

describe("temps de réponse", () => {
  const BANDS = ["response-fast", "response-correct", "response-slow", "response-very-slow"];
  it.each([
    [0, "response-fast"], [499, "response-fast"], [500, "response-correct"], [999, "response-correct"],
    [1000, "response-slow"], [3000, "response-slow"], [3001, "response-very-slow"],
  ])("%i ms -> %s uniquement", (ms, expected) => {
    const page = makePage({ responseMs: ms });
    expect(BANDS.filter((id) => fires(id, page))).toEqual([expected]);
  });
  it("aucune mesure ou aucune réponse : aucune tranche", () => {
    expect(BANDS.filter((id) => fires(id, makePage({ responseMs: null })))).toEqual([]);
    expect(BANDS.filter((id) => fires(id, makePage({ responseMs: 5000, statusCode: null })))).toEqual([]);
  });
  it("isTimedHtmlPage : HTML lu en 2xx, sans redirection", () => {
    expect(isTimedHtmlPage(makePage())).toBe(true);
    expect(isTimedHtmlPage(makePage({ statusCode: 404 }))).toBe(false);
    expect(isTimedHtmlPage(makePage({ statusCode: 301, redirectChain: [{ url: "https://exemple.com/", status: 301 }] }))).toBe(false);
    expect(isTimedHtmlPage(makePage({ redirectChain: [{ url: "https://exemple.com/", status: 301 }] }))).toBe(false);
    expect(isTimedHtmlPage(makePage({ contentType: "image/png" }))).toBe(false);
    expect(isTimedHtmlPage(makePage({ statusCode: null, fetchError: "boom" }))).toBe(false);
  });
  it("aucune tranche (rapide, correcte, lente, très lente) pour une page redirigée, en erreur ou non HTML", () => {
    for (const ms of [100, 700, 2000, 5000]) {
      for (const over of [
        { statusCode: 301, redirectChain: [{ url: "https://exemple.com/", status: 301 }] },
        { statusCode: 404 },
        { statusCode: 500 },
        { contentType: "application/pdf" },
      ] as Array<Partial<PageRow>>) {
        expect(BANDS.filter((id) => fires(id, makePage({ responseMs: ms, ...over }))), `${ms} ${JSON.stringify(over)}`).toEqual([]);
      }
    }
  });
  it("RESPONSE_TIME_BANDS est cohérent avec les 4 fonctions aux bornes", () => {
    expect(RESPONSE_TIME_BANDS.map((b) => b.id)).toEqual(BANDS);
    for (const ms of [0, 1, 499, 500, 501, 999, 1000, 1001, 2999, 3000, 3001, 10_000]) {
      const page = makePage({ responseMs: ms });
      const byFns = BANDS.filter((id) => fires(id, page));
      const byBands = RESPONSE_TIME_BANDS.filter((b) => ms >= b.min && (b.max === null || ms < b.max)).map((b) => b.id);
      expect(byBands, `${ms} ms`).toEqual(byFns);
    }
  });
});

describe("poids", () => {
  const cases: [string, "htmlBytes" | "cssBytes" | "jsBytes" | "imageBytes"][] = [
    ["html-too-heavy", "htmlBytes"], ["css-too-heavy", "cssBytes"], ["js-too-heavy", "jsBytes"], ["images-too-heavy", "imageBytes"],
  ];
  it.each(cases)("%s : strictement supérieur au seuil", (id, field) => {
    const max = defaultParams(id).maxBytes;
    expect(fires(id, makePage({ [field]: max }))).toBe(false);
    expect(fires(id, makePage({ [field]: max + 1 }))).toBe(true);
    expect(fires(id, makePage({ [field]: null }))).toBe(false);
  });
  it.each(cases)("%s : pages HTML lues seulement", (id, field) => {
    const max = defaultParams(id).maxBytes;
    expect(fires(id, makePage({ [field]: max + 1, contentType: "application/pdf" }))).toBe(false);
    expect(fires(id, makePage({ [field]: max + 1, statusCode: 404 }))).toBe(false);
  });
  it("page-total-too-heavy : somme des poids non nuls", () => {
    const sain = { htmlBytes: 1_000_000, cssBytes: 1_000_000, jsBytes: 1_000_000, imageBytes: 1_000_000 };
    expect(fires("page-total-too-heavy", makePage({ ...sain, imageBytes: 1_000_000 }))).toBe(false); // 4 000 000
    expect(fires("page-total-too-heavy", makePage({ ...sain, imageBytes: 2_000_000 }))).toBe(false); // 5 000 000 pile
    expect(fires("page-total-too-heavy", makePage({ ...sain, imageBytes: 2_000_001 }))).toBe(true);
    expect(fires("page-total-too-heavy", makePage({ htmlBytes: 5_000_001, cssBytes: null, jsBytes: null, imageBytes: null }))).toBe(true);
    expect(fires("page-total-too-heavy", makePage({ htmlBytes: null, cssBytes: null, jsBytes: null, imageBytes: null }))).toBe(false);
    expect(fires("page-total-too-heavy", makePage({ ...sain, imageBytes: 9_000_000, contentType: "image/png" }))).toBe(false);
  });
  it("page-too-many-images : strictement plus de 60", () => {
    expect(fires("page-too-many-images", makePage({ imagesCount: 60 }))).toBe(false);
    expect(fires("page-too-many-images", makePage({ imagesCount: 61 }))).toBe(true);
    expect(fires("page-too-many-images", makePage({ imagesCount: 61, statusCode: 404 }))).toBe(false);
  });
});

describe("détails", () => {
  it("restent courts", () => {
    const d = run("url-uppercase", makePage({ url: "https://exemple.com/A" + "b".repeat(500) }));
    expect(JSON.stringify(d).length).toBeLessThan(300);
  });
});

describe("page bloquée par robots.txt (statusCode et fetchError nuls)", () => {
  it("seuls page-blocked-by-robots, robots-blocks-important-page et sitemap-url-blocked la signalent", () => {
    const page = makePage({ statusCode: null, fetchError: null, blockedByRobots: true, indexable: false, inSitemap: true, responseMs: null, depth: 1 });
    const hit = IDS.filter((id) => fires(id, page));
    expect(hit.sort()).toEqual(["page-blocked-by-robots", "robots-blocks-important-page", "sitemap-url-blocked"]);
  });
});
