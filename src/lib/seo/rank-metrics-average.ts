/**
 * Position moyenne : UNE SEULE définition pour tous les écrans (Positions, Concurrents) : la moyenne des positions des mots-clés
 * CLASSÉS uniquement. Les non classés (position `null`, « Hors top 100 ») sont exclus, jamais comptés pour 100. Toute moyenne affichée
 * doit déclarer sa base : « N classés sur M ». PUR : aucun import de Prisma ni de Node.
 */

export interface RankedAverage {
  /** Moyenne des positions classées, 1 décimale ; null si aucun mot-clé n'est classé. */
  value: number | null;
  /** Mots-clés classés (position non nulle). */
  ranked: number;
  /** Mots-clés relevés (classés ou non). */
  total: number;
}

/** Définition affichée en infobulle de toute position moyenne. */
export const RANKED_AVERAGE_DEFINITION =
  "Moyenne des positions des seuls mots-clés classés dans les 100 premiers résultats : les mots-clés « Hors top 100 » sont exclus, pas comptés pour 100.";

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Moyenne des positions classées d'une liste de relevés (`null`/`undefined` = non classé). */
export function rankedAverage(positions: readonly (number | null | undefined)[]): RankedAverage {
  let sum = 0;
  let ranked = 0;
  for (const p of positions) {
    if (typeof p === "number" && Number.isFinite(p)) {
      sum += p;
      ranked++;
    }
  }
  return { value: ranked > 0 ? round1(sum / ranked) : null, ranked, total: positions.length };
}

/** « 2 non mesurés, exclus du calcul » ; chaîne vide quand rien n'est exclu. */
export function excludedLabel(count: number | undefined): string {
  if (!count) return "";
  return count > 1 ? `${count} non mesurés, exclus du calcul` : "1 non mesuré, exclu du calcul";
}

/** « 3 classés sur 5 » ; « aucun classé sur 5 » ; « aucun mot-clé relevé » quand `total` est nul. */
export function rankedBasisLabel(basis: { ranked: number; total: number; excluded?: number }): string {
  const excluded = excludedLabel(basis.excluded);
  if (excluded) return basis.total <= 0 ? excluded : `${rankedBasisLabel({ ranked: basis.ranked, total: basis.total })} · ${excluded}`;
  if (basis.total <= 0) return "aucun mot-clé relevé";
  if (basis.ranked <= 0) return `aucun classé sur ${basis.total}`;
  return `${basis.ranked} ${basis.ranked > 1 ? "classés" : "classé"} sur ${basis.total}`;
}
