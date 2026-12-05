/** Aides pures de l'écran « Robots ». */

export type StatusTone = "ok" | "redirect" | "client" | "server";

export function statusTone(status: number): StatusTone {
  if (status >= 500) return "server";
  if (status >= 400) return "client";
  if (status >= 300) return "redirect";
  return "ok";
}

export function statusLabel(status: number): string {
  if (status >= 500) return "Erreur du serveur";
  if (status >= 400) return status === 404 ? "Page introuvable" : status === 403 || status === 401 ? "Accès refusé" : status === 429 ? "Trop de requêtes" : "Erreur de la demande";
  if (status >= 300) return "Redirection";
  return "Réussi";
}

export const isErrorStatus = (status: number) => status >= 400;

/** « 2026-12-05 » → « 05/12/2026 » ; « — » si absent. */
export function formatDay(day: string | null): string {
  if (!day) return "—";
  const [y, m, d] = day.split("-");
  return y && m && d ? `${d}/${m}/${y}` : "—";
}

/** Adresse de la page : le chemin, sur le domaine du site, pour un lien sûr (http/https uniquement). */
export function pageUrl(domain: string | null, path: string): string | null {
  if (!domain) return null;
  const host = domain.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!host) return null;
  return `https://${host}${path}`;
}
