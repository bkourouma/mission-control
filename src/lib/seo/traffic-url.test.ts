import { describe, expect, it } from "vitest";
import { isNotSetPage, normalizePageKey, pageDisplayPath } from "@/lib/seo/traffic-url";

describe("normalizePageKey", () => {
  const cas: Array<[string, string, string]> = [
    // [intitulé, entrée, clé attendue]
    ["URL complète avec paramètres et fragment", "https://www.exemple.com/Tarifs/?utm_source=x#haut", "/tarifs"],
    ["http sans www", "http://exemple.com/tarifs", "/tarifs"],
    ["https avec www", "https://www.exemple.com/tarifs", "/tarifs"],
    ["port explicite", "https://exemple.com:8443/tarifs?a=1", "/tarifs"],
    ["identifiants dans l'URL", "https://user:mdp@exemple.com/tarifs", "/tarifs"],
    ["barre finale", "/tarifs/", "/tarifs"],
    ["plusieurs barres finales", "/tarifs///", "/tarifs"],
    ["chemin GA4 simple", "/tarifs", "/tarifs"],
    ["chemin GA4 avec paramètres", "/tarifs?utm_medium=organic", "/tarifs"],
    ["fragment seul", "/tarifs#prix", "/tarifs"],
    ["casse", "/Tarifs/Offre-PRO", "/tarifs/offre-pro"],
    ["accent encodé", "/caf%C3%A9", "/café"],
    ["accent encodé en minuscules", "/caf%c3%a9", "/café"],
    ["accent brut", "https://exemple.com/Café", "/café"],
    ["espace encodé", "/mes%20offres", "/mes offres"],
    ["encodage invalide sans exception", "/promo%E9%ZZ", "/promo%e9%zz"],
    ["pourcentage isolé", "/remise-100%", "/remise-100%"],
    ["double barre dans le chemin", "https://exemple.com//a//b/", "/a/b"],
    ["double barre dans un chemin GA4", "/a//tarifs", "/a/tarifs"],
    ["racine avec URL", "https://www.exemple.com/", "/"],
    ["racine sans barre", "https://www.exemple.com", "/"],
    ["racine avec paramètres", "https://exemple.com/?x=1", "/"],
    ["racine GA4", "/", "/"],
    ["racine sans barre avec paramètres", "https://exemple.com?x=1#a", "/"],
    ["URL sans protocole", "exemple.com/page", "/page"],
    ["URL sans protocole avec www", "www.exemple.com/Page/", "/page"],
    ["hôte seul sans protocole", "exemple.com", "/"],
    ["adresse relative au protocole", "//www.exemple.com/page", "/page"],
    ["index.html final", "https://exemple.com/blog/index.html", "/blog"],
    ["index.php final", "/blog/index.php?x=1", "/blog"],
    ["index.html à la racine", "/index.html", "/"],
    ["INDEX.HTML en majuscules", "/Blog/INDEX.HTML", "/blog"],
    ["fichier qui n'est pas un index", "/blog/index.html.bak", "/blog/index.html.bak"],
    ["page .html n'est pas un hôte", "page.html", "/page.html"],
    ["chemin sans barre initiale", "tarifs/offre", "/tarifs/offre"],
    ["protocole en majuscules", "HTTPS://WWW.EXEMPLE.COM/Tarifs", "/tarifs"],
    ["espaces autour", "  /tarifs/  ", "/tarifs"],
  ];
  it.each(cas)("%s", (_nom, entree, attendu) => {
    expect(normalizePageKey(entree)).toBe(attendu);
  });

  it("Search Console et GA4 donnent la même clé", () => {
    expect(normalizePageKey("https://www.exemple.com/Tarifs/?x=1#a")).toBe(normalizePageKey("/tarifs"));
  });

  it("chaîne vide, espaces ou « (not set) » donnent la clé stable", () => {
    for (const v of ["", "   ", "(not set)", "(NOT SET)", " (not set) "]) {
      expect(normalizePageKey(v)).toBe("(not set)");
      expect(isNotSetPage(normalizePageKey(v))).toBe(true);
    }
    expect(isNotSetPage("/tarifs")).toBe(false);
    expect(isNotSetPage("/")).toBe(false);
  });

  it("entrées étranges : jamais d'exception", () => {
    for (const v of ["%", "%%%", "%E9", "?", "#", "http://", "https://?x=1", ":::", "\\\\serveur\\partage", "/a/%2e%2e/b", "\u0000", "%C3%28"]) {
      expect(() => normalizePageKey(v)).not.toThrow();
      expect(normalizePageKey(v).length).toBeGreaterThan(0);
    }
    expect(normalizePageKey("http://")).toBe("/");
    expect(normalizePageKey("?x=1")).toBe("/");
    expect(normalizePageKey(undefined as unknown as string)).toBe("(not set)");
  });

  it("est idempotente", () => {
    for (const v of ["https://www.exemple.com/Tarifs/?x=1", "/caf%C3%A9/", "exemple.com/Page", "", "/"]) {
      const k = normalizePageKey(v);
      expect(normalizePageKey(k)).toBe(k);
    }
  });
});

describe("pageDisplayPath", () => {
  const cas: Array<[string, string, string]> = [
    ["garde la casse", "https://www.exemple.com/Tarifs/?utm=x#haut", "/Tarifs"],
    ["sans barre finale", "/Blog/Article-1/", "/Blog/Article-1"],
    ["accent décodé", "/Caf%C3%A9", "/Café"],
    ["racine", "https://exemple.com", "/"],
    ["sans protocole", "exemple.com/Page", "/Page"],
    ["double barre", "https://exemple.com//A//B", "/A/B"],
    ["index.html retiré", "/Blog/index.html", "/Blog"],
    ["vide", "", "(not set)"],
    ["(not set)", "(not set)", "(not set)"],
  ];
  it.each(cas)("%s", (_nom, entree, attendu) => {
    expect(pageDisplayPath(entree)).toBe(attendu);
  });

  it("la clé est le chemin affiché en minuscules", () => {
    for (const v of ["https://x.com/Tarifs/", "/A/B?c=1", "/", "Exemple.com/Page"]) {
      expect(normalizePageKey(v)).toBe(pageDisplayPath(v).toLowerCase());
    }
  });
});
