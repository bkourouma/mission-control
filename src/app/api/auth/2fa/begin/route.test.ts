import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";
import { POST } from "./route";

const isTwoFactorEnrolled = vi.fn<() => Promise<boolean>>();
const beginEnrollment = vi.fn();
vi.mock("@/lib/auth-config", () => ({
  isTwoFactorEnrolled: () => isTwoFactorEnrolled(),
  beginEnrollment: (account: string) => beginEnrollment(account),
}));

const env = { DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" };
const post = (mfa?: boolean) => {
  const headers: Record<string, string> = {};
  if (mfa !== undefined) headers.cookie = `${SESSION_COOKIE}=${signSession(newClaims(mfa), sessionSecret(env)!)}`;
  return POST(new Request("http://localhost:3000/api/auth/2fa/begin", { method: "POST", headers }));
};

beforeEach(() => {
  vi.stubEnv("DASHBOARD_PASSWORD", env.DASHBOARD_PASSWORD);
  vi.stubEnv("ENCRYPTION_KEY", env.ENCRYPTION_KEY);
  isTwoFactorEnrolled.mockReset();
  beginEnrollment.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/auth/2fa/begin", () => {
  it("sans session : 401", async () => {
    const res = await post();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Connecte-toi d'abord." });
  });

  it("déjà activée, session complète : 409 et retour au dashboard, la session reste", async () => {
    isTwoFactorEnrolled.mockResolvedValue(true);
    const res = await post(true);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "La double authentification est déjà activée.", next: "/" });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(beginEnrollment).not.toHaveBeenCalled();
  });

  it("déjà activée, session « mot de passe seul » périmée : 409, session effacée, reconnexion (pas de boucle via « / »)", async () => {
    isTwoFactorEnrolled.mockResolvedValue(true);
    const res = await post(false);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "La double authentification est déjà activée.", next: "/login" });
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`^${SESSION_COOKIE}=;.*Max-Age=0`, "i"));
    expect(beginEnrollment).not.toHaveBeenCalled();
  });

  it("pas encore activée : secret, lien otpauth et QR code", async () => {
    isTwoFactorEnrolled.mockResolvedValue(false);
    beginEnrollment.mockResolvedValue({ secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/Mission%20Control:dashboard?secret=JBSWY3DPEHPK3PXP" });
    const res = await post(false);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { secret: string; uri: string; qr: string };
    expect(body.secret).toBe("JBSWY3DPEHPK3PXP");
    expect(body.qr).toContain("<svg");
  });
});
