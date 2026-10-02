import { NextResponse } from "next/server";
import { HttpError } from "@/lib/http";
import {
  cookieOptions,
  FULL_SESSION_SECONDS,
  isSecureRequest,
  newClaims,
  SESSION_COOKIE,
  SETUP_SESSION_SECONDS,
  sessionSecret,
  signSession,
  verifySession,
  type SessionClaims,
} from "@/lib/session";

/** Session présentée par la requête (cookie valide), ou null. Utilisé par les routes /api/auth/*. */
export function readSession(req: Request): SessionClaims | null {
  const secret = sessionSecret();
  if (!secret) return null;
  const cookie = req.headers.get("cookie") ?? "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return verifySession(m ? decodeURIComponent(m[1]) : null, secret);
}

export function requireConfiguredPassword(): Buffer {
  const secret = sessionSecret();
  if (!secret) throw new HttpError(400, "Aucun mot de passe n'est configuré (DASHBOARD_PASSWORD).");
  return secret;
}

/** Réponse JSON + cookie de session (`mfa: true` = connexion complète, sinon session courte d'enrôlement). */
export function withSession(req: Request, body: unknown, mfa: boolean, init?: ResponseInit): NextResponse {
  const secret = requireConfiguredPassword();
  const res = NextResponse.json(body, init);
  res.cookies.set(SESSION_COOKIE, signSession(newClaims(mfa), secret), cookieOptions(isSecureRequest(req.headers, req.url), mfa ? FULL_SESSION_SECONDS : SETUP_SESSION_SECONDS));
  return res;
}

export function clearedSession(req: Request, body: unknown = { ok: true }): NextResponse {
  const res = NextResponse.json(body);
  res.cookies.set(SESSION_COOKIE, "", cookieOptions(isSecureRequest(req.headers, req.url), 0));
  return res;
}

/** Adresse de retour après connexion : uniquement un chemin interne (jamais d'adresse externe : redirection ouverte). */
export function safeNext(value: unknown): string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\") && !value.startsWith("/login") ? value : "/";
}
