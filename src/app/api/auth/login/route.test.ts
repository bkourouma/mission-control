import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const isTwoFactorEnrolled = vi.fn<() => Promise<boolean>>();
vi.mock("@/lib/auth-config", () => ({
  isTwoFactorEnrolled: () => isTwoFactorEnrolled(),
  verifySecondFactor: async () => false,
}));

let ip = 0;
const login = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost:3000/api/auth/login", {
      method: "POST",
      // Adresse différente à chaque appel : le verrou anti-force-brute (en mémoire) ne déborde pas d'un test à l'autre.
      headers: { "content-type": "application/json", "x-real-ip": `198.51.100.${++ip}` },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", "mot-de-passe");
  vi.stubEnv("ENCRYPTION_KEY", "cle");
  vi.stubEnv("AUTH_2FA", "on");
  isTwoFactorEnrolled.mockReset();
  isTwoFactorEnrolled.mockResolvedValue(false);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/auth/login : première connexion (double authentification à enrôler)", () => {
  it("garde la page demandée au départ pour après l'enrôlement", async () => {
    const res = await login({ password: "mot-de-passe", next: "/seo?vue=1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, setup: true, next: "/setup/2fa?next=%2Fseo%3Fvue%3D1" });
  });

  it("sans adresse de retour, ou avec une adresse externe ou déguisée : /setup/2fa tout court", async () => {
    for (const next of [undefined, "/", "https://exemple.malveillant", "/\t/exemple.malveillant", "/setup/2fa"]) {
      const res = await login({ password: "mot-de-passe", next });
      expect(((await res.json()) as { next: string }).next, String(next)).toBe("/setup/2fa");
    }
  });

  it("mauvais mot de passe : 401, message unique, aucun cookie", async () => {
    const res = await login({ password: "faux", next: "/seo" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Identifiants invalides." });
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
