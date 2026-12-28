import { after, NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { createYoutubeClient, createYoutubeOAuthClient, explainYoutubeError, fetchMyChannel, YT_OAUTH_COOKIE } from "@/lib/youtube/google";
import { syncChannel, upsertOwnedChannel } from "@/lib/youtube/sync";

export const dynamic = "force-dynamic";

/** Étape 2 : Google revient avec un `code` → refresh token chiffré + chaîne enregistrée, puis première synchro en arrière-plan. */
export async function GET(req: NextRequest) {
  const back = (params: Record<string, string>, path = "/youtube") => {
    const url = new URL(path, getEnv().APP_URL);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = NextResponse.redirect(url);
    res.cookies.delete({ name: YT_OAUTH_COOKIE, path: "/api/oauth/youtube" });
    return res;
  };

  const q = req.nextUrl.searchParams;
  if (q.get("error")) return back({ error: q.get("error") === "access_denied" ? "Autorisation refusée sur l'écran Google." : `Google : ${q.get("error")}` });
  const state = q.get("state");
  const code = q.get("code");
  const saved = req.cookies.get(YT_OAUTH_COOKIE)?.value;
  if (!code || !state || !saved || !safeEqual(state, saved)) return back({ error: "Session de connexion expirée ou invalide. Recommencez la connexion de la chaîne." });

  try {
    const { tokens } = await createYoutubeOAuthClient().getToken(code);
    if (!tokens.refresh_token) {
      return back({ error: "Google n'a pas fourni d'autorisation de longue durée. Retirez l'accès de Mission Control dans votre compte Google (myaccount.google.com/permissions), puis réessayez." });
    }
    const scopes = tokens.scope ?? "";
    if (!scopes.includes("yt-analytics.readonly") || !/auth\/youtube(\.readonly|\.force-ssl)?(\s|$)/.test(scopes)) {
      return back({ error: "Il manque des autorisations : sur l'écran Google, cochez toutes les cases (YouTube et YouTube Analytics)." });
    }
    const info = await fetchMyChannel(createYoutubeClient(tokens.refresh_token));
    const channel = await upsertOwnedChannel(info, tokens.refresh_token, scopes);
    after(() => syncChannel(channel.id, { force: true }));
    return back({ connected: info.title }, `/youtube/${channel.id}`);
  } catch (err) {
    return back({ error: explainYoutubeError(err).message });
  }
}
