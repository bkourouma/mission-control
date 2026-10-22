import { describe, expect, it } from "vitest";
import type { CrawlSite } from "./crawl-types";
import { compileUrlRules, createScopeMatcher, createUrlNormalizer } from "./crawl-url";

const site = (scope: CrawlSite["scope"], scopeValue = ""): CrawlSite => ({ id: "s1", domain: "exemple.com", scope, scopeValue });

describe("createScopeMatcher", () => {
  it("DOMAIN : tout le domaine, avec ou sans www, hors autres hôtes", () => {
    const m = createScopeMatcher(site("DOMAIN"));
    expect(m.startUrl).toBe("https://exemple.com/");
    expect(m.originUrl).toBe("https://exemple.com/");
    expect(m.inScope("https://exemple.com/a")).toBe(true);
    expect(m.inScope("http://www.exemple.com/a?x=1")).toBe(true);
    expect(m.inScope("https://autre.com/a")).toBe(false);
    expect(m.inScope("https://blog.exemple.com/a")).toBe(false);
    expect(m.inDomain("https://WWW.exemple.com/")).toBe(true);
    expect(m.inDomain("ftp://exemple.com/")).toBe(false);
    expect(m.inDomain("pas une url")).toBe(false);
  });

  it("SUBDOMAIN : même logique que DOMAIN", () => {
    const m = createScopeMatcher({ id: "s", domain: "blog.exemple.com", scope: "SUBDOMAIN", scopeValue: "blog.exemple.com" });
    expect(m.startUrl).toBe("https://blog.exemple.com/");
    expect(m.inScope("https://blog.exemple.com/x")).toBe(true);
    expect(m.inScope("https://exemple.com/x")).toBe(false);
  });

  it("SUBFOLDER : le dossier et ses pages, pas /blogger, casse respectée, variantes http/https et www", () => {
    const m = createScopeMatcher(site("SUBFOLDER", "exemple.com/blog"));
    expect(m.startUrl).toBe("https://exemple.com/blog");
    expect(m.inScope("https://exemple.com/blog")).toBe(true);
    expect(m.inScope("https://exemple.com/blog/")).toBe(true);
    expect(m.inScope("https://exemple.com/blog/article")).toBe(true);
    expect(m.inScope("http://www.exemple.com/blog/article?x=1")).toBe(true);
    expect(m.inScope("https://exemple.com/blogger")).toBe(false);
    expect(m.inScope("https://exemple.com/Blog/article")).toBe(false);
    expect(m.inScope("https://exemple.com/")).toBe(false);
    expect(m.inScope("https://autre.com/blog/article")).toBe(false);
  });

  it("URL : cette page seule", () => {
    const m = createScopeMatcher(site("URL", "https://exemple.com/produit"));
    expect(m.startUrl).toBe("https://exemple.com/produit");
    expect(m.inScope("https://exemple.com/produit")).toBe(true);
    expect(m.inScope("https://exemple.com/produit/")).toBe(true);
    expect(m.inScope("http://www.exemple.com/produit")).toBe(true);
    expect(m.inScope("https://exemple.com/produit/autre")).toBe(false);
    expect(m.inScope("https://exemple.com/Produit")).toBe(false);
  });

  it("portée inexploitable : retombe sur le domaine entier", () => {
    const m = createScopeMatcher(site("SUBFOLDER", ""));
    expect(m.inScope("https://exemple.com/n-importe-quoi")).toBe(true);
    expect(m.startUrl).toBe("https://exemple.com/");
  });
});

describe("createUrlNormalizer", () => {
  const norm = createUrlNormalizer({ stripParams: ["fbclid", "utm_*", "SESSIONID"] });

  it("retire le fragment, garde www et la casse du chemin", () => {
    expect(norm("https://www.Exemple.com/Page/#haut")).toBe("https://www.exemple.com/Page/");
  });
  it("chemin vide devient /, port par défaut retiré, point final retiré", () => {
    expect(norm("https://exemple.com")).toBe("https://exemple.com/");
    expect(norm("https://exemple.com:443/a")).toBe("https://exemple.com/a");
    expect(norm("http://exemple.com:80/a")).toBe("http://exemple.com/a");
    expect(norm("https://exemple.com:8443/a")).toBe("https://exemple.com:8443/a");
    expect(norm("https://exemple.com./a")).toBe("https://exemple.com/a");
  });
  it("supprime les paramètres listés, garde l'ordre des autres, retire le ? orphelin", () => {
    expect(norm("https://exemple.com/a?b=1&utm_source=x&c=2&FBCLID=z&utm_medium=m")).toBe("https://exemple.com/a?b=1&c=2");
    expect(norm("https://exemple.com/a?utm_source=x&sessionid=1")).toBe("https://exemple.com/a");
    expect(norm("https://exemple.com/a?")).toBe("https://exemple.com/a");
    expect(norm("https://exemple.com/a?utmx=1")).toBe("https://exemple.com/a?utmx=1");
  });
  it("résout les adresses relatives", () => {
    expect(norm("../b?x=1", "https://exemple.com/a/c/d")).toBe("https://exemple.com/a/b?x=1");
    expect(norm("/z", "https://exemple.com/a")).toBe("https://exemple.com/z");
    expect(norm("//cdn.exemple.com/x.js", "https://exemple.com/a")).toBe("https://cdn.exemple.com/x.js");
  });
  it("refuse les schémas non http(s), les identifiants et l'illisible", () => {
    expect(norm("javascript:void(0)")).toBeNull();
    expect(norm("mailto:a@b.fr")).toBeNull();
    expect(norm("tel:+33123456789")).toBeNull();
    expect(norm("https://user:pass@exemple.com/")).toBeNull();
    expect(norm("https://user@exemple.com/")).toBeNull();
    expect(norm("/relatif-sans-base")).toBeNull();
  });
  it("refuse au-delà de 2000 caractères", () => {
    expect(norm(`https://exemple.com/${"a".repeat(2000)}`)).toBeNull();
    expect(norm(`https://exemple.com/${"a".repeat(1900)}`)).not.toBeNull();
  });
});

describe("compileUrlRules", () => {
  const u = (p: string) => `https://exemple.com${p}`;

  it("sans règle, tout passe", () => {
    expect(compileUrlRules([], [])(u("/a"))).toBe(true);
    expect(compileUrlRules(["", "  "], [""])(u("/a"))).toBe(true);
  });
  it("inclusion : préfixe ancré au début", () => {
    const ok = compileUrlRules(["/blog/"], []);
    expect(ok(u("/blog/article"))).toBe(true);
    expect(ok(u("/autre/blog/x"))).toBe(false);
    expect(ok(u("/Blog/article"))).toBe(false);
  });
  it("au moins un motif d'inclusion suffit", () => {
    const ok = compileUrlRules(["/blog/", "/produits/"], []);
    expect(ok(u("/produits/x"))).toBe(true);
    expect(ok(u("/contact"))).toBe(false);
  });
  it("exclusion, avec * et $", () => {
    const ok = compileUrlRules([], ["/admin", "/*.pdf$", "/*?session="]);
    expect(ok(u("/admin/users"))).toBe(false);
    expect(ok(u("/docs/a.pdf"))).toBe(false);
    expect(ok(u("/docs/a.pdf?v=2"))).toBe(true);
    expect(ok(u("/page?session=abc"))).toBe(false);
    expect(ok(u("/page?x=1&session=abc"))).toBe(true); // « /*?session= » exige « ?session= »
    expect(ok(u("/page"))).toBe(true);
  });
  it("$ ancre la fin et les caractères spéciaux sont littéraux", () => {
    const ok = compileUrlRules(["/a.b$"], []);
    expect(ok(u("/a.b"))).toBe(true);
    expect(ok(u("/axb"))).toBe(false);
    expect(ok(u("/a.b/c"))).toBe(false);
  });
  it("l'exclusion l'emporte sur l'inclusion", () => {
    const ok = compileUrlRules(["/blog/"], ["/blog/brouillons/"]);
    expect(ok(u("/blog/article"))).toBe(true);
    expect(ok(u("/blog/brouillons/x"))).toBe(false);
  });
  it("compare le chemin et les paramètres, pas l'hôte", () => {
    const ok = compileUrlRules([], ["/exemple.com"]);
    expect(ok(u("/a"))).toBe(true);
    expect(compileUrlRules(["/a?x=1"], [])(u("/a?x=1&y=2"))).toBe(true);
  });

  it("préfixe, joker au milieu, ancre et jokers consécutifs", () => {
    expect(compileUrlRules(["/blog/"], [])(u("/blog/x"))).toBe(true);
    expect(compileUrlRules(["/a*c"], [])(u("/abxc/d"))).toBe(true);
    expect(compileUrlRules(["/a**c$"], [])(u("/abc"))).toBe(true);
    expect(compileUrlRules(["/a**c$"], [])(u("/abc/d"))).toBe(false);
  });

  describe("motifs pathologiques (temps linéaire)", () => {
    const longA = "a".repeat(2000);
    const cases: { name: string; pattern: string; path: string }[] = [
      { name: "/*a*a*a*a*b$ sur 1 500 « a »", pattern: "/*a*a*a*a*b$", path: `/${"a".repeat(1500)}` },
      { name: "*a*a*a*a*a*a*a*a*b sur 2 000 « a »", pattern: "*a*a*a*a*a*a*a*a*b", path: `/${longA}` },
      { name: "200 « * » puis b$", pattern: `/${"*".repeat(200)}b$`, path: `/${longA}` },
      { name: "200 « * » seuls sur 2 000 « a »", pattern: "*".repeat(200), path: `/${longA}` },
      { name: "alternance a* sur 2 000 « a »", pattern: `/${"a*".repeat(200)}b$`, path: `/${longA}` },
    ];
    it.each(cases)("$name en moins de 50 ms", ({ pattern, path }) => {
      const url = u(path);
      const t0 = performance.now();
      const inc = compileUrlRules([pattern], [])(url);
      const exc = compileUrlRules([], [pattern])(url);
      const elapsed = performance.now() - t0;
      expect(elapsed).toBeLessThan(50);
      expect(inc).toBe(!exc);
    });
  });
});
