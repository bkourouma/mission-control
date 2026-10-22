import { describe, expect, it } from "vitest";
import { AUDIT_CHECKS } from "./checks-catalog";
import { defaultParams, makeEnv, makePage, makeTarget } from "./checks-logic-testkit";
import { canonicalTarget, isCanonicalElsewhere, PAGE_CHECKS_C, sameUrl } from "./checks-logic-pages-c";
import type { PageCheckEnv, PageRow, TargetPage } from "./checks-logic-types";

const CONTENT_IDS = [
  "title-missing", "title-duplicate", "title-too-short", "title-too-long",
  "description-missing", "description-duplicate", "description-too-short", "description-too-long",
  "h1-missing", "h1-too-long", "h1-duplicate", "h1-multiple",
  "canonical-missing", "canonical-other", "canonical-to-error", "canonical-to-redirect", "canonical-to-noindex",
  "page-noindex", "page-nofollow", "content-thin", "content-duplicate", "images-without-alt",
];
const SPEED_IDS = ["pagespeed-score-low", "pagespeed-lcp-poor", "pagespeed-inp-poor", "pagespeed-cls-poor"];
const IDS = [...CONTENT_IDS, ...SPEED_IDS];

function run(id: string, page: PageRow, env: PageCheckEnv = makeEnv()) {
  return PAGE_CHECKS_C[id](page, env, defaultParams(id));
}
const envWith = (t: TargetPage): PageCheckEnv => makeEnv({ targets: new Map([[t.url, t]]) });
const speed = (o: Partial<{ labScore: number | null; cruxLcpMs: number | null; cruxInpMs: number | null; cruxCls: number | null }>) =>
  makeEnv({ speed: { labScore: null, cruxLcpMs: null, cruxInpMs: null, cruxCls: null, ...o } });

describe("registre", () => {
  it("couvre exactement les 26 identifiants, avec la portée page", () => {
    expect(Object.keys(PAGE_CHECKS_C).sort()).toEqual([...IDS].sort());
    expect(IDS).toHaveLength(26);
    for (const id of IDS) expect(AUDIT_CHECKS.find((c) => c.id === id)?.scope, id).toBe("page");
  });
  it("la page saine ne déclenche aucun contrôle", () => {
    for (const id of IDS) expect(run(id, makePage()), id).toBeNull();
  });
  it("une page 404, une redirection ou une erreur de lecture n'est pas concernée par les contrôles de contenu", () => {
    const dup = makeEnv({ duplicates: { title: 2, description: 2, h1: 2, content: 2 } });
    for (const over of [{ statusCode: 404 }, { statusCode: 301 }, { fetchError: "timeout" }]) {
      const p = makePage({ ...over, title: null, metaDescription: null, h1Count: 0, h1: null, imagesWithoutAlt: 3, robotsMeta: "noindex,nofollow", wordCount: 5, canonical: null });
      for (const id of CONTENT_IDS) expect(run(id, p, dup), `${id} ${JSON.stringify(over)}`).toBeNull();
    }
  });
});

describe("sameUrl", () => {
  it.each([
    ["https://Exemple.com/a/", "https://exemple.com/a", true],
    ["HTTPS://exemple.com/a#frag", "https://exemple.com/a", true],
    ["https://exemple.com", "https://exemple.com/", true],
    ["https://exemple.com/a", "https://exemple.com/b", false],
    ["http://exemple.com/a", "https://exemple.com/a", false],
    ["https://exemple.com/a?x=1", "https://exemple.com/a", false],
    ["pas une adresse/", "pas une adresse", true],
  ])("%s ~ %s = %s", (a, b, r) => expect(sameUrl(a, b)).toBe(r));
});

describe("titre", () => {
  it.each([null, "", "   "])("title-missing déclenche pour %j", (t) => expect(run("title-missing", makePage({ title: t, titleLength: 0 }))).not.toBeNull());
  it("title-missing ne déclenche pas avec un titre", () => expect(run("title-missing", makePage())).toBeNull());
  it("title-too-short : strict, ignore l'absent, recalcule si longueur nulle", () => {
    expect(run("title-too-short", makePage({ title: "Court", titleLength: 5 }))).not.toBeNull();
    expect(run("title-too-short", makePage({ title: "x".repeat(29), titleLength: null }))).not.toBeNull();
    expect(run("title-too-short", makePage({ title: "x".repeat(30), titleLength: 30 }))).toBeNull();
    expect(run("title-too-short", makePage({ title: null, titleLength: 0 }))).toBeNull();
  });
  it("title-too-long : strict", () => {
    expect(run("title-too-long", makePage({ title: "x".repeat(61), titleLength: 61 }))).not.toBeNull();
    expect(run("title-too-long", makePage({ title: "x".repeat(60), titleLength: 60 }))).toBeNull();
    expect(run("title-too-long", makePage({ title: "x".repeat(61), titleLength: null }))).not.toBeNull();
  });
  it("title-duplicate : seulement indexable, non vide, compteur > 1", () => {
    const dup = makeEnv({ duplicates: { title: 2 } });
    expect(run("title-duplicate", makePage(), dup)).toEqual({ count: 2 });
    expect(run("title-duplicate", makePage(), makeEnv({ duplicates: { title: 1 } }))).toBeNull();
    expect(run("title-duplicate", makePage({ title: "" }), dup)).toBeNull();
    expect(run("title-duplicate", makePage({ indexable: false }), dup)).toBeNull();
  });
});

describe("description", () => {
  it.each([null, "  "])("description-missing déclenche pour %j", (d) => expect(run("description-missing", makePage({ metaDescription: d }))).not.toBeNull());
  it("description-missing ne déclenche pas si présente", () => expect(run("description-missing", makePage())).toBeNull());
  it("description-too-short", () => {
    expect(run("description-too-short", makePage({ metaDescription: "x".repeat(69), metaDescriptionLength: 69 }))).not.toBeNull();
    expect(run("description-too-short", makePage({ metaDescription: "x".repeat(70), metaDescriptionLength: 70 }))).toBeNull();
    expect(run("description-too-short", makePage({ metaDescription: null, metaDescriptionLength: 0 }))).toBeNull();
  });
  it("description-too-long", () => {
    expect(run("description-too-long", makePage({ metaDescription: "x".repeat(161), metaDescriptionLength: 161 }))).not.toBeNull();
    expect(run("description-too-long", makePage({ metaDescription: "x".repeat(160), metaDescriptionLength: 160 }))).toBeNull();
  });
  it("description-duplicate", () => {
    expect(run("description-duplicate", makePage(), makeEnv({ duplicates: { description: 3 } }))).toEqual({ count: 3 });
    expect(run("description-duplicate", makePage(), makeEnv())).toBeNull();
    expect(run("description-duplicate", makePage({ metaDescription: null }), makeEnv({ duplicates: { description: 3 } }))).toBeNull();
  });
});

describe("h1", () => {
  it("h1-missing", () => {
    expect(run("h1-missing", makePage({ h1: null, h1Count: 0 }))).not.toBeNull();
    expect(run("h1-missing", makePage({ h1Count: 1 }))).toBeNull();
  });
  it("h1-multiple", () => {
    expect(run("h1-multiple", makePage({ h1Count: 2 }))).toEqual({ count: 2 });
    expect(run("h1-multiple", makePage({ h1Count: 1 }))).toBeNull();
  });
  it("h1-too-long : strict, h1 vide ignoré", () => {
    expect(run("h1-too-long", makePage({ h1: "x".repeat(71) }))).not.toBeNull();
    expect(run("h1-too-long", makePage({ h1: "x".repeat(70) }))).toBeNull();
    expect(run("h1-too-long", makePage({ h1: null, h1Count: 0 }))).toBeNull();
  });
  it("h1-duplicate", () => {
    expect(run("h1-duplicate", makePage(), makeEnv({ duplicates: { h1: 2 } }))).toEqual({ count: 2 });
    expect(run("h1-duplicate", makePage(), makeEnv())).toBeNull();
    expect(run("h1-duplicate", makePage({ h1: null }), makeEnv({ duplicates: { h1: 2 } }))).toBeNull();
  });
});

describe("canonical", () => {
  const url = "https://exemple.com/page";
  const other = "https://exemple.com/autre";
  it("canonical-missing : indexable seulement", () => {
    expect(run("canonical-missing", makePage({ canonical: null }))).not.toBeNull();
    expect(run("canonical-missing", makePage({ canonical: null, indexable: false }))).toBeNull();
    expect(run("canonical-missing", makePage())).toBeNull();
  });
  it("canonical-other : tolérante, ignore finalUrl et l'absent", () => {
    expect(run("canonical-other", makePage({ canonical: other }))).not.toBeNull();
    expect(run("canonical-other", makePage({ canonical: "https://EXEMPLE.com/page/#x" }))).toBeNull();
    expect(run("canonical-other", makePage({ canonical: other, finalUrl: other }))).toBeNull();
    expect(run("canonical-other", makePage({ canonical: null }))).toBeNull();
  });
  it("canonical-to-error", () => {
    const p = makePage({ canonical: other });
    expect(run("canonical-to-error", p, envWith(makeTarget(other, { statusCode: 404 })))).not.toBeNull();
    expect(run("canonical-to-error", p, envWith(makeTarget(other, { statusCode: null, fetchError: "timeout" })))).not.toBeNull(); // échec de récupération
    expect(run("canonical-to-error", p, envWith(makeTarget(other, { statusCode: null, fetchError: null, blockedByRobots: true })))).toBeNull(); // bloquée par robots.txt
    expect(run("canonical-to-error", p, envWith(makeTarget(other)))).toBeNull();
    expect(run("canonical-to-error", p, makeEnv())).toBeNull(); // cible inconnue
    expect(run("canonical-to-error", makePage({ canonical: url }), envWith(makeTarget(url, { statusCode: 404 })))).toBeNull(); // sur elle-même
  });
  it("canonical-to-redirect", () => {
    const p = makePage({ canonical: other });
    expect(run("canonical-to-redirect", p, envWith(makeTarget(other, { statusCode: 301 })))).not.toBeNull();
    expect(run("canonical-to-redirect", p, makeEnv({ targets: [makeTarget(other, { redirectChain: [{ url: other, status: 301 }] })] }))).not.toBeNull();
    expect(run("canonical-to-redirect", p, envWith(makeTarget(other)))).toBeNull();
    expect(run("canonical-to-redirect", p, makeEnv())).toBeNull();
  });
  it("canonical-to-noindex", () => {
    const p = makePage({ canonical: other });
    expect(run("canonical-to-noindex", p, envWith(makeTarget(other, { robotsMeta: "noindex" })))).not.toBeNull();
    expect(run("canonical-to-noindex", p, envWith(makeTarget(other, { xRobotsTag: "none" })))).not.toBeNull();
    expect(run("canonical-to-noindex", p, envWith(makeTarget(other)))).toBeNull();
    expect(run("canonical-to-noindex", p, makeEnv())).toBeNull();
  });
});

describe("isCanonicalElsewhere", () => {
  const url = "https://exemple.com/page";
  it("vrai si la canonical pointe ailleurs", () => {
    expect(isCanonicalElsewhere({ url, finalUrl: null, canonical: "https://exemple.com/autre" })).toBe(true);
  });
  it("faux si absente, vide, identique (tolérance) ou égale à l'adresse finale", () => {
    expect(isCanonicalElsewhere({ url, finalUrl: null, canonical: null })).toBe(false);
    expect(isCanonicalElsewhere({ url, finalUrl: null, canonical: "  " })).toBe(false);
    expect(isCanonicalElsewhere({ url, finalUrl: null, canonical: "https://EXEMPLE.com/page/#x" })).toBe(false);
    expect(isCanonicalElsewhere({ url, finalUrl: "https://exemple.com/final", canonical: "https://exemple.com/final/" })).toBe(false);
  });
});

describe("canonicalTarget : correspondance indexée", () => {
  const t = (u: string) => makeTarget(u, { statusCode: 404 });
  const envOf = (m: Map<string, TargetPage>) => makeEnv({ targets: m });
  it("clé exacte, clé tolérante, cible inconnue", () => {
    const a = t("https://exemple.com/a");
    const b = t("https://Exemple.com/b/");
    const env = envOf(new Map([[a.url, a], [b.url, b]]));
    expect(canonicalTarget("https://exemple.com/a", env)).toBe(a);
    expect(canonicalTarget("https://exemple.com/b#frag", env)).toBe(b);
    expect(canonicalTarget("https://exemple.com/a/", env)).toBe(a);
    expect(canonicalTarget("https://exemple.com/inconnue", env)).toBeUndefined();
  });
  it("exacte prioritaire, puis première clé tolérante dans l'ordre d'insertion", () => {
    const first = t("https://exemple.com/x/");
    const second = t("https://exemple.com/x");
    expect(canonicalTarget("https://exemple.com/x", envOf(new Map([[first.url, first], [second.url, second]])))).toBe(second);
    expect(canonicalTarget("https://exemple.com/x#a", envOf(new Map([[first.url, first], [second.url, second]])))).toBe(first);
  });
  it("complexité : 20 000 cibles x 2 000 pages en durée raisonnable", () => {
    const targets = new Map<string, TargetPage>();
    for (let i = 0; i < 20_000; i++) {
      const u = `https://exemple.com/cible-${i}/`;
      targets.set(u, t(u));
    }
    const env = envOf(targets);
    const start = Date.now();
    let found = 0;
    for (let i = 0; i < 2_000; i++) {
      const p = makePage({ url: `https://exemple.com/p${i}`, canonical: `https://exemple.com/cible-${19_999 - i}` });
      if (run("canonical-to-error", p, env) !== null) found++;
    }
    expect(found).toBe(2_000);
    expect(Date.now() - start).toBeLessThan(2_000);
  });
});

describe("robots, contenu, images", () => {
  it("page-noindex", () => {
    expect(run("page-noindex", makePage({ robotsMeta: "noindex, follow" }))).not.toBeNull();
    expect(run("page-noindex", makePage({ xRobotsTag: "noindex" }))).not.toBeNull();
    expect(run("page-noindex", makePage({ robotsMeta: "index, follow" }))).toBeNull();
  });
  it("page-nofollow", () => {
    expect(run("page-nofollow", makePage({ robotsMeta: "index, nofollow" }))).not.toBeNull();
    expect(run("page-nofollow", makePage({ robotsMeta: "index, follow" }))).toBeNull();
  });
  it("content-thin : strict, nombre inconnu ignoré, indexable seulement", () => {
    expect(run("content-thin", makePage({ wordCount: 199 }))).toEqual({ words: 199, minWords: 200 });
    expect(run("content-thin", makePage({ wordCount: 200 }))).toBeNull();
    expect(run("content-thin", makePage({ wordCount: null }))).toBeNull();
    expect(run("content-thin", makePage({ wordCount: 10, indexable: false }))).toBeNull();
  });
  it("content-duplicate", () => {
    expect(run("content-duplicate", makePage(), makeEnv({ duplicates: { content: 2 } }))).toEqual({ count: 2 });
    expect(run("content-duplicate", makePage(), makeEnv())).toBeNull();
    expect(run("content-duplicate", makePage({ contentHash: null }), makeEnv({ duplicates: { content: 2 } }))).toBeNull();
    expect(run("content-duplicate", makePage({ blockedByRobots: true }), makeEnv({ duplicates: { content: 2 } }))).toBeNull();
  });
  it("images-without-alt", () => {
    expect(run("images-without-alt", makePage({ imagesWithoutAlt: 2, imagesCount: 5 }))).toEqual({ withoutAlt: 2, total: 5 });
    expect(run("images-without-alt", makePage({ imagesWithoutAlt: 0 }))).toBeNull();
  });
});

describe("PageSpeed", () => {
  it("env.speed nul ou valeurs nulles : aucun problème", () => {
    for (const id of SPEED_IDS) {
      expect(run(id, makePage(), makeEnv()), id).toBeNull();
      expect(run(id, makePage(), speed({})), id).toBeNull();
    }
  });
  it("score-low : strict", () => {
    expect(run("pagespeed-score-low", makePage(), speed({ labScore: 49 }))).toEqual({ score: 49, minScore: 50 });
    expect(run("pagespeed-score-low", makePage(), speed({ labScore: 50 }))).toBeNull();
  });
  it("lcp-poor : strict", () => {
    expect(run("pagespeed-lcp-poor", makePage(), speed({ cruxLcpMs: 4001 }))).not.toBeNull();
    expect(run("pagespeed-lcp-poor", makePage(), speed({ cruxLcpMs: 4000 }))).toBeNull();
  });
  it("inp-poor : strict", () => {
    expect(run("pagespeed-inp-poor", makePage(), speed({ cruxInpMs: 501 }))).not.toBeNull();
    expect(run("pagespeed-inp-poor", makePage(), speed({ cruxInpMs: 500 }))).toBeNull();
  });
  it("cls-poor : strict", () => {
    expect(run("pagespeed-cls-poor", makePage(), speed({ cruxCls: 0.26 }))).not.toBeNull();
    expect(run("pagespeed-cls-poor", makePage(), speed({ cruxCls: 0.25 }))).toBeNull();
  });
});
