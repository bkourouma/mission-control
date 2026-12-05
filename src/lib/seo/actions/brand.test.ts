import { describe, expect, it } from "vitest";
import { brandForms, isBrandQuery } from "./brand";

const site = { name: "École Digitale", domain: "ecoledigitale.net" };

describe("brandForms", () => {
  it("nom, domaine entier et domaine sans extension", () => {
    expect(brandForms(site).sort()).toEqual(["ecoledigitale", "ecoledigitalenet"]);
  });
  it("sous-domaine, extension à deux niveaux, www et schéma", () => {
    expect(brandForms({ name: "", domain: "https://www.blog.ecole-digitale.co.ci/page" })).toEqual(expect.arrayContaining(["ecoledigitale"]));
    expect(brandForms({ name: "", domain: "blog.exemple.com" })).not.toContain("blog");
  });
  it("une marque de moins de 4 caractères ne sert pas de repère", () => {
    expect(brandForms({ name: "ABC" })).toEqual([]);
    expect(isBrandQuery("abc", { name: "ABC" })).toBe(false);
  });
});

describe("isBrandQuery", () => {
  it.each(["ecole digitale", "ecoledigitale", "École Digitale", "ecole-digitale", "ECOLE   DIGITALE", "ecoledigitale.net", "www.ecoledigitale.net", "école digitale site officiel", "avis ecole digitale", "ecole digitale connexion"])(
    "« %s » est une requête de marque",
    (q) => {
      expect(isBrandQuery(q, site)).toBe(true);
    },
  );
  it("domaine à tiret : variantes avec ou sans tiret", () => {
    const s = { name: "Clinique Pro", domain: "clinique-pro.ci" };
    for (const q of ["clinique pro", "cliniquepro", "clinique-pro", "clinique-pro.ci"]) expect(isBrandQuery(q, s)).toBe(true);
  });
  it.each(["formation cm1 abidjan", "ecole primaire digitale", "ecole", "digitale", "cours en ligne", ""])("« %s » n'est pas une requête de marque", (q) => {
    expect(isBrandQuery(q, site)).toBe(false);
  });
  it("sans nom ni domaine : jamais de marque", () => {
    expect(isBrandQuery("ecole digitale", {})).toBe(false);
  });
});
