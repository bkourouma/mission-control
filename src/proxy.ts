import { NextResponse, type NextRequest } from "next/server";
import { isSameOrigin } from "@/lib/auth";
import { SESSION_COOKIE, sessionSecret, verifySession } from "@/lib/session";

/**
 * Garde d'entrée de tout le dashboard (Next.js 16 : « proxy », ex-« middleware »).
 *  1. CSRF : refuse les écritures venues d'un autre site.
 *  2. Connexion : mot de passe + code à 6 chiffres (double authentification), session par cookie signé (src/lib/session.ts).
 *     En production, sans DASHBOARD_PASSWORD, tout est refusé (jamais de dashboard ouvert par oubli de configuration).
 * Les webhooks /api/ingest/*, l'API agent /api/agent/* et /api/seo/superviseur/pr-status ont leur propre contrôle par jeton Bearer.
 * Seule exception au contrôle d'origine : POST/OPTIONS vers /api/ingest/web-vitals/{clé de 32 caractères}, appelé par le script public /mc-vitals.js depuis les sites clients (la clé est vérifiée par la route).
 */

/** Accessibles sans session : la connexion elle-même, les fichiers d'installation de l'appli (manifeste, icônes, sans donnée sensible) et la réponse aux invitations (/rsvp : le jeton aléatoire du lien fait office de clé, la page ne montre que l'invité et l'événement). */
const PUBLIC_PREFIXES = ["/login", "/api/auth/", "/manifest.webmanifest", "/pwa-icon/", "/rsvp/", "/api/rsvp/"];
/** Fichiers publics accessibles sans session, au chemin exact (ni sous-chemin ni variante) : le script de mesure de vitesse posé sur les sites clients. */
const PUBLIC_EXACT = ["/mc-vitals.js"];
/** Réception des mesures de vitesse des sites clients : clé de 32 caractères, rien d'autre (ni sous-chemin, ni barre finale). */
const WEB_VITALS_INGEST = /^\/api\/ingest\/web-vitals\/[A-Za-z0-9_-]{32}$/;
/** `/api/seo/superviseur/pr-status` : instantané des PR poussé par le relais (jeton AGENT_TOKEN vérifié par la route). `/api/health` : sonde de santé vérifiée par jeton Bearer ou session. Les autres routes du superviseur restent derrière la session. */
const BEARER_PREFIXES = ["/api/ingest/", "/api/agent/", "/api/seo/superviseur/pr-status", "/api/health"];
/** Avec une session « mot de passe seul » (pas encore de code), seul l'enrôlement de la double authentification est permis. */
const SETUP_PREFIXES = ["/setup/2fa"];

/** « /x/ » = tout ce qui est dessous ; « /x » = cette page exactement (et ses sous-chemins). */
const startsWithAny = (path: string, prefixes: string[]) => prefixes.some((p) => (p.endsWith("/") ? path.startsWith(p) : path === p || path.startsWith(`${p}/`)));

export function proxy(req: NextRequest) {
  if ((req.method === "POST" || req.method === "OPTIONS") && WEB_VITALS_INGEST.test(req.nextUrl.pathname)) return NextResponse.next();
  const unsafe = !["GET", "HEAD", "OPTIONS"].includes(req.method);
  if (unsafe && !isSameOrigin(req.headers)) {
    return NextResponse.json({ error: "Origine non autorisée." }, { status: 403 });
  }

  const path = req.nextUrl.pathname;
  if (startsWithAny(path, BEARER_PREFIXES)) return NextResponse.next();

  const secret = sessionSecret();
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      return new NextResponse("DASHBOARD_PASSWORD n'est pas configuré : accès refusé.", { status: 503 });
    }
    return NextResponse.next(); // développement local sans mot de passe
  }

  if (PUBLIC_EXACT.includes(path) || startsWithAny(path, PUBLIC_PREFIXES)) return NextResponse.next();

  const session = verifySession(req.cookies.get(SESSION_COOKIE)?.value, secret);
  if (session?.mfa) return NextResponse.next();
  if (session && startsWithAny(path, SETUP_PREFIXES)) return NextResponse.next();

  if (path.startsWith("/api/")) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });

  const target = session ? "/setup/2fa" : `/login${path === "/" ? "" : `?next=${encodeURIComponent(path + req.nextUrl.search)}`}`;
  const res = NextResponse.redirect(publicUrl(req, target));
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** Adresse vue par le navigateur (nginx transmet l'hôte et le protocole d'origine) : Next exige une adresse absolue pour rediriger. */
function publicUrl(req: NextRequest, target: string): URL {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || req.nextUrl.protocol.replace(":", "");
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host") || req.nextUrl.host;
  return new URL(target, `${proto}://${host}`);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
