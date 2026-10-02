import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Session du dashboard : un cookie signé (HMAC-SHA256), sans état côté serveur.
 *
 * - `mfa: true`  → connexion complète (mot de passe + code à 6 chiffres) : accès à tout le dashboard.
 * - `mfa: false` → mot de passe seul, valable 15 min, uniquement pour enrôler la double authentification (/setup/2fa).
 *
 * La clé de signature dérive de ENCRYPTION_KEY et de DASHBOARD_PASSWORD : changer le mot de passe déconnecte tout le monde.
 * Ce fichier est sans dépendance (proxy.ts l'importe) : rien d'autre que node:crypto.
 */
export const SESSION_COOKIE = "mc_session";
export const FULL_SESSION_SECONDS = 30 * 24 * 3600; // 30 jours : le téléphone reste connecté
export const SETUP_SESSION_SECONDS = 15 * 60;

export type SessionClaims = { iat: number; exp: number; mfa: boolean };

const b64 = (b: Buffer) => b.toString("base64url");

/** Clé de signature, ou null si le dashboard n'a pas de mot de passe configuré. */
export function sessionSecret(env: Record<string, string | undefined> = process.env): Buffer | null {
  const password = env.DASHBOARD_PASSWORD;
  if (!password) return null;
  return createHmac("sha256", env.ENCRYPTION_KEY ?? "").update(`mission-control/session/v1|${password}`).digest();
}

export function signSession(claims: SessionClaims, secret: Buffer): string {
  const payload = b64(Buffer.from(JSON.stringify(claims)));
  const sig = b64(createHmac("sha256", secret).update(`v1.${payload}`).digest());
  return `v1.${payload}.${sig}`;
}

export function verifySession(token: string | undefined | null, secret: Buffer, nowMs = Date.now()): SessionClaims | null {
  if (!token) return null;
  const [version, payload, sig] = token.split(".");
  if (version !== "v1" || !payload || !sig) return null;
  const expected = createHmac("sha256", secret).update(`v1.${payload}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const c = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Partial<SessionClaims>;
    if (typeof c.iat !== "number" || typeof c.exp !== "number" || typeof c.mfa !== "boolean") return null;
    if (c.exp * 1000 <= nowMs) return null;
    return { iat: c.iat, exp: c.exp, mfa: c.mfa };
  } catch {
    return null;
  }
}

export function newClaims(mfa: boolean, nowMs = Date.now()): SessionClaims {
  const iat = Math.floor(nowMs / 1000);
  return { iat, exp: iat + (mfa ? FULL_SESSION_SECONDS : SETUP_SESSION_SECONDS), mfa };
}

/** Cookie « Secure » seulement en HTTPS (en local sur http://localhost, un cookie Secure serait refusé par certains navigateurs). */
export function isSecureRequest(headers: Headers, url: string): boolean {
  const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return proto ? proto === "https" : url.startsWith("https:");
}

export function cookieOptions(secure: boolean, maxAge: number) {
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge };
}

/** Adresse du visiteur telle que la transmet nginx (le conteneur n'est joignable que par lui et le réseau Docker interne). */
export function clientIp(headers: Headers): string {
  return headers.get("x-real-ip")?.trim() || headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "inconnue";
}
