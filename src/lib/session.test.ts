import { describe, expect, it } from "vitest";
import { LoginGuard } from "@/lib/login-guard";
import { clientIp, FULL_SESSION_SECONDS, isSecureRequest, newClaims, sessionSecret, signSession, verifySession } from "@/lib/session";
import { safeNext, setupNext, setupPath } from "@/lib/auth-session";

const secret = sessionSecret({ DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" })!;
const NOW = 1_800_000_000_000;

describe("session signée", () => {
  it("pas de mot de passe configuré → pas de clé de signature", () => {
    expect(sessionSecret({})).toBeNull();
  });

  it("signe puis vérifie", () => {
    const claims = newClaims(true, NOW);
    expect(verifySession(signSession(claims, secret), secret, NOW)).toEqual(claims);
    expect(claims.exp - claims.iat).toBe(FULL_SESSION_SECONDS);
  });

  it("refuse une session expirée", () => {
    const token = signSession(newClaims(false, NOW), secret);
    expect(verifySession(token, secret, NOW + 14 * 60_000)).not.toBeNull();
    expect(verifySession(token, secret, NOW + 16 * 60_000)).toBeNull();
  });

  it("refuse un jeton modifié (« mfa » passé à true) ou signé avec une autre clé", () => {
    const token = signSession(newClaims(false, NOW), secret);
    const [v, payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url").toString()), mfa: true })).toString("base64url");
    expect(verifySession(`${v}.${forged}.${sig}`, secret, NOW)).toBeNull();
    const other = sessionSecret({ DASHBOARD_PASSWORD: "autre", ENCRYPTION_KEY: "cle" })!;
    expect(verifySession(token, other, NOW)).toBeNull(); // changer le mot de passe déconnecte tout le monde
  });

  it("refuse les jetons mal formés", () => {
    for (const t of [undefined, "", "abc", "v1.x", "v2.a.b", "v1..", "v1.e30.AAAA"]) expect(verifySession(t, secret, NOW)).toBeNull();
  });

  it("cookie Secure seulement en HTTPS (proxy nginx compris)", () => {
    expect(isSecureRequest(new Headers({ "x-forwarded-proto": "https" }), "http://127.0.0.1:3000/")).toBe(true);
    expect(isSecureRequest(new Headers(), "http://localhost:3000/")).toBe(false);
    expect(isSecureRequest(new Headers(), "https://exemple.net/")).toBe(true);
  });

  it("adresse du visiteur : x-real-ip de nginx en priorité", () => {
    expect(clientIp(new Headers({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9" }))).toBe("1.2.3.4");
    expect(clientIp(new Headers({ "x-forwarded-for": "5.6.7.8, 10.0.0.1" }))).toBe("5.6.7.8");
  });

  it("n'autorise comme adresse de retour qu'un chemin interne", () => {
    expect(safeNext("/inbox?x=1")).toBe("/inbox?x=1");
    for (const bad of ["https://evil.com", "//evil.com", "/\\evil.com", "/login", "javascript:alert(1)", undefined, 42]) expect(safeNext(bad)).toBe("/");
  });

  it("refuse les adresses externes déguisées (le navigateur ignore tabulations / retours à la ligne et lit « \\ » comme « / »)", () => {
    const deguisees = ["/\t/evil.com", "/\n/evil.com", "/\r\n/evil.com", "/\t\\evil.com", "/x\\..\\..\\/evil.com", "/\u0000/evil.com", "/./login", "/%2e/login"];
    for (const bad of deguisees) {
      expect(safeNext(bad), JSON.stringify(bad)).toBe("/");
    }
    // Garde-fou du test lui-même : sans ce filtre, le navigateur sortirait bien du site.
    expect(new URL("/\t/evil.com", "http://dashboard.test").host).toBe("evil.com");
    // Chemins internes légitimes conservés tels quels (encodages compris).
    for (const ok of ["/seo", "/seo/abc/positions?tri=nom#haut", "/inbox?q=%2F%2Fpas-une-adresse"]) expect(safeNext(ok)).toBe(ok);
    // Acceptées telles quelles, mais sans danger (comportement figé) : le navigateur les résout comme un CHEMIN du
    // dashboard (« /. » suivi de « //hote » dans le chemin ; tabulation et barres obliques encodées ne sont pas décodées).
    for (const ok of ["/.//hote", "/%09/hote", "/%2f%2fhote", "/%2F%2Fhote"]) {
      expect(safeNext(ok), JSON.stringify(ok)).toBe(ok);
      expect(new URL(ok, "http://dashboard.test").host, JSON.stringify(ok)).toBe("dashboard.test");
    }
  });

  it("enrôlement : /setup/2fa garde l'adresse de retour vérifiée", () => {
    expect(setupPath("/seo?vue=1")).toBe("/setup/2fa?next=%2Fseo%3Fvue%3D1");
    for (const v of [undefined, "/", "https://evil.com", "/\t/evil.com", "/setup/2fa", "/setup/2fa?next=%2Fseo"]) expect(setupPath(v)).toBe("/setup/2fa");
  });

  it("après l'enrôlement : jamais de retour vers /setup/2fa elle-même (pas de rechargements imbriqués)", () => {
    for (const v of ["/setup/2fa", "/setup/2fa/", "/setup/2fa?next=%2Fseo", "/setup/2fa#x", "/./setup/2fa", "/x/../setup/2fa", "/%73etup/2fa"]) {
      expect(setupNext(v), JSON.stringify(v)).toBe("/");
      expect(setupPath(v), JSON.stringify(v)).toBe("/setup/2fa");
    }
    // Les autres adresses passent par safeNext, inchangées.
    for (const ok of ["/seo?vue=1", "/setup", "/setup/autre"]) expect(setupNext(ok)).toBe(ok);
    for (const bad of [undefined, "https://evil.com", "//evil.com", "/\t/evil.com", "/login"]) expect(setupNext(bad)).toBe("/");
  });
});

describe("verrouillage anti-force-brute", () => {
  const opts = { ipMax: 3, windowMs: 60_000, ipLockMs: 120_000, globalMax: 5, globalLockMs: 30_000 };

  it("bloque une adresse après trop d'échecs, puis la libère", () => {
    let t = 0;
    const g = new LoginGuard(opts, () => t);
    for (let i = 0; i < 3; i++) {
      expect(g.check("a").ok).toBe(true);
      g.fail("a");
    }
    const blocked = g.check("a");
    expect(blocked.ok).toBe(false);
    expect(blocked.ok === false && blocked.retryAfterSeconds).toBe(120);
    expect(g.check("b").ok).toBe(true); // une autre adresse n'est pas touchée
    t = 121_000;
    expect(g.check("a").ok).toBe(true);
  });

  it("une connexion réussie remet le compteur de l'adresse à zéro", () => {
    const g = new LoginGuard(opts, () => 0);
    g.fail("a");
    g.fail("a");
    g.success("a");
    g.fail("a");
    g.fail("a");
    expect(g.check("a").ok).toBe(true);
  });

  it("les échecs anciens sortent de la fenêtre", () => {
    let t = 0;
    const g = new LoginGuard(opts, () => t);
    g.fail("a");
    g.fail("a");
    t = 61_000;
    g.fail("a");
    expect(g.check("a").ok).toBe(true);
  });

  it("suspend toute connexion si l'attaque est répartie sur plusieurs adresses", () => {
    let t = 0;
    const g = new LoginGuard(opts, () => t);
    ["a", "b", "c", "d", "e"].forEach((ip) => g.fail(ip));
    expect(g.check("zzz").ok).toBe(false);
    t = 31_000;
    expect(g.check("zzz").ok).toBe(true);
  });
});
