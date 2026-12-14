import { describe, expect, it } from "vitest";
import { erreurAnthropic, lireCorpsErreurAnthropic } from "./anthropic-erreurs";

const KEY = "sk-ant-api03-ABCDEF-secret";

describe("lireCorpsErreurAnthropic", () => {
  it("lit type et message du corps JSON", () => {
    expect(lireCorpsErreurAnthropic('{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')).toEqual({ type: "overloaded_error", message: "Overloaded" });
  });
  it("texte brut ou vide : jamais d'exception", () => {
    expect(lireCorpsErreurAnthropic("<html>502</html>")).toEqual({ type: null, message: "<html>502</html>" });
    expect(lireCorpsErreurAnthropic("  ")).toEqual({ type: null, message: null });
    expect(lireCorpsErreurAnthropic("{}")).toEqual({ type: null, message: "{}" });
  });
});

describe("erreurAnthropic", () => {
  it("401 / 403 / types d'authentification : auth, clé jamais citée", () => {
    for (const info of [{ status: 401 }, { status: 403 }, { type: "authentication_error" }, { type: "permission_error" }]) {
      const e = erreurAnthropic({ ...info, message: `bad ${KEY}`, key: KEY });
      expect(e.code).toBe("auth");
      expect(e.message).toContain("ANTHROPIC_API_KEY");
      expect(e.message).not.toContain(KEY);
    }
  });

  it("crédit : 402, billing_error, ou 400 avec « credit balance is too low »", () => {
    for (const info of [
      { status: 402 },
      { type: "billing_error" },
      { status: 400, type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." },
    ]) {
      const e = erreurAnthropic(info);
      expect(e.code).toBe("credit");
      expect(e.message).toContain("console.anthropic.com");
    }
  });

  it("limite d'usage de l'organisation : code crédit avec détail", () => {
    const e = erreurAnthropic({ status: 400, type: "invalid_request_error", message: "You have reached your specified API usage limits. You will regain access on 2027-01-01." });
    expect(e.code).toBe("credit");
    expect(e.message).toContain("console.anthropic.com");
  });

  it("429 : rate_limited avec délai conseillé ; 529 et 5xx : server ; 504 : timeout", () => {
    const limite = erreurAnthropic({ status: 429, type: "rate_limit_error", retryAfter: "7" });
    expect(limite).toMatchObject({ code: "rate_limited", retryAfterSeconds: 7, status: 429 });
    expect(limite.message).toContain("7 s");
    expect(erreurAnthropic({ status: 529 })).toMatchObject({ code: "server", status: 529 });
    expect(erreurAnthropic({ type: "overloaded_error" })).toMatchObject({ code: "server", status: 529 });
    expect(erreurAnthropic({ status: 500, type: "api_error" })).toMatchObject({ code: "server", status: 500 });
    expect(erreurAnthropic({ status: 504 })).toMatchObject({ code: "timeout" });
  });

  it("400, 404 et 413 : bad_request avec détail nettoyé", () => {
    const a = erreurAnthropic({ status: 400, type: "invalid_request_error", message: `max_tokens invalide ${KEY}`, key: KEY });
    expect(a.code).toBe("bad_request");
    expect(a.message).toContain("max_tokens");
    expect(a.message).not.toContain(KEY);
    expect(erreurAnthropic({ status: 404 }).message).toContain("SEO_CHAT_MODEL");
    expect(erreurAnthropic({ status: 413 }).code).toBe("bad_request");
  });

  it("événement d'erreur de flux sans statut : déduit du type", () => {
    expect(erreurAnthropic({ type: "rate_limit_error" }).code).toBe("rate_limited");
    expect(erreurAnthropic({ type: "api_error", message: "Internal" }).code).toBe("server");
    expect(erreurAnthropic({}).code).toBe("server");
  });

  it("une clé dans le texte du fournisseur est masquée même hors paramètre key (motif sk-ant-)", () => {
    const e = erreurAnthropic({ status: 400, message: "clé sk-ant-api03-XYZ-123 refusée" });
    expect(e.message).not.toContain("sk-ant-api03-XYZ-123");
  });
});
