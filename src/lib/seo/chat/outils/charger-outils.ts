/**
 * MÉTA-OUTIL `charger_outils` (lot 7) : liste les groupes d'outils et active ceux que le modèle demande pour la suite de la
 * conversation. Créé par une FABRIQUE (le registre l'instancie avec son catalogue) : aucun import du registre ici, donc aucun
 * import circulaire.
 *
 * - LECTURE, aucune confirmation, coût 0, groupe `noyau` (toujours proposé) ;
 * - n'écrit RIEN en base : l'activation est portée par la ligne d'appel `REUSSI` elle-même (entrées stockées), relue par
 *   `groupesChargesDeConversation` ; un appel refusé (`ECHOUE`) n'active rien ;
 * - ATOMIQUE : un seul nom inconnu, ou `noyau`, et aucun groupe n'est activé (échec `ENTREES_INVALIDES`) ;
 * - ce n'est PAS un moyen d'invoquer un outil : il renvoie des noms, jamais un résultat d'outil, et charger un groupe n'accorde
 *   aucun droit (validation, confirmation, isolation par site et masquage restent ceux du registre complet) ;
 * - messages d'échec écrits par le serveur, sans recopier les noms reçus (texte venu du modèle).
 */
import { z } from "zod";
import { CONFIRMATION_JAMAIS, definirOutil, echec, reussite, type OutilLecture } from "./contrat";
import { GROUPE_NOYAU, NOM_CHARGER_OUTILS, NOMS_GROUPES, NOMS_GROUPES_CHARGEABLES, type GroupeOutil } from "./groupes";
import { groupesChargesDeConversation } from "./groupes-etat";

/** Une entrée du catalogue des groupes : nom, libellé d'une ligne, outils (noms triés). */
export interface EntreeCatalogue {
  readonly nom: GroupeOutil;
  readonly libelle: string;
  readonly toujoursCharge: boolean;
  readonly outils: readonly string[];
}

export interface DepsChargerOutils {
  /** Catalogue des groupes (ordre de `GROUPES_OUTILS`), lu à chaque appel. */
  catalogue(): readonly EntreeCatalogue[];
  /** Groupe d'un outil du registre complet (`undefined` si inconnu). */
  groupeDe(nom: string): string | undefined;
}

/** Nombre maximal de noms acceptés dans un appel (doublons compris). */
export const GROUPES_DEMANDES_MAX = 20;
const NOM_GROUPE_MAX = 60;

const schemaChargerOutils = z.object({
  groupes: z
    .array(z.string().max(NOM_GROUPE_MAX))
    .max(GROUPES_DEMANDES_MAX)
    .nullable()
    .describe("Noms des groupes à activer (ex. [\"positions-mots-cles\"]). null ou [] : lister les groupes sans rien activer."),
});

export type EntreesChargerOutils = z.infer<typeof schemaChargerOutils>;

export interface GroupeListe {
  readonly nom: string;
  readonly libelle: string;
  readonly charge: boolean;
  readonly outils: readonly string[];
}

export type DonneesChargerOutils =
  | { readonly mode: "liste"; readonly groupes: readonly GroupeListe[]; readonly consigne: string }
  | { readonly mode: "activation"; readonly groupesActives: ReadonlyArray<{ readonly nom: string; readonly outils: readonly string[] }>; readonly consigne: string };

export const DESCRIPTION_CHARGER_OUTILS =
  "Appelle-le quand tu as besoin d'un outil absent de ta liste. Sans groupes (null ou []) : liste les groupes d'outils " +
  "(nom, libellé, déjà chargé ou non, noms des outils). Avec groupes : les active pour la suite de la conversation ; leurs outils " +
  "apparaissent dans ta liste dès l'étape suivante. Groupes : " +
  NOMS_GROUPES_CHARGEABLES.join(", ") +
  ". Le noyau est toujours chargé. N'exécute aucun outil et n'accorde aucun droit : les écritures restent soumises à confirmation.";

/** Message d'échec (écrit par le serveur, sans les noms reçus). */
export function messageGroupesInvalides(invalides: number, total: number): string {
  return (
    `Groupe inconnu ou non chargeable (${invalides} sur ${total}) : aucun groupe activé. ` +
    `Groupes valides : ${NOMS_GROUPES_CHARGEABLES.join(", ")}. Le noyau est toujours chargé, inutile de le demander.`
  );
}

const CONSIGNE_LISTE = "Appelle charger_outils avec les noms des groupes utiles pour activer leurs outils. N'invente aucun outil.";
const CONSIGNE_ACTIVATION =
  "Ces outils sont dans ta liste dès ta prochaine étape. Charger un groupe n'exécute rien et n'accorde aucun droit : les écritures restent soumises à confirmation.";

/** Fabrique du méta-outil (instancié par le registre avec son catalogue). */
export function creerOutilChargerOutils(deps: DepsChargerOutils): OutilLecture<EntreesChargerOutils, DonneesChargerOutils> {
  return definirOutil({
    nom: NOM_CHARGER_OUTILS,
    groupe: GROUPE_NOYAU,
    libelle: "Chargement d'outils",
    description: DESCRIPTION_CHARGER_OUTILS,
    genre: "LECTURE",
    confirmation: CONFIRMATION_JAMAIS,
    schema: schemaChargerOutils,
    resumer: (e) => (e.groupes && e.groupes.length > 0 ? `Chargement de ${e.groupes.length} groupe(s) d'outils` : "Liste des groupes d'outils"),
    executer: async (entrees, contexte) => {
      const demandes = entrees.groupes ?? [];
      const catalogue = deps.catalogue();
      if (demandes.length === 0) {
        const charges = await groupesChargesDeConversation(contexte.prisma, contexte.conversationId, (nom) => deps.groupeDe(nom));
        const groupes = catalogue.map((g) => ({ nom: g.nom, libelle: g.libelle, charge: g.toujoursCharge || charges.has(g.nom), outils: g.outils }));
        return reussite<DonneesChargerOutils>({ mode: "liste", groupes, consigne: CONSIGNE_LISTE }, `${groupes.length} groupes d'outils listés`);
      }
      // Noms EXACTS (pas de nettoyage) : l'état relit les entrées stockées avec la même règle (`groupesDemandesDans`).
      const uniques = [...new Set(demandes)];
      const chargeables = NOMS_GROUPES_CHARGEABLES as readonly string[];
      const invalides = uniques.filter((n) => !chargeables.includes(n)).length;
      if (invalides > 0) return echec("ENTREES_INVALIDES", messageGroupesInvalides(invalides, uniques.length));
      // Ordre stable (celui de GROUPES_OUTILS), indépendant de l'ordre de la demande.
      const actives = (NOMS_GROUPES as readonly string[])
        .filter((n) => uniques.includes(n))
        .map((nom) => ({ nom, outils: catalogue.find((g) => g.nom === nom)?.outils ?? [] }));
      return reussite<DonneesChargerOutils>(
        { mode: "activation", groupesActives: actives, consigne: CONSIGNE_ACTIVATION },
        `Groupes activés : ${actives.map((g) => g.nom).join(", ")}`,
      );
    },
  });
}
