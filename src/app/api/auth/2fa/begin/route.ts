import QRCode from "qrcode";
import { isTwoFactorEnrolled, beginEnrollment } from "@/lib/auth-config";
import { readSession } from "@/lib/auth-session";
import { apiHandler, HttpError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Démarre l'enrôlement : secret + QR code (SVG). Réservé à une session connectée par mot de passe, et seulement tant que la double authentification n'est pas active. */
export const POST = apiHandler(async (req: Request) => {
  if (!readSession(req)) throw new HttpError(401, "Connecte-toi d'abord.");
  if (await isTwoFactorEnrolled()) throw new HttpError(409, "La double authentification est déjà activée.");
  const { secret, uri } = await beginEnrollment("dashboard");
  const qr = await QRCode.toString(uri, { type: "svg", margin: 1, width: 224, color: { dark: "#000000", light: "#ffffff" } });
  return Response.json({ secret, uri, qr });
});
