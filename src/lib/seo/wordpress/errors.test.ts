import { describe, expect, it } from "vitest";
import { cleanWpDetail, wpErrorFromResponse, wpErrorUserMessage } from "./errors";
import { WordPressError, type WpHttpResponse } from "./types";

function res(status: number, body: unknown = "", headers: Record<string, string> = {}): WpHttpResponse {
  return { status, headers, body: typeof body === "string" ? body : JSON.stringify(body) };
}
const wp = (code: string, message = "msg", st = 400) => ({ code, message, data: { status: st } });

describe("wpErrorFromResponse", () => {
  it("3xx : REDIRECT avec l'hôte seulement", () => {
    const e = wpErrorFromResponse(res(301, "", { location: "https://www.exemple.ci/blog/page?secret=1" }), { action: "test" });
    expect(e.code).toBe("REDIRECT");
    expect(e.message).toContain("www.exemple.ci");
    expect(e.message).not.toContain("blog");
    expect(e.message).not.toContain("secret");
  });

  it("3xx sans location exploitable", () => {
    expect(wpErrorFromResponse(res(302), { action: "test" }).code).toBe("REDIRECT");
    expect(wpErrorFromResponse(res(302, "", { location: "/autre" }), { action: "test" }).code).toBe("REDIRECT");
  });

  it("401 : UNAUTHORIZED", () => {
    const e = wpErrorFromResponse(res(401, wp("incorrect_password", "Mauvais", 401)), { action: "test" });
    expect(e.code).toBe("UNAUTHORIZED");
    expect(e.message).toContain("en-tête d'autorisation");
  });

  it("application_passwords_disabled quel que soit le statut", () => {
    for (const st of [401, 403, 501]) {
      expect(wpErrorFromResponse(res(st, wp("application_passwords_disabled", "x", st)), { action: "test" }).code).toBe("APP_PASSWORDS_DISABLED");
    }
  });

  it("codes REST bloquée : REST_DISABLED", () => {
    for (const c of ["rest_login_required", "rest_cannot_access", "rest_disabled"]) {
      expect(wpErrorFromResponse(res(401, wp(c, "x", 401)), { action: "test" }).code).toBe("REST_DISABLED");
      expect(wpErrorFromResponse(res(403, wp(c, "x", 403)), { action: "test" }).code).toBe("REST_DISABLED");
    }
  });

  it("403 : FORBIDDEN, message propre à createTag", () => {
    const a = wpErrorFromResponse(res(403, wp("rest_cannot_create", "x", 403)), { action: "create" });
    expect(a.code).toBe("FORBIDDEN");
    expect(a.message).toContain("Auteur");
    const b = wpErrorFromResponse(res(403, wp("rest_cannot_create", "x", 403)), { action: "createTag" });
    expect(b.code).toBe("FORBIDDEN");
    expect(b.message).toContain("étiquettes");
  });

  it("404 : POST_GONE, REST_DISABLED, NOT_FOUND", () => {
    expect(wpErrorFromResponse(res(404, wp("rest_post_invalid_id", "x", 404)), { action: "read" }).code).toBe("POST_GONE");
    expect(wpErrorFromResponse(res(404, wp("rest_no_route", "x", 404)), { action: "test" }).code).toBe("REST_DISABLED");
    expect(wpErrorFromResponse(res(404, "<html><body>Not found</body></html>"), { action: "test" }).code).toBe("REST_DISABLED");
    expect(wpErrorFromResponse(res(404, ""), { action: "test" }).code).toBe("REST_DISABLED");
    expect(wpErrorFromResponse(res(404, wp("rest_term_invalid", "x", 404)), { action: "terms" }).code).toBe("NOT_FOUND");
  });

  it("400, 429, 5xx, autre", () => {
    const e400 = wpErrorFromResponse(res(400, wp("rest_invalid_param", "<b>Titre</b>  invalide\n vu sur http://x.fr/a?token=abc")), { action: "create" });
    expect(e400.code).toBe("INVALID_DATA");
    expect(e400.message).toContain("Titre invalide");
    expect(e400.message).not.toContain("token");
    expect(e400.message).not.toContain("<b>");
    expect(wpErrorFromResponse(res(429), { action: "create" }).code).toBe("RATE_LIMITED");
    expect(wpErrorFromResponse(res(500, "Oups"), { action: "create" }).code).toBe("SERVER_ERROR");
    expect(wpErrorFromResponse(res(503), { action: "create" }).code).toBe("SERVER_ERROR");
    expect(wpErrorFromResponse(res(418), { action: "create" }).code).toBe("BAD_RESPONSE");
  });

  it("conserve le statut HTTP", () => {
    expect(wpErrorFromResponse(res(401, ""), { action: "test" }).status).toBe(401);
  });
});

describe("cleanWpDetail", () => {
  it("retire balises, URL et borne à 200 caractères", () => {
    const out = cleanWpDetail(`<p>${"a".repeat(500)}</p> https://x.fr/?k=1`);
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out).not.toContain("<");
    expect(cleanWpDetail("voir https://x.fr/p?k=1 ici")).toBe("voir [adresse] ici");
    expect(cleanWpDetail(42)).toBe("");
  });
});

describe("wpErrorUserMessage", () => {
  it("WordPressError -> son message, autre -> message générique", () => {
    expect(wpErrorUserMessage(new WordPressError("TIMEOUT", "Délai dépassé."))).toBe("Délai dépassé.");
    expect(wpErrorUserMessage(new Error("secret interne"))).toBe("Erreur inattendue lors de l'échange avec WordPress.");
    expect(wpErrorUserMessage("x")).toBe("Erreur inattendue lors de l'échange avec WordPress.");
  });
});
