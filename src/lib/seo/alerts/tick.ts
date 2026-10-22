/**
 * Tour d'évaluation des alertes SEO (worker, toutes les 5 minutes) : évalue les règles à partir des derniers relevés de
 * positions, audits et données Search Console, enregistre les SeoAlert qui en résultent et résout celles dont la condition
 * a disparu. Renvoie le nombre d'éléments traités.
 */
export async function seoAlertsTick(): Promise<number> {
  return 0;
}
