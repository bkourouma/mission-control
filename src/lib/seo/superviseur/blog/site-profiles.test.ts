import { describe, expect, it } from "vitest";
import { resolveBlogProfile, SITE_BLOG_PROFILES } from "./site-profiles";

describe("site-profiles", () => {
  it("contient les 4 profils de blog des sites de l'écosystème", () => {
    expect(SITE_BLOG_PROFILES).toHaveLength(4);
    const ids = SITE_BLOG_PROFILES.map((p) => p.id);
    expect(ids).toContain("alliance-consultants");
    expect(ids).toContain("cliniquepro");
    expect(ids).toContain("ecoledigitale");
    expect(ids).toContain("immotopia");
  });

  it("résout Alliance Consultants et cible son dépôt Next.js", () => {
    const p = resolveBlogProfile("allianceconsultants.net", "Alliance Consultants");
    expect(p.id).toBe("alliance-consultants");
    expect(p.repoFullName).toBe("bkourouma/allianceconsultants_net");
    expect(p.formatKind).toBe("CODE_LIB");
    expect(p.targetFilePath).toBe("src/lib/blog.ts");
    expect(p.newsQueries.length).toBeGreaterThan(0);
  });

  it("résout CliniquePro et cible son dépôt Next.js", () => {
    const p = resolveBlogProfile("cliniquepro.ci", "CliniquePro");
    expect(p.id).toBe("cliniquepro");
    expect(p.repoFullName).toBe("bkourouma/cliniquepro_web_v2");
    expect(p.formatKind).toBe("CODE_LIB");
    expect(p.targetFilePath).toBe("src/lib/blog.ts");
  });

  it("résout EcoleDigitale et configure son format MDX", () => {
    const p = resolveBlogProfile("ecoledigitale.ci", "EcoleDigitale");
    expect(p.id).toBe("ecoledigitale");
    expect(p.repoFullName).toBe("bkourouma/ecoledigitale_web");
    expect(p.formatKind).toBe("MDX");
    expect(p.targetFilePath).toBe("content/ressources/blog/{slug}.mdx");
  });

  it("résout ImmoTopia et cible son dépôt Next.js", () => {
    const p = resolveBlogProfile("immotopia.cloud", "ImmoTopia");
    expect(p.id).toBe("immotopia");
    expect(p.repoFullName).toBe("bkourouma/immotopia_website_v2");
    expect(p.formatKind).toBe("CODE_LIB");
    expect(p.targetFilePath).toBe("src/lib/blog.ts");
  });

  it("génère un profil de repli cohérent pour un site inconnu", () => {
    const p = resolveBlogProfile("autre-site.com", "Autre Site");
    expect(p.id).toBe("site-autre-site.com");
    expect(p.name).toBe("Autre Site");
    expect(p.defaultKeywords.length).toBeGreaterThan(0);
  });
});
