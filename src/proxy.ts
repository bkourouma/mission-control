import { NextResponse, type NextRequest } from "next/server";
import { checkBasicAuth, isSameOrigin } from "@/lib/auth";

/**
 * Garde d'entrée de tout le dashboard (Next.js 16 : « proxy », ex-« middleware »).
 *  1. CSRF : refuse les écritures venues d'un autre site.
 *  2. Mot de passe : si DASHBOARD_PASSWORD est défini, exige une authentification Basic (à servir en HTTPS !).
 * Les webhooks /api/ingest/* et l'API agent /api/agent/* ont leur propre contrôle par jeton Bearer.
 */
export function proxy(req: NextRequest) {
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (unsafe && !isSameOrigin(req.headers)) {
    return NextResponse.json({ error: "Origine non autorisée." }, { status: 403 });
  }

  const password = process.env.DASHBOARD_PASSWORD;
  if (!password || req.nextUrl.pathname.startsWith("/api/ingest/") || req.nextUrl.pathname.startsWith("/api/agent/")) return NextResponse.next();

  if (checkBasicAuth(req.headers.get("authorization"), password)) return NextResponse.next();
  return new NextResponse("Authentification requise.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Mission Control", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
