import { describe, expect, it } from "vitest";
import { EMPTY_SITE_FORM } from "@/lib/seo/sites-types";
import type { SiteDto, UmamiImportResult } from "@/lib/seo/sites-types";
import {
  buildCreateBody,
  buildPatchBody,
  duplicateDomainQuestion,
  duplicateDomainSiteName,
  withDuplicateConfirmation,
  canAddCompetitor,
  checkSiteForm,
  competitorCounter,
  COUNTRY_OPTIONS,
  GENERAL_KEYS,
  guessErrorField,
  isDeleteConfirmed,
  LANGUAGE_OPTIONS,
  normalizeCode,
  siteToFormValues,
  suggestGscProperty,
  suggestUmamiWebsite,
  summarizeImport,
} from "./site-form-logic";

const site: SiteDto = {
  id: "s1",
  name: "Exemple",
  domain: "exemple.com",
  scope: "SUBFOLDER",
  scopeValue: "/blog",
  country: "sn",
  language: "fr",
  city: null,
  gscProperty: "sc-domain:exemple.com",
  ga4PropertyId: null,
  umamiWebsiteId: null,
  folderId: null,
  archived: false,
  archivedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const imp = (over: Partial<UmamiImportResult>): UmamiImportResult => ({
  configured: true,
  created: [],
  existing: 0,
  linked: [],
  skipped: [],
  redirectSiteId: null,
  ...over,
});

describe("valeurs initiales", () => {
  it("pays ci et langue fr par défaut", () => {
    expect(EMPTY_SITE_FORM.country).toBe("ci");
    expect(EMPTY_SITE_FORM.language).toBe("fr");
  });
  it("convertit un SiteDto en valeurs de formulaire (null → chaîne vide)", () => {
    const v = siteToFormValues(site);
    expect(v).toMatchObject({ name: "Exemple", scope: "SUBFOLDER", scopeValue: "/blog", country: "sn", city: "", ga4PropertyId: "", folderId: "" });
    expect(v.gscProperty).toBe("sc-domain:exemple.com");
  });
});

describe("listes de pays et de langues", () => {
  it("contient les pays demandés", () => {
    const codes = COUNTRY_OPTIONS.map((c) => c.value);
    for (const c of ["ci", "sn", "ml", "bf", "cm", "ga", "tg", "bj", "gn", "ne", "cd", "fr", "be", "ca", "ma", "dz", "tn"]) expect(codes).toContain(c);
    expect(new Set(codes).size).toBe(codes.length);
  });
  it("contient fr, en, pt, ar, es", () => {
    expect(LANGUAGE_OPTIONS.map((l) => l.value)).toEqual(["fr", "en", "pt", "ar", "es"]);
  });
  it("normalise un code ISO", () => {
    expect(normalizeCode(" GH ")).toBe("gh");
    expect(normalizeCode("gha")).toBe("");
    expect(normalizeCode("1a")).toBe("");
  });
});

describe("corps PATCH", () => {
  const initial = siteToFormValues(site);
  it("ne contient que les champs modifiés", () => {
    expect(buildPatchBody(initial, { ...initial, name: "Nouveau", city: " Dakar " }, GENERAL_KEYS)).toEqual({ name: "Nouveau", city: "Dakar" });
  });
  it("est vide si rien n'a changé (espaces de bord ignorés)", () => {
    expect(buildPatchBody(initial, { ...initial, name: " Exemple " })).toEqual({});
  });
  it("envoie une chaîne vide pour un champ facultatif vidé", () => {
    expect(buildPatchBody(initial, { ...initial, gscProperty: "" })).toEqual({ gscProperty: "" });
  });
  it("respecte la liste de champs demandée", () => {
    expect(buildPatchBody(initial, { ...initial, name: "X", gscProperty: "" }, ["gscProperty"])).toEqual({ gscProperty: "" });
  });
});

describe("corps de création et contrôles", () => {
  it("nettoie les valeurs et vide scopeValue pour une portée sans valeur", () => {
    const body = buildCreateBody({ ...EMPTY_SITE_FORM, domain: " exemple.com ", scopeValue: "/x" });
    expect(body.domain).toBe("exemple.com");
    expect(body.scopeValue).toBe("");
  });
  it("exige le domaine", () => {
    expect(checkSiteForm(EMPTY_SITE_FORM)?.field).toBe("domain");
  });
  it("exige la valeur de portée pour sous-dossier et URL", () => {
    expect(checkSiteForm({ ...EMPTY_SITE_FORM, domain: "a.com", scope: "SUBFOLDER" })?.field).toBe("scopeValue");
    expect(checkSiteForm({ ...EMPTY_SITE_FORM, domain: "a.com", scope: "URL", scopeValue: "https://a.com/x" })).toBeNull();
  });
  it("refuse un code pays invalide", () => {
    expect(checkSiteForm({ ...EMPTY_SITE_FORM, domain: "a.com", country: "ivoire" })?.field).toBe("country");
  });
});

describe("suggestions de sources", () => {
  const props = [
    { siteUrl: "https://www.exemple.com/", permissionLevel: "siteOwner" },
    { siteUrl: "sc-domain:exemple.com", permissionLevel: "siteFullUser" },
    { siteUrl: "sc-domain:autre.com", permissionLevel: null },
  ];
  it("suggère la propriété de domaine correspondante", () => {
    expect(suggestGscProperty(props, "https://www.Exemple.com/blog")).toBe("sc-domain:exemple.com");
  });
  it("ne suggère rien sans correspondance ou sans domaine", () => {
    expect(suggestGscProperty(props, "inconnu.org")).toBeNull();
    expect(suggestGscProperty(props, "")).toBeNull();
  });
  it("suggère un site Umami libre de même domaine", () => {
    const ws = [
      { id: "u1", name: "A", domain: "exemple.com", linkedSiteId: "autre" },
      { id: "u2", name: "B", domain: "www.exemple.com", linkedSiteId: null },
    ];
    expect(suggestUmamiWebsite(ws, "exemple.com")?.id).toBe("u2");
    expect(suggestUmamiWebsite(ws, "exemple.com", "autre")?.id).toBe("u1");
  });
});

describe("résumé de l'import Umami", () => {
  it("non configuré", () => {
    expect(summarizeImport(imp({ configured: false })).message).toBe("Umami n'est pas configuré.");
  });
  it("Umami vide", () => {
    expect(summarizeImport(imp({})).message).toBe("Aucun site trouvé dans Umami.");
  });
  it("tout déjà importé", () => {
    expect(summarizeImport(imp({ existing: 4 })).message).toBe("Tous vos sites Umami sont déjà importés.");
  });
  it("importés et déjà présents", () => {
    const created = [site, site, site];
    expect(summarizeImport(imp({ created, existing: 2 })).message).toBe("3 sites importés, 2 déjà présents.");
  });
  it("singulier, rattachés et ignorés", () => {
    const r = summarizeImport(imp({ created: [site], linked: [site, site], existing: 1, skipped: ["x"] }));
    expect(r.message).toBe("1 site importé, 2 sites existants rattachés à Umami, 1 déjà présent, 1 ignoré (domaine absent ou inutilisable).");
    expect(r.tone).toBe("success");
  });
  it("seulement des ignorés : avertissement", () => {
    expect(summarizeImport(imp({ skipped: ["x", "y"] })).tone).toBe("warning");
  });
});

describe("concurrents et suppression", () => {
  it("compteur et plafond de 10", () => {
    expect(competitorCounter(3)).toBe("3 / 10");
    expect(canAddCompetitor(9)).toBe(true);
    expect(canAddCompetitor(10)).toBe(false);
  });
  it("confirmation par retape du domaine", () => {
    expect(isDeleteConfirmed("Exemple.com ", "exemple.com")).toBe(true);
    expect(isDeleteConfirmed("www.exemple.com", "exemple.com")).toBe(true);
    expect(isDeleteConfirmed("exemple", "exemple.com")).toBe(false);
    expect(isDeleteConfirmed("", "")).toBe(false);
  });
});

describe("champ visé par une erreur serveur", () => {
  it("reconnaît les cas évidents", () => {
    expect(guessErrorField("Ce domaine est invalide.")).toBe("domain");
    expect(guessErrorField("Ce site Umami est déjà lié à un autre site.")).toBe("umamiWebsiteId");
    expect(guessErrorField("La propriété Search Console est trop longue.")).toBe("gscProperty");
    expect(guessErrorField("Erreur 500")).toBeNull();
  });
});

describe("domaine déjà suivi", () => {
  const conflict = { status: 409, errorCode: "duplicate_domain", body: { existingSite: { name: "EcoleDigitale" } } };

  it("reconnaît le 409 dédié et donne le nom du site existant", () => {
    expect(duplicateDomainSiteName(conflict)).toBe("EcoleDigitale");
    expect(duplicateDomainQuestion("EcoleDigitale")).toBe("Ce domaine est déjà suivi par le site « EcoleDigitale ». Créer quand même ?");
  });

  it("ignore les autres erreurs", () => {
    expect(duplicateDomainSiteName({ ...conflict, errorCode: "autre" })).toBeNull();
    expect(duplicateDomainSiteName({ ...conflict, status: 400 })).toBeNull();
    expect(duplicateDomainSiteName(new Error("x"))).toBeNull();
  });

  it("renvoie la demande avec la confirmation", () => {
    expect(withDuplicateConfirmation(buildCreateBody({ ...EMPTY_SITE_FORM, domain: "a.com" }))).toMatchObject({ domain: "a.com", confirmDuplicateDomain: true });
  });
});
