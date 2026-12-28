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

/**
 * Phrase de prudence sous « Pages importantes jamais lues » : certains jours, les passages ont dépassé le nombre de pages suivies en détail
 * et ont été regroupés. Vide (null) sans jour concerné.
 */
export function groupedDaysNote(groupedDays: number): string | null {
  if (!Number.isFinite(groupedDays) || groupedDays < 1) return null;
  const n = Math.floor(groupedDays);
  const lead = n === 1 ? "Sur 1 jour de la période, les passages ont dépassé" : `Sur ${n} jours de la période, les passages ont dépassé`;
  return `${lead} le nombre de pages suivies en détail : une page de cette liste a pu être lue ${n === 1 ? "ce jour-là" : "ces jours-là"}.`;
}

/** « Quoi faire ensuite » de l'écran Robots : la première situation qui s'applique, sans aucun calcul nouveau. */
export function nextStep(input: { hasData: boolean; errorHits: number; missedPages: number }): string {
  if (!input.hasData) return "Demandez à la personne qui administre votre site de mettre en place le suivi des robots (message prêt à copier ci-dessous).";
  if (input.errorHits > 0) return "Des robots ont reçu une erreur : ouvrez « Pages qui ont répondu par une erreur » et faites corriger ces pages.";
  if (input.missedPages > 0) return "Des pages très vues sur Google n'ont pas été lues par les robots d'IA : ajoutez des liens vers elles depuis vos autres pages.";
  return "Rien d'urgent. Après avoir publié ou modifié une page, signalez-la à Bing en bas de cet écran.";
}

/** Message à envoyer à l'administrateur du site pour mettre en place le suivi (aucune commande). */
export function adminRequest(domain: string | null, siteId: string): string {
  return `Bonjour, pouvez-vous mettre en place l'envoi automatique du journal des visites de ${domain ?? "notre site"} vers Mission Control, pour suivre les robots ? La marche à suivre est dans la notice de mise en service, rubrique « Passages des robots ». Identifiant du site : ${siteId}. Merci.`;
}
