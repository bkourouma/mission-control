import { describe, expect, it } from "vitest";
import { AUDIT_CHECKS } from "./checks-catalog";
import { GENERIC_ANCHORS, PAGE_CHECKS_B, isGenericAnchor } from "./checks-logic-pages-b";
import { defaultParams, makeEnv, makePage, makeTarget } from "./checks-logic-testkit";
import type { PageCheckEnv, PageRow, TargetPage } from "./checks-logic-types";

const EXPECTED = [
  "hreflang-invalid-code", "hreflang-no-return", "hreflang-no-self-reference", "hreflang-target-error", "hreflang-target-redirected",
  "hreflang-target-noindex", "hreflang-target-canonical-other", "hreflang-duplicate-language", "hreflang-no-x-default", "lang-missing", "lang-invalid",
  "page-orphan", "internal-link-broken", "internal-link-to-redirect", "internal-link-to-noindex", "page-one-inlink", "page-too-many-outlinks",
  "page-no-outlinks", "page-one-outlink", "anchor-empty", "anchor-generic", "linkrank-very-low", "internal-link-nofollow", "external-link-broken",
  "home-no-structured-data", "schema-types-detected", "schema-jsonld-invalid",
];

const run = (id: string, page: PageRow, env: PageCheckEnv = makeEnv()) => PAGE_CHECKS_B[id](page, env, defaultParams(id));

describe("registre PAGE_CHECKS_B", () => {
  it("couvre exactement les 27 identifiants, avec la portée page", () => {
    expect(EXPECTED).toHaveLength(27);
    expect(Object.keys(PAGE_CHECKS_B).sort()).toEqual([...EXPECTED].sort());
    for (const id of EXPECTED) expect(AUDIT_CHECKS.find((c) => c.id === id)?.scope, id).toBe("page");
  });
  it("ne signale rien sur la page saine, sauf l'information schema-types-detected", () => {
    for (const id of EXPECTED) {
      if (id === "schema-types-detected") continue;
      expect(run(id, makePage()), id).toBeNull();
    }
    expect(run("schema-types-detected", makePage())).toEqual({ types: ["Article"] });
  });
});

describe("hreflang-invalid-code", () => {
  it.each(["en-UK-x", "fr_FR", "xx", "english", "fr-C", "es-41", "es-4190"])("signale %s", (lang) => {
    expect(run("hreflang-invalid-code", makePage({ hreflang: [{ lang, url: "https://exemple.com/a" }] }))).not.toBeNull();
  });
  it.each(["fr", "FR-ca", "zh-Hans", "zh-hans-CN", "x-default", "en-GB", "es-419", "zh-Hant-419"])("accepte %s", (lang) => {
    expect(run("hreflang-invalid-code", makePage({ hreflang: [{ lang, url: "https://exemple.com/a" }] }))).toBeNull();
  });
  it("liste les codes invalides ; rien hors page HTML ou sans hreflang", () => {
    const hreflang = [{ lang: "fr", url: "a" }, { lang: "zz", url: "b" }];
    expect(run("hreflang-invalid-code", makePage({ hreflang }))).toEqual({ count: 1, codes: ["zz"] });
    expect(run("hreflang-invalid-code", makePage({ hreflang, statusCode: 404 }))).toBeNull();
    expect(run("hreflang-invalid-code", makePage())).toBeNull();
  });
});

describe("hreflang-no-return", () => {
  const url = "https://exemple.com/page";
  const en = "https://exemple.com/en/page";
  const page = makePage({ url, hreflang: [{ lang: "fr", url }, { lang: "en", url: en }] });
  it("signale une cible connue sans retour", () => {
    expect(run("hreflang-no-return", page, makeEnv({ targets: [makeTarget(en, { hreflang: [] })] }))).toEqual({ count: 1, urls: [en] });
  });
  it("accepte le retour (« / » final, domaine en majuscules)", () => {
    const t = makeTarget(en, { hreflang: [{ lang: "fr", url: "HTTPS://Exemple.com/page/" }] });
    expect(run("hreflang-no-return", page, makeEnv({ targets: [t] }))).toBeNull();
  });
  it("cible inconnue ou cible = la page : pas de problème", () => {
    expect(run("hreflang-no-return", page, makeEnv())).toBeNull();
    expect(run("hreflang-no-return", page, makeEnv({ targets: [makeTarget(url)] }))).toBeNull();
  });
  it.each([
    { statusCode: 404 },
    { statusCode: 301 },
    { contentType: "application/pdf" },
    { fetchError: "timeout", statusCode: null },
    { statusCode: null, blockedByRobots: true },
  ])("cible non lue en HTML 2xx %j : inconnue, pas de problème", (over) => {
    expect(run("hreflang-no-return", page, makeEnv({ targets: [makeTarget(en, { hreflang: [], ...over })] }))).toBeNull();
  });
  it("accepte un retour vers finalUrl", () => {
    const p = makePage({ url, finalUrl: "https://exemple.com/final", hreflang: [{ lang: "en", url: en }] });
    const t = makeTarget(en, { hreflang: [{ lang: "fr", url: "https://exemple.com/final" }] });
    expect(run("hreflang-no-return", p, makeEnv({ targets: [t] }))).toBeNull();
  });
});

describe("hreflang-no-self-reference", () => {
  const url = "https://exemple.com/page";
  const other = "https://exemple.com/en";
  it("signale une liste sans la page", () => {
    expect(run("hreflang-no-self-reference", makePage({ url, hreflang: [{ lang: "en", url: other }] }))).not.toBeNull();
  });
  it("accepte url, finalUrl ou canonical", () => {
    expect(run("hreflang-no-self-reference", makePage({ url, hreflang: [{ lang: "fr", url }] }))).toBeNull();
    expect(run("hreflang-no-self-reference", makePage({ url, finalUrl: "https://exemple.com/f", hreflang: [{ lang: "fr", url: "https://exemple.com/f" }] }))).toBeNull();
    expect(run("hreflang-no-self-reference", makePage({ url, canonical: "https://exemple.com/c", hreflang: [{ lang: "fr", url: "https://exemple.com/c/" }] }))).toBeNull();
  });
  it("liste vide ou page non HTML : pas de problème", () => {
    expect(run("hreflang-no-self-reference", makePage({ hreflang: [] }))).toBeNull();
    expect(run("hreflang-no-self-reference", makePage({ statusCode: 404, hreflang: [{ lang: "en", url: other }] }))).toBeNull();
  });
});

describe("contrôles de cible hreflang", () => {
  const a = "https://exemple.com/en";
  const page = makePage({ hreflang: [{ lang: "en", url: a }] });
  const cases: [string, Partial<TargetPage>, Partial<TargetPage>][] = [
    ["hreflang-target-error", { statusCode: 404 }, { statusCode: 200 }],
    ["hreflang-target-error", { statusCode: null, fetchError: "timeout" }, { statusCode: 399 }],
    ["hreflang-target-error", { statusCode: 500 }, { statusCode: null, blockedByRobots: true }],
    ["hreflang-target-error", { statusCode: 400 }, { statusCode: 399 }],
    ["hreflang-target-redirected", { redirectChain: [{ url: a, status: 301 }] }, { statusCode: 200 }],
    ["hreflang-target-redirected", { statusCode: 302 }, { statusCode: 200 }],
    ["hreflang-target-noindex", { robotsMeta: "noindex, follow" }, { robotsMeta: "index" }],
    ["hreflang-target-noindex", { xRobotsTag: "noindex" }, { xRobotsTag: null }],
    ["hreflang-target-canonical-other", { canonical: "https://exemple.com/autre" }, { canonical: "HTTPS://EXEMPLE.com/en/" }],
    ["hreflang-target-canonical-other", { canonical: "https://exemple.com/autre" }, { canonical: "https://exemple.com/en#haut" }],
    ["hreflang-target-canonical-other", { canonical: "https://exemple.com/autre" }, { canonical: null }],
  ];
  it.each(cases)("%s : déclenche / ne déclenche pas", (id, bad, good) => {
    expect(run(id, page, makeEnv({ targets: [makeTarget(a, bad)] }))).not.toBeNull();
    expect(run(id, page, makeEnv({ targets: [makeTarget(a, good)] }))).toBeNull();
  });
  it("cible bloquée par robots.txt : pas une erreur ; échec de récupération : problème", () => {
    const blocked = makeTarget(a, { statusCode: null, blockedByRobots: true });
    const failed = makeTarget(a, { statusCode: null, fetchError: "dns" });
    expect(run("hreflang-target-error", page, makeEnv({ targets: [blocked] }))).toBeNull();
    expect(run("hreflang-target-error", page, makeEnv({ targets: [failed] }))).not.toBeNull();
  });
  it("cible absente de env.targets : pas de problème", () => {
    for (const id of ["hreflang-target-error", "hreflang-target-redirected", "hreflang-target-noindex", "hreflang-target-canonical-other"]) {
      expect(run(id, page, makeEnv()), id).toBeNull();
    }
  });
  it("page sans hreflang ou non HTML : rien", () => {
    const env = makeEnv({ targets: [makeTarget(a, { statusCode: 500 })] });
    expect(run("hreflang-target-error", makePage(), env)).toBeNull();
    expect(run("hreflang-target-error", makePage({ hreflang: page.hreflang, statusCode: 500 }), env)).toBeNull();
  });
});

describe("hreflang-duplicate-language et hreflang-no-x-default", () => {
  it("détecte deux adresses pour un même code, insensible à la casse", () => {
    const hreflang = [{ lang: "fr", url: "a" }, { lang: "FR", url: "b" }];
    expect(run("hreflang-duplicate-language", makePage({ hreflang }))).toEqual({ codes: ["fr"] });
  });
  it("même adresse répétée, ou codes différents : rien", () => {
    expect(run("hreflang-duplicate-language", makePage({ hreflang: [{ lang: "fr", url: "a" }, { lang: "fr", url: "a" }] }))).toBeNull();
    expect(run("hreflang-duplicate-language", makePage({ hreflang: [{ lang: "fr", url: "a" }, { lang: "en", url: "b" }] }))).toBeNull();
  });
  it("hreflang-no-x-default", () => {
    expect(run("hreflang-no-x-default", makePage({ hreflang: [{ lang: "fr", url: "a" }] }))).not.toBeNull();
    expect(run("hreflang-no-x-default", makePage({ hreflang: [{ lang: "X-Default", url: "a" }] }))).toBeNull();
    expect(run("hreflang-no-x-default", makePage({ hreflang: [] }))).toBeNull();
  });
});

describe("lang-missing / lang-invalid", () => {
  it.each([null, "", "  "])("lang-missing signale %j", (lang) => {
    expect(run("lang-missing", makePage({ lang }))).not.toBeNull();
  });
  it("lang-missing : renseignée ou page non HTML", () => {
    expect(run("lang-missing", makePage({ lang: "fr" }))).toBeNull();
    expect(run("lang-missing", makePage({ lang: null, statusCode: 404 }))).toBeNull();
  });
  it.each(["french", "f", "fr_FR", "x-default", "fr-F", "fr-1234"])("lang-invalid signale %s", (lang) => {
    expect(run("lang-invalid", makePage({ lang }))).not.toBeNull();
  });
  it.each(["fr", "fr-FR", "en-US", "zh-Hans", "zh-Hans-CN", "es-419", "fil", "FR"])("lang-invalid accepte %s", (lang) => {
    expect(run("lang-invalid", makePage({ lang }))).toBeNull();
  });
  it("lang-invalid : vide ou page non HTML, rien", () => {
    expect(run("lang-invalid", makePage({ lang: null }))).toBeNull();
    expect(run("lang-invalid", makePage({ lang: "zzzzz", statusCode: 500 }))).toBeNull();
  });
});

describe("page-orphan", () => {
  it("signale une page HTML du sitemap jamais atteinte (profondeur nulle)", () => {
    expect(run("page-orphan", makePage({ depth: null, inlinks: 0 }))).not.toBeNull();
  });
  it("muet quand la source « site » est désactivée (followLinks faux)", () => {
    const env = makeEnv({ site: { followLinks: false } });
    expect(run("page-orphan", makePage({ depth: null, inlinks: 0 }), env)).toBeNull();
  });
  it.each([
    { depth: 0 },
    { depth: 2 },
    { depth: 3, inlinks: 0 }, // cible de redirection ou lien au-delà du plafond de liens : atteinte
    { depth: null, inSitemap: false },
    { depth: null, statusCode: 404 },
  ])("ne signale pas %j", (over) => {
    expect(run("page-orphan", makePage({ inlinks: 0, ...over }))).toBeNull();
  });
});

describe("compteurs de liens", () => {
  const cases: [string, keyof PageCheckEnv["links"]][] = [
    ["internal-link-broken", "internalBroken"],
    ["internal-link-to-redirect", "internalToRedirect"],
    ["internal-link-to-noindex", "internalToNoindex"],
    ["anchor-empty", "anchorEmpty"],
    ["anchor-generic", "anchorGeneric"],
    ["internal-link-nofollow", "internalNofollow"],
    ["external-link-broken", "externalBroken"],
  ];
  it.each(cases)("%s", (id, key) => {
    expect(run(id, makePage(), makeEnv({ links: { [key]: 3 } }))).toEqual({ count: 3 });
    expect(run(id, makePage(), makeEnv({ links: { [key]: 0 } }))).toBeNull();
    expect(run(id, makePage({ statusCode: 500 }), makeEnv({ links: { [key]: 3 } }))).toBeNull();
  });
});

describe("page-one-inlink", () => {
  it("signale 1 lien entrant sur une page indexable hors accueil", () => {
    expect(run("page-one-inlink", makePage({ inlinks: 1 }))).not.toBeNull();
  });
  it.each([{ inlinks: 2 }, { inlinks: 0 }, { inlinks: 1, depth: 0 }, { inlinks: 1, indexable: false }, { inlinks: 1, blockedByRobots: true }])("ne signale pas %j", (over) => {
    expect(run("page-one-inlink", makePage(over))).toBeNull();
  });
});

describe("liens plafonnés (linksTruncated)", () => {
  const truncated = makeEnv({ site: { linksTruncated: true } });
  it("page-one-inlink se tait quand les liens sont plafonnés", () => {
    expect(run("page-one-inlink", makePage({ inlinks: 1 }), truncated)).toBeNull();
    expect(run("page-one-inlink", makePage({ inlinks: 1 }), makeEnv())).not.toBeNull();
  });
  it("linkrank-very-low se tait quand les liens sont plafonnés", () => {
    expect(run("linkrank-very-low", makePage({ linkRank: 1 }), truncated)).toBeNull();
    expect(run("linkrank-very-low", makePage({ linkRank: 1 }), makeEnv())).not.toBeNull();
  });
});

describe("liens sortants", () => {
  it("page-too-many-outlinks : strictement supérieur au seuil", () => {
    const max = defaultParams("page-too-many-outlinks").maxLinks;
    expect(run("page-too-many-outlinks", makePage({ internalLinksOut: max }))).toBeNull();
    expect(run("page-too-many-outlinks", makePage({ internalLinksOut: max + 1 }))).toEqual({ count: max + 1, max });
    expect(run("page-too-many-outlinks", makePage({ internalLinksOut: max + 1, statusCode: 404 }))).toBeNull();
  });
  it("page-no-outlinks", () => {
    expect(run("page-no-outlinks", makePage({ internalLinksOut: 0 }))).not.toBeNull();
    expect(run("page-no-outlinks", makePage({ internalLinksOut: 1 }))).toBeNull();
    expect(run("page-no-outlinks", makePage({ internalLinksOut: 0, fetchError: "timeout", statusCode: null }))).toBeNull();
  });
  it("page-one-outlink", () => {
    expect(run("page-one-outlink", makePage({ internalLinksOut: 1 }))).not.toBeNull();
    expect(run("page-one-outlink", makePage({ internalLinksOut: 0 }))).toBeNull();
    expect(run("page-one-outlink", makePage({ internalLinksOut: 2 }))).toBeNull();
  });
});

describe("linkrank-very-low", () => {
  const max = defaultParams("linkrank-very-low").maxRank;
  it("strictement inférieur au seuil", () => {
    expect(run("linkrank-very-low", makePage({ linkRank: max - 1 }))).not.toBeNull();
    expect(run("linkrank-very-low", makePage({ linkRank: max }))).toBeNull();
  });
  it("LinkRank nul, page non indexable : rien", () => {
    expect(run("linkrank-very-low", makePage({ linkRank: null }))).toBeNull();
    expect(run("linkrank-very-low", makePage({ linkRank: 1, indexable: false }))).toBeNull();
  });
});

describe("balisage structuré", () => {
  it("home-no-structured-data", () => {
    expect(run("home-no-structured-data", makePage({ depth: 0, schemaTypes: [] }))).not.toBeNull();
    expect(run("home-no-structured-data", makePage({ depth: 0, schemaTypes: ["WebSite"] }))).toBeNull();
    expect(run("home-no-structured-data", makePage({ depth: 1, schemaTypes: [] }))).toBeNull();
    expect(run("home-no-structured-data", makePage({ depth: 0, schemaTypes: [], statusCode: 500 }))).toBeNull();
  });
  it("schema-types-detected", () => {
    expect(run("schema-types-detected", makePage({ schemaTypes: ["Article", "FAQPage"] }))).toEqual({ types: ["Article", "FAQPage"] });
    expect(run("schema-types-detected", makePage({ schemaTypes: [] }))).toBeNull();
  });
  it("schema-jsonld-invalid", () => {
    expect(run("schema-jsonld-invalid", makePage({ schemaInvalidCount: 2 }))).toEqual({ count: 2 });
    expect(run("schema-jsonld-invalid", makePage({ schemaInvalidCount: 0 }))).toBeNull();
  });
});

describe("ancres génériques", () => {
  it.each(["Cliquez ici", "  EN SAVOIR PLUS… ", "Découvrir", "Lire la suite »", "Click here!", "Ici.", "read   more"])("%s est générique", (t) => {
    expect(isGenericAnchor(t)).toBe(true);
  });
  it.each(["Nos tarifs", "", null, undefined, "Plus de 100 clients"])("%j n'est pas générique", (t) => {
    expect(isGenericAnchor(t)).toBe(false);
  });
  it("la liste est en minuscules, sans accents ni ponctuation finale", () => {
    for (const a of GENERIC_ANCHORS) {
      expect(a).toBe(a.toLowerCase());
      expect(a).toMatch(/^[a-z0-9 ]+$/);
    }
    expect(GENERIC_ANCHORS).toEqual(
      expect.arrayContaining(["cliquez ici", "en savoir plus", "lire la suite", "voir plus", "ici", "suite", "lien", "plus", "click here", "read more", "learn more", "more", "here", "lire plus", "decouvrir", "voir la suite"]),
    );
  });
});
