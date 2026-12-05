/**
 * Coût RÉELLEMENT facturé avant un échec, porté par l'erreur elle-même (propriété non énumérable, symbole partagé).
 * Sert au journal du centre de pilotage : un relevé qui échoue après un appel payé affiche ce qui a été payé, pas le devis.
 * Module pur, sans dépendance.
 */

const CLE = Symbol.for("mission-control.coutFactureUsd");

/** Attache (ou remplace) le coût facturé à une erreur objet ; renvoie la même erreur. Sans effet sur une valeur non objet. */
export function avecCoutFacture<E>(err: E, usd: number): E {
  if (typeof err === "object" && err !== null && Number.isFinite(usd) && usd >= 0) {
    Object.defineProperty(err, CLE, { value: usd, enumerable: false, configurable: true, writable: true });
  }
  return err;
}

/** Coût facturé porté par l'erreur, ou null s'il est inconnu. */
export function coutFactureDe(err: unknown): number | null {
  if (typeof err !== "object" || err === null) return null;
  const v = (err as Record<symbol, unknown>)[CLE];
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/** Recopie le coût facturé de `source` vers `cible` (erreur traduite) ; renvoie `cible`. */
export function transmettreCoutFacture<E>(source: unknown, cible: E): E {
  const c = coutFactureDe(source);
  return c === null ? cible : avecCoutFacture(cible, c);
}
