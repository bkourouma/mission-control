import { describe, expect, it } from "vitest";
import { PAGE_CHECKS_D } from "./checks-logic-pages-d";
import { defaultParams, makeEnv, makePage, makeTarget } from "./checks-logic-testkit";
import type { PageCheckEnv, PageRow } from "./checks-logic-types";

const run = (id: string, page: PageRow, env: PageCheckEnv = makeEnv()) => PAGE_CHECKS_D[id](page, env, defaultParams(id));

describe.each([
  ["images-legacy-format", "imagesLegacyFormat"],
  ["images-without-size", "imagesWithoutSize"],
] as const)("%s", (id, key) => {
  it("positif : détail avec le nombre d'images", () => {
    expect(run(id, makePage({ [key]: 4 }))).toEqual({ count: 4 });
  });
  it("négatif : zéro image concernée", () => {
    expect(run(id, makePage({ [key]: 0 }))).toBeNull();
  });
  it("limite : valeur nulle ou absente (audit antérieur) = silence", () => {
    expect(run(id, makePage({ [key]: null }))).toBeNull();
    expect(run(id, makePage({ [key]: undefined }))).toBeNull();
  });
  it("limite : page non HTML = silence", () => {
    expect(run(id, makePage({ [key]: 3, statusCode: 404 }))).toBeNull();
  });
});

describe("canonical-chain", () => {
  const A = "https://exemple.com/a";
  const B = "https://exemple.com/b";
  const C = "https://exemple.com/c";
  const page = makePage({ url: A, canonical: B });

  it("positif : A -> B, et B -> C", () => {
    const env = makeEnv({ targets: [makeTarget(B, { canonical: C })] });
    expect(run("canonical-chain", page, env)).toEqual({ canonical: B, targetCanonical: C });
  });
  it("négatif : la cible n'a pas de canonique", () => {
    expect(run("canonical-chain", page, makeEnv({ targets: [makeTarget(B, { canonical: null })] }))).toBeNull();
  });
  it("négatif : la cible est auto-canonique", () => {
    expect(run("canonical-chain", page, makeEnv({ targets: [makeTarget(B, { canonical: B })] }))).toBeNull();
  });
  it("limite : auto-canonique à la variante barre finale ou casse de l'hôte tolérée", () => {
    expect(run("canonical-chain", page, makeEnv({ targets: [makeTarget(B, { canonical: B + "/" })] }))).toBeNull();
    expect(run("canonical-chain", page, makeEnv({ targets: [makeTarget(B, { canonical: "https://EXEMPLE.com/b" })] }))).toBeNull();
  });
  it("limite : la cible désigne son adresse finale (après redirection) = pas de chaîne", () => {
    const t = makeTarget(B, { canonical: "https://exemple.com/b-final", finalUrl: "https://exemple.com/b-final" });
    expect(run("canonical-chain", page, makeEnv({ targets: [t] }))).toBeNull();
  });
  it("limite : cible absente de l'audit = inconnue = silence", () => {
    expect(run("canonical-chain", page, makeEnv())).toBeNull();
  });
  it("limite : la page est auto-canonique (même à la barre finale près) ou sans canonique = silence", () => {
    const env = makeEnv({ targets: [makeTarget(B, { canonical: C })] });
    expect(run("canonical-chain", makePage({ url: A, canonical: A + "/" }), env)).toBeNull();
    expect(run("canonical-chain", makePage({ url: A, canonical: null }), env)).toBeNull();
  });
  it("limite : cible retrouvée par correspondance tolérante (barre finale)", () => {
    const env = makeEnv({ targets: [makeTarget(B + "/", { canonical: C })] });
    expect(run("canonical-chain", page, env)).toEqual({ canonical: B, targetCanonical: C });
  });
  it("limite : page non HTML = silence", () => {
    const env = makeEnv({ targets: [makeTarget(B, { canonical: C })] });
    expect(run("canonical-chain", makePage({ url: A, canonical: B, statusCode: 404 }), env)).toBeNull();
  });
});

describe("content-near-duplicate", () => {
  const SH = "0123456789abcdef";
  const twin = { twinUrl: "https://exemple.com/jumelle", distance: 2, similarPages: 3 };
  const env = (n: typeof twin | null | undefined) => makeEnv({ nearDuplicate: n });
  const page = (over: Partial<PageRow> = {}) => makePage({ simhash: SH, wordCount: 300, ...over });

  it("positif : détail jumelle, distance et nombre de pages proches", () => {
    expect(run("content-near-duplicate", page(), env(twin))).toEqual(twin);
  });
  it("négatif : aucune jumelle (null ou champ absent des anciennes fixtures)", () => {
    expect(run("content-near-duplicate", page(), env(null))).toBeNull();
    expect(run("content-near-duplicate", page(), makeEnv())).toBeNull();
  });
  it("limite : page non candidate (noindex, canonique ailleurs, empreinte invalide ou nulle, trop courte)", () => {
    expect(run("content-near-duplicate", page({ indexable: false }), env(twin))).toBeNull();
    expect(run("content-near-duplicate", page({ canonical: "https://exemple.com/autre" }), env(twin))).toBeNull();
    expect(run("content-near-duplicate", page({ simhash: null }), env(twin))).toBeNull();
    expect(run("content-near-duplicate", page({ simhash: "XYZ" }), env(twin))).toBeNull();
    expect(run("content-near-duplicate", page({ wordCount: 49 }), env(twin))).toBeNull();
    expect(run("content-near-duplicate", page({ wordCount: null }), env(twin))).toBeNull();
    expect(run("content-near-duplicate", page({ wordCount: 50 }), env(twin))).toEqual(twin);
  });
  it("limite : distance supérieure au seuil effectif = silence", () => {
    expect(PAGE_CHECKS_D["content-near-duplicate"](page(), env({ ...twin, distance: 3 }), { maxDistance: 2, minWords: 50 })).toBeNull();
    expect(PAGE_CHECKS_D["content-near-duplicate"](page(), env({ ...twin, distance: 3 }), { maxDistance: 3, minWords: 50 })).not.toBeNull();
  });
});
