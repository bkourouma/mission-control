import { z } from "zod";
import { confirmEnrollment } from "@/lib/auth-config";
import { readSession, withSession } from "@/lib/auth-session";
import { apiHandler, HttpError, readJson } from "@/lib/http";
import { loginGuard } from "@/lib/login-guard";
import { clientIp } from "@/lib/session";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ code: z.string().min(6, "Saisis le code à 6 chiffres.").max(12) });

/** Confirme l'enrôlement avec un premier code. Renvoie les codes de secours (une seule fois) et ouvre la session complète. */
export const POST = apiHandler(async (req: Request) => {
  if (!readSession(req)) throw new HttpError(401, "Connecte-toi d'abord.");
  const ip = clientIp(req.headers);
  const gate = loginGuard.check(ip);
  if (!gate.ok) return Response.json({ error: `Trop d'essais. Réessaie dans ${Math.ceil(gate.retryAfterSeconds / 60)} min.` }, { status: 429 });

  const { code } = bodySchema.parse(await readJson(req));
  const recoveryCodes = await confirmEnrollment(code);
  if (!recoveryCodes) {
    loginGuard.fail(ip);
    throw new HttpError(400, "Code incorrect. Vérifie l'heure de ton téléphone et réessaie avec le code actuel.");
  }
  loginGuard.success(ip);
  return withSession(req, { ok: true, recoveryCodes }, true);
});
