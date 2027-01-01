import { after, NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { upsertGmailAccount } from "@/lib/email/accounts";
import { describeMailError } from "@/lib/email/errors";
import { createOAuthClient, fetchGmailAddress, OAUTH_COOKIE } from "@/lib/email/gmail";
import { syncAccount } from "@/lib/email/sync";

export const dynamic = "force-dynamic";

/** Étape 2 : Google nous renvoie ici avec un `code` ; on l'échange contre un refresh token, chiffré puis stocké. */
export async function GET(req: NextRequest) {
  const back = (params: Record<string, string>) => {
    const url = new URL("/accounts", getEnv().APP_URL);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = NextResponse.redirect(url);
    res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/oauth/google" });
    return res;
  };

  const q = req.nextUrl.searchParams;
  if (q.get("error")) return back({ error: q.get("error") === "access_denied" ? "Autorisation refusée sur l'écran Google." : `Google : ${q.get("error")}` });

  let saved: { state?: string; label?: string } = {};
  try {
    saved = JSON.parse(req.cookies.get(OAUTH_COOKIE)?.value ?? "{}");
  } catch {
    /* cookie absent ou corrompu : traité ci-dessous */
  }
  const state = q.get("state");
  const code = q.get("code");
  if (!code || !state || !saved.state || !safeEqual(state, saved.state)) {
    return back({ error: "Session de connexion expirée ou invalide. Recommencez l'ajout du compte." });
  }

  try {
    const client = createOAuthClient();
    const { tokens } = await client.getToken(code);
    if (!tokens.refresh_token) {
      return back({
        error:
          "Google n'a pas fourni de jeton de longue durée. Retirez l'accès de Mission Control dans votre compte Google (myaccount.google.com/permissions) puis réessayez.",
      });
    }
    client.setCredentials(tokens);
    const email = await fetchGmailAddress(client);
    const account = await upsertGmailAccount({ label: saved.label || email, email, refreshToken: tokens.refresh_token });
    after(() => syncAccount(account.id));
    return back({ connected: email });
  } catch (err) {
    return back({ error: describeMailError(err) });
  }
}
