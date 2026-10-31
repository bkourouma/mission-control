/**
 * Erreur levée par une fonction du contrat de l'autopilote dont le corps n'est pas encore écrit. Les étapes du cycle ne la lèvent jamais :
 * tant qu'elles ne sont pas écrites, elles renvoient un résultat neutre (voir `cycle.ts`).
 */
export class NonImplemente extends Error {
  constructor(readonly fonction: string) {
    super(`Non implémenté : ${fonction}.`);
    this.name = "NonImplemente";
  }
}
