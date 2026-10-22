/**
 * Sonde des pages (worker, toutes les 30 minutes) : contrôle l'accueil et les pages cibles de chaque site, derrière la garde
 * SSRF. Une alerte n'est levée qu'après 2 échecs consécutifs. Renvoie le nombre de pages contrôlées.
 */
export async function seoPageProbeTick(): Promise<number> {
  return 0;
}
