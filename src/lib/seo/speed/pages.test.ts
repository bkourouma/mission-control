import { describe, expect, it } from "vitest";
import { homeUrl, isSpeedUrlOnDomain, normalizeSpeedUrl, speedUrlKey } from "./pages";

describe("normalizeSpeedUrl", () => {
  it("supprime le fragment, met l'hôte en minuscules et retire le port par défaut", () => {
    expect(normalizeSpeedUrl("https://Exemple.COM:443/a/B?x=1#haut")).toBe("https://exemple.com/a/B?x=1");
    expect(normalizeSpeedUrl("http://exemple.com:80/a")).toBe("http://exemple.com/a");
    expect(normalizeSpeedUrl("https://exemple.com:8443/a")).toBe("https://exemple.com:8443/a");
  });
  it("garde le chemin et la requête tels quels", () => {
    expect(normalizeSpeedUrl("https://exemple.com/a/?b=2&a=1")).toBe("https://exemple.com/a/?b=2&a=1");
  });
  it("refuse ce qui n'est pas http(s) ou invalide", () => {
    for (const bad of ["ftp://exemple.com", "javascript:alert(1)", "/relatif", "", "pas une url"]) expect(normalizeSpeedUrl(bad)).toBeNull();
  });
});

describe("speedUrlKey", () => {
  it("ignore la barre finale, la casse de l'hôte, le fragment et le port 443", () => {
    const k = speedUrlKey("https://exemple.com/a");
    expect(speedUrlKey("https://exemple.com/a/")).toBe(k);
    expect(speedUrlKey("https://EXEMPLE.com/a#x")).toBe(k);
    expect(speedUrlKey("https://exemple.com:443/a")).toBe(k);
  });
  it("garde la racine et distingue les pages et les requêtes", () => {
    expect(speedUrlKey("https://exemple.com")).toBe(speedUrlKey("https://exemple.com/"));
    expect(speedUrlKey("https://exemple.com/a")).not.toBe(speedUrlKey("https://exemple.com/b"));
    expect(speedUrlKey("https://exemple.com/a?x=1")).not.toBe(speedUrlKey("https://exemple.com/a"));
  });
});

describe("isSpeedUrlOnDomain", () => {
  it("accepte le domaine, son www et ses sous-domaines", () => {
    expect(isSpeedUrlOnDomain("https://exemple.com/a", "exemple.com")).toBe(true);
    expect(isSpeedUrlOnDomain("https://www.exemple.com/a", "exemple.com")).toBe(true);
    expect(isSpeedUrlOnDomain("https://blog.exemple.com/a", "exemple.com")).toBe(true);
    expect(isSpeedUrlOnDomain("https://EXEMPLE.com/a", "exemple.com")).toBe(true);
  });
  it("refuse les domaines voisins piégés", () => {
    expect(isSpeedUrlOnDomain("https://exemple.com.evil.org/a", "exemple.com")).toBe(false);
    expect(isSpeedUrlOnDomain("https://notexemple.com/a", "exemple.com")).toBe(false);
    expect(isSpeedUrlOnDomain("https://evil.org/exemple.com", "exemple.com")).toBe(false);
    expect(isSpeedUrlOnDomain("pas une url", "exemple.com")).toBe(false);
  });
});

describe("homeUrl", () => {
  it("DOMAIN", () => expect(homeUrl({ domain: "exemple.com", scope: "DOMAIN", scopeValue: "exemple.com" })).toBe("https://exemple.com/"));
  it("SUBDOMAIN", () => expect(homeUrl({ domain: "blog.exemple.com", scope: "SUBDOMAIN", scopeValue: "blog.exemple.com" })).toBe("https://blog.exemple.com/"));
  it("SUBFOLDER", () => expect(homeUrl({ domain: "exemple.com", scope: "SUBFOLDER", scopeValue: "exemple.com/blog" })).toBe("https://exemple.com/blog"));
  it("URL", () => expect(homeUrl({ domain: "exemple.com", scope: "URL", scopeValue: "http://exemple.com/offre?x=1" })).toBe("http://exemple.com/offre?x=1"));
  it("schéma explicite de scopeValue conservé pour toutes les portées", () => {
    expect(homeUrl({ domain: "exemple.com", scope: "DOMAIN", scopeValue: "http://exemple.com" })).toBe("http://exemple.com/");
    expect(homeUrl({ domain: "blog.exemple.com", scope: "SUBDOMAIN", scopeValue: "http://blog.exemple.com" })).toBe("http://blog.exemple.com/");
    expect(homeUrl({ domain: "exemple.com", scope: "SUBFOLDER", scopeValue: "http://exemple.com/blog" })).toBe("http://exemple.com/blog");
    expect(homeUrl({ domain: "exemple.com", scope: "URL", scopeValue: "https://exemple.com/offre" })).toBe("https://exemple.com/offre");
  });
  it("valeur inexploitable : repli sur le domaine", () => expect(homeUrl({ domain: "exemple.com", scope: "URL", scopeValue: "" })).toBe("https://exemple.com/"));
});
