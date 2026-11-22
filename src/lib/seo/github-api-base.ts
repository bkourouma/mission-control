/**
 * Base de l'API GitHub, lue à un seul endroit. Garde-fou de sécurité : le jeton GitHub ne doit jamais partir ailleurs
 * que vers `https://api.github.com` ou la boucle locale (faux GitHub des tests e2e : `GITHUB_API_URL=http://127.0.0.1:<port>`).
 * En production, `GITHUB_API_URL` est ignorée complètement : une valeur locale laissée par erreur enverrait le vrai jeton
 * en HTTP clair vers un port local et casserait tous les appels GitHub.
 */
export const GITHUB_API_PUBLIC = "https://api.github.com";

const HOTES_LOCAUX = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function githubApiBase(env: NodeJS.ProcessEnv = process.env): string {
  if (env.NODE_ENV === "production") return GITHUB_API_PUBLIC;
  const brut = (env.GITHUB_API_URL ?? "").trim();
  if (!brut) return GITHUB_API_PUBLIC;
  try {
    const u = new URL(brut);
    if ((u.protocol === "http:" || u.protocol === "https:") && HOTES_LOCAUX.has(u.hostname) && !u.username && !u.password) {
      return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
    }
  } catch {
    // URL invalide : base publique.
  }
  return GITHUB_API_PUBLIC;
}
