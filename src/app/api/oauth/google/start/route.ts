import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { createOAuthClient, GMAIL_SCOPES, OAUTH_COOKIE } from "@/lib/email/gmail";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Étape 1 du branchement Gmail : envoie l'utilisateur sur l'écran de consentement Google.
 * `state` (jeton aléatoire, gardé dans un cookie) protège contre un callback forgé par un tiers.
 */
export const GET = apiHandler(async (req: NextRequest) => {
  const label = req.nextUrl.searchParams.get("label")?.trim().slice(0, 60) ?? "";
  const state = randomBytes(24).toString("base64url");

  let url: string;
  try {
    url = createOAuthClient().generateAuthUrl({
      access_type: "offline", // nous avons besoin d'un refresh token pour synchroniser sans toi
      prompt: "consent", // force Google à renvoyer le refresh token même si le compte était déjà autorisé
      scope: GMAIL_SCOPES,
      state,
    });
  } catch (err) {
    // Identifiants Google absents du .env : on revient sur la page Comptes avec un message clair (pas une page JSON brute).
    const back = new URL("/accounts", getEnv().APP_URL);
    back.searchParams.set("error", (err as Error).message);
    return NextResponse.redirect(back);
  }

  const res = NextResponse.redirect(url);
  res.cookies.set(OAUTH_COOKIE, JSON.stringify({ state, label }), {
    httpOnly: true,
    sameSite: "lax",
    secure: getEnv().APP_URL.startsWith("https://"),
    path: "/api/oauth/google",
    maxAge: 600,
  });
  return res;
});
