import { describe, expect, it } from "vitest";
import { schemaOutilApi } from "./contrat";
import { GROUPE_NOYAU } from "./groupes";
import { tousLesOutils } from "./registre";

/**
 * Balayage automatique (lot 7) : le modèle ne voit que le noyau au départ. Quand un texte envoyé au modèle (description de
 * l'outil OU description d'un paramètre du schéma) cite un outil d'un AUTRE groupe non noyau, la citation doit être suivie de
 * « (groupe <groupe>, via charger_outils) ». Ce test empêche le défaut de revenir.
 */

function descriptions(valeur: unknown, sortie: string[] = []): string[] {
  if (Array.isArray(valeur)) for (const v of valeur) descriptions(v, sortie);
  else if (typeof valeur === "object" && valeur !== null) {
    for (const [cle, v] of Object.entries(valeur)) {
      if (cle === "description" && typeof v === "string") sortie.push(v);
      else descriptions(v, sortie);
    }
  }
  return sortie;
}

describe("références croisées entre groupes d'outils", () => {
  const outils = tousLesOutils();
  const groupeParNom = new Map(outils.map((o) => [o.nom, o.groupe] as const));
  const noms = [...groupeParNom.keys()].sort((a, b) => b.length - a.length);

  it("chaque citation d'un outil d'un autre groupe (hors noyau) porte la mention de son groupe", () => {
    const defauts: string[] = [];
    for (const outil of outils) {
      const api = schemaOutilApi(outil);
      for (const texte of descriptions(api)) {
        for (const cible of noms) {
          if (cible === outil.nom) continue;
          const groupe = groupeParNom.get(cible)!;
          if (groupe === GROUPE_NOYAU || groupe === outil.groupe) continue;
          const re = new RegExp(`(?<![a-z0-9_])${cible}(?![a-z0-9_])`, "g");
          for (const m of texte.matchAll(re)) {
            const suite = texte.slice(m.index + cible.length, m.index + cible.length + 80);
            if (!suite.startsWith(` (groupe ${groupe}, via charger_outils)`) && !suite.startsWith(` (groupe ${groupe}, via charger_outils`)) {
              defauts.push(`${outil.nom} cite ${cible} (groupe ${groupe}) sans mention : « …${texte.slice(Math.max(0, m.index - 30), m.index + cible.length + 40)}… »`);
            }
          }
        }
      }
    }
    expect(defauts).toEqual([]);
  });
});
