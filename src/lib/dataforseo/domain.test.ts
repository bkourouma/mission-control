import { describe, expect, it } from "vitest";
import {
  hostMatchesDomain,
  isGoogleHost,
  normalizeDomain,
  resolveOrganicLink,
  unwrapGoogleRedirectUrl,
} from "./domain";

describe("normalizeDomain & hostMatchesDomain", () => {
  it("normalise correctement les protocoles et www", () => {
    expect(normalizeDomain("https://www.exemple.ci/chemin")).toBe("exemple.ci");
    expect(normalizeDomain("HTTP://WWW.TEST.COM:8080/")).toBe("test.com");
    expect(normalizeDomain("")).toBe("");
    expect(normalizeDomain(null)).toBe("");
  });

  it("vérifie l'appartenance de sous-domaine", () => {
    expect(hostMatchesDomain("blog.immotopia.cloud", "immotopia.cloud")).toBe(true);
    expect(hostMatchesDomain("immotopia.cloud", "immotopia.cloud")).toBe(true);
    expect(hostMatchesDomain("autreimmotopia.cloud", "immotopia.cloud")).toBe(false);
  });
});

describe("isGoogleHost", () => {
  it("détecte les hôtes Google", () => {
    expect(isGoogleHost("google.com")).toBe(true);
    expect(isGoogleHost("www.google.ci")).toBe(true);
    expect(isGoogleHost("google.fr")).toBe(true);
    expect(isGoogleHost("sub.google.co.uk")).toBe(true);
  });

  it("rejette les hôtes non-Google", () => {
    expect(isGoogleHost("immotopia.cloud")).toBe(false);
    expect(isGoogleHost("zenapi.ci")).toBe(false);
    expect(isGoogleHost("notgoogle.com")).toBe(false);
    expect(isGoogleHost("")).toBe(false);
    expect(isGoogleHost(null)).toBe(false);
  });
});

describe("unwrapGoogleRedirectUrl", () => {
  it("déballe les liens de redirection clairs de Google", () => {
    expect(unwrapGoogleRedirectUrl("https://www.google.ci/url?q=https://zenapi.ci/logiciel")).toBe("https://zenapi.ci/logiciel");
    expect(unwrapGoogleRedirectUrl("https://www.google.com/url?url=https://blocimo.com")).toBe("https://blocimo.com");
  });

  it("laisse intactes les URLs directes et les redirections chiffrées", () => {
    expect(unwrapGoogleRedirectUrl("https://immotopia.cloud/tarifs")).toBe("https://immotopia.cloud/tarifs");
    expect(unwrapGoogleRedirectUrl("https://www.google.com/goto?url=CAESWOhEIkXX")).toBe("https://www.google.com/goto?url=CAESWOhEIkXX");
  });
});

describe("resolveOrganicLink (Recommandation 7 : cas ZenAPI & redirections Google)", () => {
  it("cas direct non-Google : conserve l'URL et le domaine", () => {
    const res = resolveOrganicLink({
      url: "https://www.blocimo.com/contact",
      domain: "blocimo.com",
      title: "Blocimo",
    });
    expect(res).toEqual({ url: "https://www.blocimo.com/contact", domain: "blocimo.com" });
  });

  it("cas redirection Google avec nom de site sans extension (ex. ZenAPI)", () => {
    const res = resolveOrganicLink({
      url: "https://www.google.com/goto?url=CAESWOhEIkXX",
      domain: "google.com",
      breadcrumb: null,
      websiteName: "ZenAPI",
      title: "Logiciel de gestion immobilière en Côte d'Ivoire",
    });
    expect(res.domain).toBe("ZenAPI");
    expect(res.domain).not.toContain("google.com");
  });

  it("cas redirection Google SANS fil d'Ariane NI nom de site, mais avec marque dans le titre (ex. ZenAPI - ...)", () => {
    const res = resolveOrganicLink({
      url: "https://www.google.com/goto?url=CAESWOhEIkXX",
      domain: "google.com",
      breadcrumb: null,
      websiteName: null,
      title: "ZenAPI - Le logiciel de gestion immobilière en Afrique",
    });
    expect(res.domain).toBe("ZenAPI");
    expect(res.domain).not.toContain("google.com");
  });

  it("cas redirection Google avec domaine dans le titre (ex. TrustApps.africa)", () => {
    const res = resolveOrganicLink({
      url: "https://www.google.com/goto?url=CAESWOhEIkXX",
      domain: "google.com",
      breadcrumb: null,
      websiteName: null,
      title: "Applications d'immobilier en Côte d'Ivoire - TrustApps.africa",
    });
    expect(res.domain).toBe("trustapps.africa");
  });

  it("cas redirection Google avec domaine dans le fil d'Ariane", () => {
    const res = resolveOrganicLink({
      url: "https://www.google.com/goto?url=CAESWOhEIkXX",
      domain: "google.com",
      breadcrumb: "https://www.kolonell.com › solutions",
      websiteName: null,
      title: "Kolonell Immobilier",
    });
    expect(res.domain).toBe("kolonell.com");
  });

  it("cas redirection Google sans AUCUNE métadonnée : ne renvoie JAMAIS google.com", () => {
    const res = resolveOrganicLink({
      url: "https://www.google.com/goto?url=CAESWOhEIkXX",
      domain: "google.com",
      breadcrumb: null,
      websiteName: null,
      title: null,
    });
    expect(res.domain).toBe("");
    expect(res.domain).not.toContain("google");
  });
});
