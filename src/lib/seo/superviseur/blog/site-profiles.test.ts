import { describe, expect, it } from "vitest";
import { normalizeDomain, resolveBlogProfile, SITE_BLOG_PROFILES } from "./site-profiles";

describe("site-profiles", () => {
  it("contient les 4 profils de blog des sites de l'écosystème", () => {
    expect(SITE_BLOG_PROFILES).toHaveLength(4);
    const ids = SITE_BLOG_PROFILES.map((p) => p.id);
    expect(ids).toContain("alliance-consultants");
    expect(ids).toContain("cliniquepro");
    expect(ids).toContain("ecoledigitale");
    expect(ids).toContain("immotopia");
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
    expect(p.theme).toContain("GED");
    expect(p.theme).not.toContain("SYSCOHADA");
  });

  it("résout CliniquePro sur son sous-domaine réel SANS contamination par Alliance", () => {
    const p = resolveBlogProfile("cliniquepro-web.allianceconsultants.net", "CliniquePro");
    expect(p.id).toBe("cliniquepro");
    expect(p.repoFullName).toBe("bkourouma/cliniquepro_web_v2");
    expect(p.formatKind).toBe("CODE_LIB");
    expect(p.targetFilePath).toBe("src/lib/blog.ts");
    expect(p.theme).toContain("médical");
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

  it("résout ImmoTopia et cible son dépôt Next.js", () => {
    const p = resolveBlogProfile("immotopia.cloud", "ImmoTopia");
    expect(p.id).toBe("immotopia");
    expect(p.repoFullName).toBe("bkourouma/immotopia_website_v2");
    expect(p.formatKind).toBe("CODE_LIB");
    expect(p.targetFilePath).toBe("src/lib/blog.ts");
    expect(p.theme).toContain("gestion locative");
  });

  it("génère un profil de repli générique NON publiable (sans repo) pour un site inconnu", () => {
    const p = resolveBlogProfile("autre-site.com", "Autre Site");
    expect(p.id).toBe("site-autre-site.com");
    expect(p.name).toBe("Autre Site");
    expect(p.isGeneric).toBe(true);
    expect(p.repoFullName).toBe("");
  });
});
