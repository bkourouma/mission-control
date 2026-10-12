import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { apiHandler } from "@/lib/http";
import { createYoutubeOAuthClient, YT_OAUTH_COOKIE, YT_READ_SCOPES, YT_WRITE_SCOPE } from "@/lib/youtube/google";

export const dynamic = "force-dynamic";

/**
 * Étape 1 du branchement d'une chaîne YouTube : écran de consentement Google (lecture seule par défaut).
 * `?write=1` demande en plus le droit de modifier les vidéos (publication des titres traduits). Si le compte gère plusieurs
 * chaînes (comptes de marque), Google demande laquelle relier : on recommence pour chaque chaîne.
 */
export const GET = apiHandler(async (req: NextRequest) => {
  const write = req.nextUrl.searchParams.get("write") === "1";
  const state = randomBytes(24).toString("base64url");
  let url: string;
  try {
    url = createYoutubeOAuthClient().generateAuthUrl({
      access_type: "offline", // refresh token : le worker relit la chaîne sans toi
      prompt: "consent select_account", // choisir la chaîne (compte de marque) et toujours renvoyer le refresh token
      scope: write ? [...YT_READ_SCOPES, YT_WRITE_SCOPE] : YT_READ_SCOPES,
      state,
    });
  } catch (err) {
    const back = new URL("/youtube", getEnv().APP_URL);
    back.searchParams.set("error", (err as Error).message);
    return NextResponse.redirect(back);
  }
  const res = NextResponse.redirect(url);
  res.cookies.set(YT_OAUTH_COOKIE, state, { httpOnly: true, sameSite: "lax", secure: getEnv().APP_URL.startsWith("https://"), path: "/api/oauth/youtube", maxAge: 600 });
  return res;
});
