/**
 * Plusieurs lieux pour un même mot-clé (décision H70, lot 18) : fonctions PURES (aucun accès base ni réseau).
 *
 * Un site peut suivre la même requête dans plusieurs lieux (ville et pays, ou deux pays) : chaque lieu est une ligne
 * SeoKeyword, unique par (site, requête, `placeKey`). `placeKey` vaut le code de lieu propre du mot-clé, ou 0 pour le lieu
 * du site (`locationCode` nul).
 *
 * Deux lignes désignent le MÊME lieu quand leur lieu effectif est le même : le lieu propre du mot-clé, à défaut celui du site.
 * Ainsi « suivi au lieu du site » et « suivi avec le code du pays du site » sont un seul et même suivi (pas de relevé payé
 * deux fois). La langue reste hors du lieu : un mot-clé et un lieu n'ont qu'une langue.
 */

/** `placeKey` du lieu du site (mot-clé sans lieu propre). Aucun code de lieu DataForSEO ne vaut 0. */
export const SITE_PLACE_KEY = 0;

/** Valeur de `SeoKeyword.placeKey` pour un `locationCode` donné (nul = lieu du site = 0). */
export function keywordPlaceKey(locationCode: number | null | undefined): number {
  return locationCode ?? SITE_PLACE_KEY;
}

/** Lieu effectif d'un mot-clé : son lieu propre, sinon celui du site (null si le pays du site est inconnu). */
export function effectiveLocationCode(locationCode: number | null | undefined, siteLocationCode: number | null): number | null {
  return locationCode ?? siteLocationCode;
}

/** Identifiant « requête + lieu effectif » : deux lignes de même identifiant suivent la même chose (doublon payant). */
export function queryPlaceId(query: string, locationCode: number | null | undefined, siteLocationCode: number | null): string {
  return `${query}\u0000${effectiveLocationCode(locationCode, siteLocationCode) ?? ""}`;
}

interface RankableRow {
  id: string;
  status: string;
  locationCode: number | null;
  createdAt?: Date;
}

const STATUS_RANK: Record<string, number> = { TRACKED: 0, PROPOSED: 1, REJECTED: 2 };

/**
 * Ordre de préférence DÉTERMINISTE entre plusieurs lignes d'une même requête (quand un écran ou un calcul n'en veut
 * qu'une) : suivie d'abord, puis celle du lieu du site (sans lieu propre, ou avec le code du pays du site), puis la plus
 * ancienne, puis l'identifiant.
 */
export function compareKeywordRows(a: RankableRow, b: RankableRow, siteLocationCode: number | null): number {
  const status = (STATUS_RANK[a.status] ?? 3) - (STATUS_RANK[b.status] ?? 3);
  if (status !== 0) return status;
  const atSite = (r: RankableRow) => (r.locationCode === null || (siteLocationCode !== null && r.locationCode === siteLocationCode) ? 0 : 1);
  const place = atSite(a) - atSite(b);
  if (place !== 0) return place;
  const time = (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
  if (time !== 0) return time;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Une ligne par requête quand seuls le statut et l'ordre d'arrivée sont connus (écrans qui reçoivent des listes déjà triées) :
 * suivie, puis proposée, puis écartée (même ordre que `compareKeywordRows`) ; à statut égal, la première reçue.
 */
export function byQueryPreferringStatus<T extends { query: string; status: string }>(rows: readonly T[]): Map<string, T> {
  const out = new Map<string, T>();
  for (const row of rows) {
    const current = out.get(row.query);
    if (!current || (STATUS_RANK[row.status] ?? 3) < (STATUS_RANK[current.status] ?? 3)) out.set(row.query, row);
  }
  return out;
}

/** Une ligne par requête, choisie par `compareKeywordRows` (ordre d'entrée sans effet sur le résultat). */
export function preferredRowByQuery<T extends RankableRow & { query: string }>(rows: readonly T[], siteLocationCode: number | null): Map<string, T> {
  const out = new Map<string, T>();
  for (const row of rows) {
    const current = out.get(row.query);
    if (!current || compareKeywordRows(row, current, siteLocationCode) < 0) out.set(row.query, row);
  }
  return out;
}
