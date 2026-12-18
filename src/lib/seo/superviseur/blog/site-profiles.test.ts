import { describe, expect, it } from "vitest";
import { domainAliasesFor, findBlogProfile, normalizeDomain, resolveBlogProfile, SITE_BLOG_PROFILES } from "./site-profiles";

describe("site-profiles", () => {
  it("contient les 5 profils de blog des sites de l'écosystème", () => {
    expect(SITE_BLOG_PROFILES).toHaveLength(5);
    const ids = SITE_BLOG_PROFILES.map((p) => p.id);
    expect(ids).toContain("alliance-consultants");
    expect(ids).toContain("cliniquepro");
    expect(ids).toContain("ecoledigitale");
    expect(ids).toContain("immotopia");
    expect(ids).toContain("immo-annonces");
  });

  it("normalise correctement les URLs et domaines", () => {
    expect(normalizeDomain("https://cliniquepro-web.allianceconsultants.net/")).toBe("cliniquepro-web.allianceconsultants.net");
    expect(normalizeDomain("http://WWW.AllianceConsultants.NET/a-propos")).toBe("allianceconsultants.net");
    expect(normalizeDomain("immotopia.cloud:3000/")).toBe("immotopia.cloud");
  });

  it("résout Alliance Consultants et cible son dépôt Next.js avec son offre logicielle/GED", () => {
    const p = resolveBlogProfile("allianceconsultants.net", "Alliance Consultants");
    expect(p.id).toBe("alliance-consultants");
    expect(p.repoFullName).toBe("bkourouma/allianceconsultants_net");
    expect(p.formatKind).toBe("CODE_LIB");
    expect(p.targetFilePath).toBe("src/lib/blog.ts");
    expect(p.publishMode).toBe("ADMIN_DB");
    expect(p.theme).toContain("GED");
    expect(p.theme).not.toContain("SYSCOHADA");
  });

  it("résout CliniquePro sur son sous-domaine réel SANS contamination par Alliance", () => {
    const p = resolveBlogProfile("cliniquepro-web.allianceconsultants.net", "CliniquePro");
    expect(p.id).toBe("cliniquepro");
    expect(p.repoFullName).toBe("bkourouma/cliniquepro_web_v2");
    expect(p.formatKind).toBe("CODE_LIB");
    // Pas de blog dans le dépôt : ses articles sont les guides (/guides/<slug>).
    expect(p.targetFilePath).toBe("src/lib/guides.ts");
    expect(p.routePrefix).toBe("/guides");
    expect(p.theme).toContain("médical");
  });

  it("résout CliniquePro et EcoleDigitale sur leurs domaines .cloud", () => {
    expect(resolveBlogProfile("cliniquepro.cloud", "CliniquePro").id).toBe("cliniquepro");
    expect(resolveBlogProfile("https://ecoledigitale.cloud/", "EcoleDigitale").id).toBe("ecoledigitale");
  });

  it("résout EcoleDigitale sur son sous-domaine réel et configure son format MDX", () => {
    const p = resolveBlogProfile("ecoledigitale.allianceconsultants.net", "EcoleDigitale");
    expect(p.id).toBe("ecoledigitale");
    expect(p.repoFullName).toBe("bkourouma/ecoledigitale_web");
    expect(p.formatKind).toBe("MDX");
    expect(p.targetFilePath).toBe("content/ressources/blog/{slug}.mdx");
    expect(p.theme).toContain("scolaire");
    expect(p.theme).not.toContain("SYSCOHADA");
  });

  it("résout CliniquePro et EcoleDigitale sur leur nouveau domaine .cloud, l'ancien sous-domaine restant un alias", () => {
    expect(resolveBlogProfile("cliniquepro.cloud", "CliniquePro").id).toBe("cliniquepro");
    expect(resolveBlogProfile("https://www.cliniquepro.cloud/guides", "CliniquePro").repoFullName).toBe("bkourouma/cliniquepro_web_v2");
    expect(resolveBlogProfile("ecoledigitale.cloud", "EcoleDigitale").id).toBe("ecoledigitale");
    expect(resolveBlogProfile("ecoledigitale.cloud", "EcoleDigitale").repoFullName).toBe("bkourouma/ecoledigitale_web");
    // Le nouveau domaine et l'ancien désignent le même site, dans les deux sens.
    expect(domainAliasesFor("cliniquepro.cloud")).toContain("cliniquepro-web.allianceconsultants.net");
    expect(domainAliasesFor("cliniquepro-web.allianceconsultants.net")).toContain("cliniquepro.cloud");
    expect(domainAliasesFor("ecoledigitale.cloud")).toContain("ecoledigitale.allianceconsultants.net");
    expect(domainAliasesFor("ecoledigitale.allianceconsultants.net")).toContain("ecoledigitale.cloud");
    // Toujours aucune correspondance large : un domaine qui ressemble ne reçoit pas le profil.
    expect(findBlogProfile("cliniquepro.cloud.evil.com", "CliniquePro")).toBeNull();
    expect(findBlogProfile("app.ecoledigitale.cloud", "EcoleDigitale")).toBeNull();
    expect(findBlogProfile("ecoledigitale.cloudy.net", "EcoleDigitale")).toBeNull();
  });

  it("résout ImmoTopia et cible son dépôt Next.js", () => {
    const p = resolveBlogProfile("immotopia.cloud", "ImmoTopia");
    expect(p.id).toBe("immotopia");
    expect(p.repoFullName).toBe("bkourouma/immotopia_website_v2");
    expect(p.formatKind).toBe("CODE_LIB");
    expect(p.targetFilePath).toBe("src/lib/blog.ts");
    expect(p.theme).toContain("gestion locative");
  });

  it("résout ImmoAnnonces : blog MDX du dépôt annoncesweb sous /blog, sans contamination par ImmoTopia", () => {
    const p = resolveBlogProfile("immo-annonces.fr", "ImmoAnnonces");
    expect(p.id).toBe("immo-annonces");
    expect(p.repoFullName).toBe("bkourouma/annoncesweb");
    expect(p.formatKind).toBe("MDX");
    expect(p.targetFilePath).toBe("frontend/content/blog/{slug}.mdx");
    expect(p.routePrefix).toBe("/blog");
    expect(p.isGeneric).toBe(false);
    expect(findBlogProfile("www.immo-annonces.fr", "x")?.id).toBe("immo-annonces");
    expect(findBlogProfile("immotopia.cloud", "ImmoTopia")?.id).toBe("immotopia");
    expect(findBlogProfile("immo-annonces.fr.evil.com", "ImmoAnnonces")).toBeNull();
  });

  it("génère un profil de repli générique NON publiable (sans repo) pour un site inconnu", () => {
    const p = resolveBlogProfile("autre-site.com", "Autre Site");
    expect(p.id).toBe("unconfigured-autre-site.com");
    expect(p.name).toBe("Autre Site");
    expect(p.isGeneric).toBe(true);
    expect(p.repoFullName).toBe("");
  });

  it("refuse toute correspondance large par sous-chaîne pour un domaine inconnu (ex: cliniquepro.example)", () => {
    // Cas critique soulevé par la revue : cliniquepro.example ne doit JAMAIS recevoir le profil CliniquePro
    const found = findBlogProfile("cliniquepro.example", "CliniquePro");
    expect(found).toBeNull();

    const resolved = resolveBlogProfile("cliniquepro.example", "CliniquePro");
    expect(resolved.isGeneric).toBe(true);
    expect(resolved.repoFullName).toBe("");
    expect(resolved.codeInstruction).toContain("Profil à configurer");
  });

  it("rejette les domaines inconnus contenant une marque officielle (typosquattage ou faux positifs)", () => {
    expect(findBlogProfile("fake-immotopia.cloud", "ImmoTopia")).toBeNull();
    expect(findBlogProfile("ecoledigitale.online", "EcoleDigitale")).toBeNull();
    expect(findBlogProfile("allianceconsultants.net.evil.com", "Alliance Consultants")).toBeNull();
  });

  it("en cas de conflit entre nom et domaine, le domaine fait foi et refuse le profil si non approuvé", () => {
    // Un site configuré avec le nom d'un produit mais un domaine tiers
    expect(findBlogProfile("mon-blog-sante.ci", "CliniquePro")).toBeNull();
    const resolved = resolveBlogProfile("mon-blog-sante.ci", "CliniquePro");
    expect(resolved.isGeneric).toBe(true);
    expect(resolved.repoFullName).toBe("");
  });

  it("n'alimente plus la veille d'actualité d'EcoleDigitale ni de CliniquePro (actualités hors sujet, site sorti de l'index)", () => {
    expect(resolveBlogProfile("ecoledigitale.allianceconsultants.net", "EcoleDigitale").newsQueries).toEqual([]);
    expect(resolveBlogProfile("cliniquepro-web.allianceconsultants.net", "CliniquePro").newsQueries).toEqual([]);
    // les autres sites gardent leur veille
    expect(resolveBlogProfile("immotopia.cloud", "ImmoTopia").newsQueries.length).toBeGreaterThan(0);
  });
});
