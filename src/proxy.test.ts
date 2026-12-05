import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";

const env = { DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" };
const secret = sessionSecret(env)!;
const cookieFor = (mfa: boolean) => `${SESSION_COOKIE}=${signSession(newClaims(mfa), secret)}`;

const req = (path: string, init: { method?: string; cookie?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(`http://dashboard.test${path}`, { method: init.method, headers: { ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers } });

const passes = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", env.DASHBOARD_PASSWORD);
  vi.stubEnv("ENCRYPTION_KEY", env.ENCRYPTION_KEY);
});
afterEach(() => vi.unstubAllEnvs());

describe("proxy : garde d'entrée", () => {
  it("renvoie un visiteur anonyme vers la connexion (avec retour)", () => {
    const res = proxy(req("/inbox?x=1"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://dashboard.test/login?next=%2Finbox%3Fx%3D1");
    expect(proxy(req("/")).headers.get("location")).toBe("http://dashboard.test/login");
  });

  it("derrière nginx, redirige vers l'adresse publique en HTTPS (pas vers le conteneur)", () => {
    const res = proxy(req("/inbox", { headers: { host: "dashboard.exemple.net", "x-forwarded-proto": "https" } }));
    expect(res.headers.get("location")).toBe("https://dashboard.exemple.net/login?next=%2Finbox");
  });

  it("répond 401 JSON (pas de redirection) aux appels d'API sans session", async () => {
    const res = proxy(req("/api/stats"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Non authentifié." });
  });

  it("laisse passer la connexion, le manifeste et les icônes sans session", () => {
    for (const p of ["/login", "/api/auth/login", "/api/auth/2fa/begin", "/manifest.webmanifest", "/pwa-icon/192"]) expect(passes(proxy(req(p)))).toBe(true);
  });

  it("laisse un invité répondre à son invitation sans session, mais rien d'autre du CRM", () => {
    for (const p of ["/rsvp/abcdefghijklmnop", "/api/rsvp/abcdefghijklmnop", "/api/rsvp/abcdefghijklmnop/optout", "/api/rsvp/abcdefghijklmnop/ics"]) expect(passes(proxy(req(p)))).toBe(true);
    for (const p of ["/crm", "/events", "/api/crm/contacts", "/api/events/x/guests", "/api/products", "/rsvpx/abc", "/api/rsvpx/abc"]) expect(passes(proxy(req(p)))).toBe(false);
  });

  it("ne laisse pas passer des chemins qui ressemblent seulement à une page publique", () => {
    for (const p of ["/loginx", "/api/authx/secret", "/pwa-iconx/1", "/api/stats?/login"]) expect(passes(proxy(req(p)))).toBe(false);
  });

  it("laisse passer une session complète (mot de passe + code)", () => {
    expect(passes(proxy(req("/inbox", { cookie: cookieFor(true) })))).toBe(true);
    expect(passes(proxy(req("/api/stats", { cookie: cookieFor(true) })))).toBe(true);
  });

  it("session « mot de passe seul » : uniquement l'enrôlement de la double authentification", async () => {
    const c = cookieFor(false);
    expect(passes(proxy(req("/setup/2fa", { cookie: c })))).toBe(true);
    const page = proxy(req("/inbox", { cookie: c }));
    expect(page.status).toBe(307);
    expect(page.headers.get("location")).toBe("http://dashboard.test/setup/2fa");
    expect(proxy(req("/api/stats", { cookie: c })).status).toBe(401);
  });

  it("rejette un cookie falsifié ou signé avec un autre mot de passe", () => {
    const otherSecret = sessionSecret({ DASHBOARD_PASSWORD: "autre", ENCRYPTION_KEY: "cle" })!;
    const forged = `${SESSION_COOKIE}=${signSession(newClaims(true), otherSecret)}`;
    expect(proxy(req("/inbox", { cookie: forged })).status).toBe(307);
    expect(proxy(req("/inbox", { cookie: `${SESSION_COOKIE}=n-importe-quoi` })).status).toBe(307);
  });

  it("les webhooks, l'API agent et la sonde /api/health passent le proxy pour leur contrôle par jeton Bearer", () => {
    expect(passes(proxy(req("/api/ingest/whatsapp", { method: "POST" })))).toBe(true);
    expect(passes(proxy(req("/api/agent/projects")))).toBe(true);
    expect(passes(proxy(req("/api/health")))).toBe(true);
  });

  it("l'instantané des PR du relais (pr-status) passe par jeton Bearer, les autres routes du superviseur restent derrière la session", () => {
    expect(passes(proxy(req("/api/seo/superviseur/pr-status", { method: "POST" })))).toBe(true);
    expect(proxy(req("/api/seo/superviseur/recommandations")).status).toBe(401);
    expect(proxy(req("/api/seo/superviseur/passage", { method: "POST" })).status).toBe(401);
  });

  it("refuse les écritures venues d'un autre site (CSRF), même avec une session", () => {
    const res = proxy(req("/api/accounts", { method: "POST", cookie: cookieFor(true), headers: { origin: "https://evil.example" } }));
    expect(res.status).toBe(403);
    const ok = proxy(req("/api/accounts", { method: "POST", cookie: cookieFor(true), headers: { origin: "http://dashboard.test", host: "dashboard.test" } }));
    expect(passes(ok)).toBe(true);
  });

  it("sans mot de passe : ouvert en développement, fermé en production", () => {
    vi.stubEnv("DASHBOARD_PASSWORD", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(passes(proxy(req("/inbox")))).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(proxy(req("/inbox")).status).toBe(503);
    expect(proxy(req("/login")).status).toBe(503);
    expect(proxy(req("/mc-vitals.js")).status).toBe(503);
  });
});

describe("proxy : mesures de vitesse des sites clients", () => {
  const key = "abcdefghijklmnopqrstuvwxyzAB-_09"; // 32 caractères autorisés
  const ingest = (suffix: string) => `/api/ingest/web-vitals/${suffix}`;
  const fromClient = (path: string, method: string) => proxy(req(path, { method, headers: { origin: "https://site-client.example" } }));

  it("accepte le POST et le pré-vol OPTIONS d'un site client vers une clé bien formée", () => {
    expect(key).toHaveLength(32);
    expect(passes(fromClient(ingest(key), "POST"))).toBe(true);
    expect(passes(fromClient(ingest(key), "OPTIONS"))).toBe(true);
  });

  it("refuse les autres écritures d'un autre site vers la même clé", () => {
    for (const method of ["PUT", "DELETE", "PATCH"]) expect(fromClient(ingest(key), method).status).toBe(403);
  });

  it("garde le contrôle d'origine pour une clé mal formée, un sous-chemin, une barre finale ou une autre route d'ingestion", () => {
    const paths = [
      ingest(key.slice(1)), // 31 caractères
      ingest(`${key}x`), // 33 caractères
      ingest(`${key.slice(1)}.`), // caractère interdit
      ingest(`${key.slice(3)}%2F`), // barre encodée
      ingest(`${key}/x`), // sous-chemin
      ingest(`${key}/`), // barre finale
      ingest(""),
      "/api/ingest/web-vitals",
      "/api/ingest/whatsapp",
    ];
    for (const p of paths) expect(fromClient(p, "POST").status, p).toBe(403);
  });

  it("sert le script /mc-vitals.js sans session, et rien qui lui ressemble seulement", () => {
    expect(passes(proxy(req("/mc-vitals.js")))).toBe(true);
    for (const p of ["/mc-vitals.js.map", "/mc-vitals.jsx", "/mc-vitals.js/x", "/mc-vitals.js/"]) {
      const res = proxy(req(p));
      expect(res.status, p).toBe(307);
      expect(res.headers.get("location"), p).toMatch(/^http:\/\/dashboard\.test\/login\?next=/);
    }
  });
});
