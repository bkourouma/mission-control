import QRCode from "qrcode";
import { isTwoFactorEnrolled, beginEnrollment } from "@/lib/auth-config";
import { clearedSession, readSession } from "@/lib/auth-session";
import { apiHandler, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

const ALREADY = "La double authentification est déjà activée.";

/** Démarre l'enrôlement : secret + QR code (SVG). Réservé à une session connectée par mot de passe, et seulement tant que la double authentification n'est pas active. */
export const POST = apiHandler(async (req: Request) => {
  const session = readSession(req);
  if (!session) throw new HttpError(401, "Connecte-toi d'abord.");
  if (await isTwoFactorEnrolled()) {
    // Session complète : retour au dashboard. Session « mot de passe seul » ouverte avant l'activation (autre onglet,
    // autre appareil) : elle ne donne plus accès à rien, on l'efface pour une reconnexion avec le code
    // (sinon /setup/2fa → « / » → /setup/2fa en boucle).
    return session.mfa ? Response.json({ error: ALREADY, next: "/" }, { status: 409 }) : clearedSession(req, { error: ALREADY, next: "/login" }, { status: 409 });
  }
  const { secret, uri } = await beginEnrollment("dashboard");
  const qr = await QRCode.toString(uri, { type: "svg", margin: 1, width: 224, color: { dark: "#000000", light: "#ffffff" } });
  return Response.json({ secret, uri, qr });
});
