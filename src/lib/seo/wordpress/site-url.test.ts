import { describe, expect, it } from "vitest";
import { isLocalHost, normalizeSiteUrl, wpApiUrl, wpRestRouteUrl } from "./site-url";
import { WordPressError, type WordPressErrorCode } from "./types";

function codeOf(fn: () => unknown): WordPressErrorCode | "NO_ERROR" {
  try {
    fn();
  } catch (e) {
    if (e instanceof WordPressError) return e.code;
    throw e;
  }
  return "NO_ERROR";
}

describe("normalizeSiteUrl", () => {
  it.each([
    ["https://exemple.com", "https://exemple.com"],
    ["  https://exemple.com/  ", "https://exemple.com"],
    ["exemple.com", "https://exemple.com"],
    ["Exemple.COM/blog/", "https://exemple.com/blog"],
    ["https://exemple.com/blog?x=1#frag", "https://exemple.com/blog"],
    ["https://exemple.com/wp-json", "https://exemple.com"],
    ["https://exemple.com/wp-json/", "https://exemple.com"],
    ["https://exemple.com/blog/wp-json/wp/v2/posts", "https://exemple.com/blog"],
    ["https://exemple.com/wp-admin", "https://exemple.com"],
    ["https://exemple.com/blog/wp-admin/", "https://exemple.com/blog"],
    ["https://exemple.com/wp-login.php", "https://exemple.com"],
    ["https://exemple.com:8443/x", "https://exemple.com:8443/x"],
  ])("normalise %s", (input, expected) => {
    expect(normalizeSiteUrl(input)).toBe(expected);
  });

  it("refuse une adresse vide, illisible, trop longue ou d'un autre protocole", () => {
    expect(codeOf(() => normalizeSiteUrl("   "))).toBe("INVALID_URL");
    expect(codeOf(() => normalizeSiteUrl("ftp://exemple.com"))).toBe("INVALID_URL");
    expect(codeOf(() => normalizeSiteUrl("javascript:alert(1)"))).toBe("INVALID_URL");
    expect(codeOf(() => normalizeSiteUrl("file:///etc/passwd"))).toBe("INVALID_URL");
    expect(codeOf(() => normalizeSiteUrl("https://"))).toBe("INVALID_URL");
    expect(codeOf(() => normalizeSiteUrl(`https://exemple.com/${"a".repeat(400)}`))).toBe("INVALID_URL");
  });

  it("refuse les identifiants dans l'adresse", () => {
    expect(codeOf(() => normalizeSiteUrl("https://user:pass@exemple.com"))).toBe("INVALID_URL");
    expect(codeOf(() => normalizeSiteUrl("https://user@exemple.com"))).toBe("INVALID_URL");
  });

  it("refuse http hors hôte local", () => {
    expect(codeOf(() => normalizeSiteUrl("http://exemple.com"))).toBe("INSECURE_URL");
    expect(codeOf(() => normalizeSiteUrl("http://exemple.com", { allowLocal: true }))).toBe("INSECURE_URL");
    try {
      normalizeSiteUrl("http://exemple.com");
    } catch (e) {
      expect((e as Error).message).toContain("https");
    }
  });

  it("hôte local : refusé par défaut, accepté (http compris) avec allowLocal", () => {
    for (const host of ["localhost", "http://localhost:3000", "http://127.0.0.1:8080", "http://[::1]:8080", "https://blog.localhost"]) {
      expect(codeOf(() => normalizeSiteUrl(host))).toBe("BLOCKED_ADDRESS");
    }
    expect(normalizeSiteUrl("http://localhost:8080/", { allowLocal: true })).toBe("http://localhost:8080");
    expect(normalizeSiteUrl("http://127.0.0.1:9000/wp-json", { allowLocal: true })).toBe("http://127.0.0.1:9000");
    expect(normalizeSiteUrl("http://[::1]:9000", { allowLocal: true })).toBe("http://[::1]:9000");
    expect(normalizeSiteUrl("http://wp.localhost", { allowLocal: true })).toBe("http://wp.localhost");
  });

  it("refuse les IP littérales non publiques", () => {
    for (const ip of ["https://10.0.0.1", "https://192.168.1.5", "https://169.254.169.254", "https://[fe80::1]", "https://172.16.0.1"]) {
      expect(codeOf(() => normalizeSiteUrl(ip, { allowLocal: true }))).toBe("BLOCKED_ADDRESS");
    }
    expect(normalizeSiteUrl("https://8.8.8.8")).toBe("https://8.8.8.8");
  });
});

describe("isLocalHost", () => {
  it("reconnaît les hôtes locaux", () => {
    for (const h of ["localhost", "LOCALHOST", "a.localhost", "127.0.0.1", "127.5.5.5", "::1", "[::1]"]) expect(isLocalHost(h)).toBe(true);
    for (const h of ["exemple.com", "localhost.exemple.com", "10.0.0.1", "128.0.0.1", "notlocalhost"]) expect(isLocalHost(h)).toBe(false);
  });
});

describe("wpApiUrl", () => {
  it("construit l'adresse de l'API REST", () => {
    expect(wpApiUrl("https://exemple.com", "users/me")).toBe("https://exemple.com/wp-json/wp/v2/users/me");
    expect(wpApiUrl("https://exemple.com/blog/", "/posts/12", { context: "edit" })).toBe("https://exemple.com/blog/wp-json/wp/v2/posts/12?context=edit");
  });
  it("encode la query et ignore les valeurs vides", () => {
    expect(wpApiUrl("https://e.com", "tags", { search: "café & thé", per_page: 100, page: undefined, slug: "" })).toBe(
      "https://e.com/wp-json/wp/v2/tags?search=caf%C3%A9+%26+th%C3%A9&per_page=100",
    );
  });
  it("variante rest_route", () => {
    expect(wpRestRouteUrl("https://e.com", "posts/3", { context: "edit" })).toBe("https://e.com/?rest_route=%2Fwp%2Fv2%2Fposts%2F3&context=edit");
  });
});

describe("notations d'adresse IP et production (allowLocal faux)", () => {
  it.each(["https://2130706433", "https://0177.0.0.1", "https://0x7f.1", "https://127.1", "https://[::ffff:127.0.0.1]", "https://[::ffff:7f00:1]"])(
    "%s est une adresse de bouclage : refusée en production",
    (url) => {
      expect(codeOf(() => normalizeSiteUrl(url))).toBe("BLOCKED_ADDRESS");
      expect(codeOf(() => normalizeSiteUrl(url, { allowLocal: false }))).toBe("BLOCKED_ADDRESS");
    },
  );
  it.each(["https://0xa9fea9fe", "https://2852039166", "https://0251.254.169.254", "https://10.1", "https://[::ffff:10.0.0.1]"])(
    "%s (réseau privé ou métadonnées cloud) : refusée même avec allowLocal",
    (url) => {
      expect(codeOf(() => normalizeSiteUrl(url, { allowLocal: true }))).toBe("BLOCKED_ADDRESS");
    },
  );
  it.each(["http://localhost", "http://localhost:8080/blog", "https://localhost", "http://127.0.0.1:3000", "http://[::1]:3000", "https://blog.localhost"])(
    "%s est refusée quand allowLocal est faux (production)",
    (url) => {
      expect(codeOf(() => normalizeSiteUrl(url, { allowLocal: false }))).toBe("BLOCKED_ADDRESS");
      expect(codeOf(() => normalizeSiteUrl(url))).toBe("BLOCKED_ADDRESS");
    },
  );
});
