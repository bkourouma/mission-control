import { describe, expect, it } from "vitest";
import {
  archiveSchema,
  competitorCreateSchema,
  folderNameSchema,
  folderOrderSchema,
  normalizeDomain,
  resolveSiteScope,
  siteCreateSchema,
  sitePatchSchema,
} from "@/lib/seo/sites-schemas";

const UUID = "3F2A9C1E-1111-4222-8333-444455556666";

const message = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error("aucune erreur levée");
};
const firstIssue = (r: { success: boolean; error?: { issues: { message: string; path: PropertyKey[] }[] } }) => r.error?.issues[0];

describe("normalizeDomain", () => {
  it.each([
    ["https://www.Exemple.com:8080/blog?x=1", "exemple.com"],
    ["Exemple.com", "exemple.com"],
    ["sub.exemple.com", "sub.exemple.com"],
    ["  www.exemple.com.  ", "exemple.com"],
    ["http://exemple.co.uk/", "exemple.co.uk"],
    ["exemple.com/page#ancre", "exemple.com"],
    ["bücher.de", "xn--bcher-kva.de"],
    ["exemple.xn--p1ai", "exemple.xn--p1ai"],
  ])("accepte %s", (input, expected) => {
    expect(normalizeDomain(input)).toBe(expected);
  });

  it.each(["", "   ", "localhost", "exemple", "192.168.0.1", "exemple.c", "exemple.123", "-exemple.com", "exemple-.com", "exe mple.com", "exemple..com", "http://", "a_b.com", `${"a".repeat(64)}.com`])(
    "refuse %j",
    (input) => {
      expect(normalizeDomain(input)).toBeNull();
    },
  );
});

describe("resolveSiteScope", () => {
  it("DOMAIN : l'hôte normalisé sert de valeur", () => {
    expect(resolveSiteScope({ domain: "https://www.Exemple.com/x", scope: "DOMAIN" })).toEqual({ domain: "exemple.com", scope: "DOMAIN", scopeValue: "exemple.com" });
  });

  it("SUBDOMAIN : le sous-domaine saisi remplace le domaine ; vide → le domaine saisi", () => {
    expect(resolveSiteScope({ domain: "exemple.com", scope: "SUBDOMAIN", scopeValue: "Blog.Exemple.com" })).toEqual({ domain: "blog.exemple.com", scope: "SUBDOMAIN", scopeValue: "blog.exemple.com" });
    expect(resolveSiteScope({ domain: "shop.exemple.com", scope: "SUBDOMAIN", scopeValue: "" })).toEqual({ domain: "shop.exemple.com", scope: "SUBDOMAIN", scopeValue: "shop.exemple.com" });
  });

  it.each([
    ["/blog", "exemple.com/blog"],
    ["blog", "exemple.com/blog"],
    ["exemple.com/blog", "exemple.com/blog"],
    ["https://www.exemple.com/blog/", "exemple.com/blog"],
    ["/blog/2024/?x=1#a", "exemple.com/blog/2024"],
    ["blog/2024", "exemple.com/blog/2024"],
  ])("SUBFOLDER : %s", (input, expected) => {
    expect(resolveSiteScope({ domain: "Exemple.com", scope: "SUBFOLDER", scopeValue: input })).toEqual({ domain: "exemple.com", scope: "SUBFOLDER", scopeValue: expected });
  });

  it("SUBFOLDER : chemin vide, « / » ou hôte étranger refusés", () => {
    for (const v of ["", "/", "exemple.com", "https://exemple.com/"]) {
      expect(message(() => resolveSiteScope({ domain: "exemple.com", scope: "SUBFOLDER", scopeValue: v }))).toBe("Indiquez le sous-dossier suivi, par ex. /blog.");
    }
    expect(message(() => resolveSiteScope({ domain: "exemple.com", scope: "SUBFOLDER", scopeValue: "autre.com/blog" }))).toMatch(/appartenir au domaine/);
  });

  it("URL : https par défaut, sans fragment, domaine sans www", () => {
    expect(resolveSiteScope({ domain: "x", scope: "URL", scopeValue: "www.Exemple.com/offre#haut" })).toEqual({
      domain: "exemple.com",
      scope: "URL",
      scopeValue: "https://www.exemple.com/offre",
    });
    expect(resolveSiteScope({ domain: "exemple.com", scope: "URL", scopeValue: "http://exemple.com/a?b=1" }).scopeValue).toBe("http://exemple.com/a?b=1");
  });

  it("URL invalide : message clair", () => {
    expect(message(() => resolveSiteScope({ domain: "exemple.com", scope: "URL", scopeValue: "ftp://exemple.com/x" }))).toMatch(/URL.*invalide/);
    expect(message(() => resolveSiteScope({ domain: "exemple.com", scope: "URL", scopeValue: "https://localhost/x" }))).toMatch(/URL.*invalide/);
  });

  it("domaine invalide : erreur 400 en français", () => {
    try {
      resolveSiteScope({ domain: "pas un domaine", scope: "DOMAIN" });
      throw new Error("devait échouer");
    } catch (e) {
      expect(e).toMatchObject({ status: 400, message: "Le domaine est invalide (ex. exemple.com)." });
    }
  });
});

describe("siteCreateSchema", () => {
  it("défauts : portée DOMAIN, pays ci, langue fr, nom = domaine, le reste null", () => {
    expect(siteCreateSchema.parse({ domain: "https://www.Exemple.com/" })).toEqual({
      name: "exemple.com",
      domain: "exemple.com",
      scope: "DOMAIN",
      scopeValue: "exemple.com",
      country: "ci",
      language: "fr",
      city: null,
      gscProperty: null,
      ga4PropertyId: null,
      umamiWebsiteId: null,
      folderId: null,
    });
  });

  it("chaînes vides et null = non renseigné", () => {
    const out = siteCreateSchema.parse({
      name: " ",
      domain: "exemple.com",
      scope: "",
      scopeValue: "",
      country: "",
      language: null,
      city: "",
      gscProperty: "  ",
      ga4PropertyId: null,
      umamiWebsiteId: "",
      folderId: "",
    });
    expect(out).toMatchObject({ name: "exemple.com", scope: "DOMAIN", country: "ci", language: "fr", city: null, gscProperty: null, ga4PropertyId: null, umamiWebsiteId: null, folderId: null });
  });

  it("normalise les champs renseignés", () => {
    const out = siteCreateSchema.parse({
      name: "  Mon site ",
      domain: "exemple.com",
      scope: "SUBFOLDER",
      scopeValue: "blog",
      country: "CI",
      language: "FR",
      city: " Abidjan ",
      gscProperty: "sc-domain:exemple.com",
      ga4PropertyId: "properties/123456",
      umamiWebsiteId: UUID,
      folderId: "dossier-1",
    });
    expect(out).toMatchObject({
      name: "Mon site",
      scopeValue: "exemple.com/blog",
      country: "ci",
      language: "fr",
      city: "Abidjan",
      gscProperty: "sc-domain:exemple.com",
      ga4PropertyId: "123456",
      umamiWebsiteId: UUID.toLowerCase(),
      folderId: "dossier-1",
    });
  });

  it("GA4 : nombre seul accepté, sinon refusé", () => {
    expect(siteCreateSchema.parse({ domain: "exemple.com", ga4PropertyId: "987654321" }).ga4PropertyId).toBe("987654321");
    for (const bad of ["123", "abc", "properties/12", "1234567890123456"]) {
      expect(firstIssue(siteCreateSchema.safeParse({ domain: "exemple.com", ga4PropertyId: bad }))?.message).toMatch(/GA4/);
    }
  });

  it("messages précis par champ", () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{ domain: "nimporte quoi" }, "domain", "Le domaine est invalide (ex. exemple.com)."],
      [{}, "domain", "Le domaine est invalide (ex. exemple.com)."],
      [{ domain: "exemple.com", scope: "SUBFOLDER" }, "scopeValue", "Indiquez le sous-dossier suivi, par ex. /blog."],
      [{ domain: "exemple.com", scope: "SUBDOMAIN", scopeValue: "???" }, "scopeValue", "Le sous-domaine est invalide (ex. blog.exemple.com)."],
      [{ domain: "exemple.com", scope: "PLANETE" }, "scope", "La portée est invalide."],
      [{ domain: "exemple.com", country: "côte" }, "country", "Le pays est un code à 2 lettres (ex. ci)."],
      [{ domain: "exemple.com", language: "fra" }, "language", "La langue est un code à 2 lettres (ex. fr)."],
      [{ domain: "exemple.com", city: "x".repeat(81) }, "city", "La ville est trop longue (80 caractères au plus)."],
      [{ domain: "exemple.com", gscProperty: "exemple.com" }, "gscProperty", "La propriété Search Console est invalide (ex. sc-domain:exemple.com ou https://exemple.com/)."],
      [{ domain: "exemple.com", gscProperty: `https://exemple.com/${"a".repeat(300)}` }, "gscProperty", "La propriété Search Console est trop longue (300 caractères au plus)."],
      [{ domain: "exemple.com", umamiWebsiteId: "pas-un-uuid" }, "umamiWebsiteId", "L'identifiant du site Umami est invalide (un UUID, ex. 3f2a9c1e-…)."],
    ];
    for (const [input, path, msg] of cases) {
      const issue = firstIssue(siteCreateSchema.safeParse(input));
      expect(issue?.message, JSON.stringify(input)).toBe(msg);
      expect(issue?.path, JSON.stringify(input)).toEqual([path]);
    }
  });

  it("accepte une propriété Search Console en préfixe d'URL", () => {
    expect(siteCreateSchema.parse({ domain: "exemple.com", gscProperty: "https://www.exemple.com/" }).gscProperty).toBe("https://www.exemple.com/");
  });
});

describe("sitePatchSchema", () => {
  it("clé absente = ne pas toucher ; « » ou null = effacer", () => {
    expect(sitePatchSchema.parse({})).toEqual({});
    const out = sitePatchSchema.parse({ city: "", gscProperty: null, ga4PropertyId: " ", umamiWebsiteId: "", folderId: null, scopeValue: "" });
    expect(out).toEqual({ city: null, gscProperty: null, ga4PropertyId: null, umamiWebsiteId: null, folderId: null, scopeValue: null });
    expect("name" in out).toBe(false);
  });

  it("normalise sans résoudre la portée", () => {
    expect(sitePatchSchema.parse({ ga4PropertyId: "properties/5555", country: "CI", name: " Neuf ", scope: "URL", domain: " Exemple.com " })).toEqual({
      ga4PropertyId: "5555",
      country: "ci",
      name: "Neuf",
      scope: "URL",
      domain: "Exemple.com",
    });
  });

  it("le nom vide n'est pas permis ; pays et langue vides sont ignorés", () => {
    expect(firstIssue(sitePatchSchema.safeParse({ name: "" }))?.message).toBe("Le nom du site ne peut pas être vide.");
    expect(firstIssue(sitePatchSchema.safeParse({ name: "   " }))?.message).toBe("Le nom du site ne peut pas être vide.");
    expect(sitePatchSchema.parse({ country: "", language: null })).toEqual({});
  });

  it("domaine invalide refusé", () => {
    expect(firstIssue(sitePatchSchema.safeParse({ domain: "zzz" }))?.message).toBe("Le domaine est invalide (ex. exemple.com).");
    expect(firstIssue(sitePatchSchema.safeParse({ domain: "" }))?.message).toBe("Le domaine est invalide (ex. exemple.com).");
  });
});

describe("concurrents, dossiers, archivage", () => {
  it("concurrent : domaine normalisé, nom facultatif", () => {
    expect(competitorCreateSchema.parse({ domain: "https://www.Concurrent.com/x", name: " Rival " })).toEqual({ domain: "concurrent.com", name: "Rival" });
    expect(competitorCreateSchema.parse({ domain: "concurrent.com", name: "" })).toEqual({ domain: "concurrent.com", name: null });
    expect(firstIssue(competitorCreateSchema.safeParse({ domain: "rien" }))?.message).toBe("Le domaine du concurrent est invalide.");
    expect(firstIssue(competitorCreateSchema.safeParse({ domain: "a.com", name: "x".repeat(81) }))?.message).toMatch(/trop long/);
  });

  it("dossier : nom rogné de 1 à 60 caractères", () => {
    expect(folderNameSchema.parse({ name: "  Clients " })).toEqual({ name: "Clients" });
    expect(firstIssue(folderNameSchema.safeParse({ name: "  " }))?.message).toBe("Donnez un nom au dossier.");
    expect(folderNameSchema.safeParse({ name: "x".repeat(61) }).success).toBe(false);
  });

  it("ordre des dossiers et archivage", () => {
    expect(folderOrderSchema.parse({ ids: ["a", "b"] })).toEqual({ ids: ["a", "b"] });
    expect(folderOrderSchema.safeParse({ ids: [""] }).success).toBe(false);
    expect(folderOrderSchema.safeParse({ ids: Array.from({ length: 501 }, (_, i) => String(i + 1)) }).success).toBe(false);
    expect(archiveSchema.parse({ archived: true })).toEqual({ archived: true });
    expect(archiveSchema.safeParse({ archived: "oui" }).success).toBe(false);
  });
});
