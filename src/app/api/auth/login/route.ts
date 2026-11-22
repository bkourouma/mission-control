import { z } from "zod";
import { isTwoFactorEnrolled, verifySecondFactor } from "@/lib/auth-config";
import { clearedSession, requireConfiguredPassword, safeNext, setupPath, withSession } from "@/lib/auth-session";
import { safeEqual } from "@/lib/auth";
import { apiHandler, HttpError, readJson } from "@/lib/http";
import { loginGuard } from "@/lib/login-guard";
import { clientIp } from "@/lib/session";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  password: z.string().min(1, "Saisis le mot de passe.").max(500),
  code: z.string().max(40).optional(),
  next: z.string().max(500).optional(),
});

const INVALID = "Identifiants invalides.";

/**
 * Connexion. Un seul message d'erreur, quelle que soit la cause (mot de passe, code) : pas d'indice pour un attaquant.
 *  1. Mot de passe seul : si la double authentification est active → { needCode: true } (rien n'est accordé) ;
 *     sinon → session courte pour enrôler la double authentification (/setup/2fa).
 *  2. Mot de passe + code (à 6 chiffres ou de secours) → session complète de 30 jours.
 */
export const POST = apiHandler(async (req: Request) => {
  requireConfiguredPassword();
  const ip = clientIp(req.headers);
  const gate = loginGuard.check(ip);
  if (!gate.ok) {
    return Response.json({ error: `Trop d'essais. Réessaie dans ${Math.ceil(gate.retryAfterSeconds / 60)} min.` }, { status: 429, headers: { "Retry-After": String(gate.retryAfterSeconds) } });
  }

  const { password, code, next } = bodySchema.parse(await readJson(req));
  const passwordOk = safeEqual(password, process.env.DASHBOARD_PASSWORD ?? "");
  if (!passwordOk) {
    loginGuard.fail(ip);
    throw new HttpError(401, INVALID);
  }

  const enrolled = await isTwoFactorEnrolled();
  if (!enrolled) {
    // En développement local, AUTH_2FA=off évite l'enrôlement (jamais en production).
    if (process.env.NODE_ENV !== "production" && process.env.AUTH_2FA === "off") {
      loginGuard.success(ip);
      return withSession(req, { ok: true, next: safeNext(next) }, true);
    }
    loginGuard.success(ip);
    return withSession(req, { ok: true, setup: true, next: setupPath(next) }, false);
  }

  if (!code?.trim()) return Response.json({ ok: false, needCode: true });
  if (!(await verifySecondFactor(code))) {
    loginGuard.fail(ip);
    throw new HttpError(401, INVALID);
  }
  loginGuard.success(ip);
  return withSession(req, { ok: true, next: safeNext(next) }, true);
});

/** Déconnexion de ce navigateur. */
export const DELETE = apiHandler(async (req: Request) => clearedSession(req));
