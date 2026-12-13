/** Logique pure du suivi de défilement du fil : rester collé en bas tant que l'utilisateur n'a pas remonté. */

export const SEUIL_BAS_PX = 48;

export type ActionDefilement = "suivre" | "rien";

/** Vrai si la distance au bas du contenu est inférieure ou égale au seuil. */
export function estEnBas(scrollTop: number, clientHeight: number, scrollHeight: number, seuilPx: number = SEUIL_BAS_PX): boolean {
  return scrollHeight - scrollTop - clientHeight <= seuilPx;
}

/** Suivre le flux : l'utilisateur était en bas avant le changement et le contenu a changé. */
export function doitSuivre(enBasAvant: boolean, contenuChange: boolean): boolean {
  return enBasAvant && contenuChange;
}

export function actionDefilement(args: { enBasAvant: boolean; contenuChange: boolean }): ActionDefilement {
  return doitSuivre(args.enBasAvant, args.contenuChange) ? "suivre" : "rien";
}

/**
 * Le bouton « Aller en bas » n'apparaît que si l'utilisateur n'est pas en bas, qu'il y ait ou non du contenu nouveau
 * (le second paramètre est réservé à un habillage : il ne change pas la visibilité).
 */
export function afficherBoutonBas(enBas: boolean, aDuContenuNouveau: boolean = false): boolean {
  void aDuContenuNouveau;
  return !enBas;
}
