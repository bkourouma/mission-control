#!/usr/bin/env node
/**
 * Fabrique un cookie de session COMPLET (mot de passe + 2FA) pour la recette locale, à partir de DASHBOARD_PASSWORD et
 * ENCRYPTION_KEY posées dans l'environnement du serveur de recette (mêmes valeurs des deux côtés). Reprend à l'identique
 * la signature de src/lib/session.ts (HMAC-SHA256). Valeurs de TEST uniquement : jamais le vrai mot de passe.
 *
 *   DASHBOARD_PASSWORD=recette-local ENCRYPTION_KEY=cle-de-recette node scripts/chat-recette/cookie-session.mjs
 */
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";

const b64 = (b) => b.toString("base64url");

export function fabriquerCookie(env = process.env, maintenantMs = Date.now()) {
  const mdp = env.DASHBOARD_PASSWORD;
  if (!mdp) throw new Error("DASHBOARD_PASSWORD absent : sans lui le dashboard local est ouvert et aucun cookie n'est nécessaire.");
  const secret = createHmac("sha256", env.ENCRYPTION_KEY ?? "").update(`mission-control/session/v1|${mdp}`).digest();
  const iat = Math.floor(maintenantMs / 1000);
  const payload = b64(Buffer.from(JSON.stringify({ iat, exp: iat + 24 * 3600, mfa: true })));
  const signature = b64(createHmac("sha256", secret).update(`v1.${payload}`).digest());
  return { nom: "mc_session", valeur: `v1.${payload}.${signature}` };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { nom, valeur } = fabriquerCookie();
    console.log(`Cookie : ${nom}=${valeur}`);
    console.log(`À coller dans la console du navigateur sur http://localhost:3105 puis recharger :\ndocument.cookie = "${nom}=${valeur}; path=/; max-age=86400"`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
