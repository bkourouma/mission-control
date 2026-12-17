/**
 * GROUPES D'OUTILS DU CHAT AVEC LE SUPERVISEUR SEO (lot 7). Liste FERMÉE : chaque outil du registre appartient à exactement un
 * groupe (`groupe` dans `definirOutil`). Le groupe `noyau` est toujours chargé ; les autres sont chargés à la demande du modèle
 * par l'outil `charger_outils` (voir `charger-outils.ts` et `groupes-etat.ts`).
 *
 * Pourquoi : les définitions des ~90 outils pèsent ~160 Ko (~68 000 jetons) et partaient à CHAQUE appel du modèle. Le modèle ne
 * reçoit plus que le noyau et les groupes qu'il a demandés ; le coût d'un appel simple est divisé par 5 à 10.
 *
 * SÉCURITÉ : un groupe n'est qu'une liste d'outils PROPOSÉS au modèle. Charger un groupe n'accorde AUCUN droit : l'exécution, la
 * validation des entrées, la confirmation, l'isolation par site et le masquage restent ceux du registre complet. Un appel à un
 * outil non chargé est refusé (`OUTIL_NON_CHARGE`) sans créer de ligne exécutable. Aucune écriture sensible dans le noyau
 * (vérifié par `registre.test.ts`).
 *
 * Fichier pur : aucun import, utilisable partout (contrat, registre, moteur, invite système, mesure).
 */

export interface DefinitionGroupe {
  /** Nom du groupe : snake/kebab en minuscules, tel que le modèle l'écrit dans `charger_outils`. */
  readonly nom: string;
  /** Libellé d'UNE ligne (affiché au modèle dans l'invite et dans la réponse de `charger_outils`). */
  readonly libelle: string;
  /** Vrai : toujours chargé, jamais à demander. */
  readonly toujoursCharge: boolean;
}

const definir = <const T extends readonly DefinitionGroupe[]>(groupes: T): T => groupes;

/** Les groupes, dans l'ordre d'affichage. Ajouter un groupe = ajouter une ligne ici (puis affecter des outils). */
export const GROUPES_OUTILS = definir([
  {
    nom: "noyau",
    libelle: "Noyau toujours chargé : sites, vue d'ensemble, recommandations, centre de pilotage, lecture générique des données, devis.",
    toujoursCharge: true,
  },
  {
    nom: "positions-mots-cles",
    libelle: "Positions Google, indice de visibilité (pourquoi il baisse), historique d'un mot-clé (avec ses pages classées), changements de page classée par Google (quand et vers quelle page), top 10 Google d'un mot-clé et ses changements d'un relevé à l'autre (qui est devant, qui est entré ou sorti), relevé du top 10 à la demande (payant, confirmé), relevés à confirmer ; ajout, retrait et remise en suivi des mots-clés.",
    toujoursCharge: false,
  },
  {
    nom: "trafic-audit",
    libelle: "Trafic, Search Console, visites, audit technique, vitesse, données structurées, indexation, lecture en direct d'une page et comparaison de deux pages, YouTube ; annotations des courbes.",
    toujoursCharge: false,
  },
  {
    nom: "concurrence-visibilite",
    libelle: "Concurrents, backlinks, visibilité dans les IA, robots et référents IA ; ajout et retrait de concurrents.",
    toujoursCharge: false,
  },
  {
    nom: "recommandations",
    libelle: "Une recommandation en détail (qui a fusionné sa pull request et quand) ; lecture d'une pull request (fichiers, diff, fusionnée par qui et quand, verdict du vérificateur) ; création, application, rejet, réouverture, marquage « faite ».",
    toujoursCharge: false,
  },
  {
    nom: "centre-autopilote",
    libelle: "Exécutions du centre, passages du superviseur, autopilote ; lancement d'actions, automatisation, fusion de pull requests.",
    toujoursCharge: false,
  },
  {
    nom: "taches-plan",
    libelle: "Tâches et idées SEO du plan d'actions : lecture, création, modification, idée transformée en tâche, idée écartée.",
    toujoursCharge: false,
  },
  {
    nom: "kanban-claude",
    libelle: "Projets, cartes kanban, runs et sessions Claude : lecture, création de cartes et de demandes à Claude, arrêt d'un run.",
    toujoursCharge: false,
  },
  {
    nom: "alertes-rapports",
    libelle: "Alertes SEO et système, rapports programmés ; règles et réglages d'alertes, alerte traitée.",
    toujoursCharge: false,
  },
  {
    nom: "redaction-contenu",
    libelle: "Rédaction : documents, score d'originalité, publications (WordPress) ; création d'un document.",
    toujoursCharge: false,
  },
  {
    nom: "documents",
    libelle: "Documents : fichiers joints par l'utilisateur (liste, lecture du texte extrait) ; documents de rédaction complets (création avec contenu, lecture entière, modification par nouvelle version, export md/docx/pdf).",
    toujoursCharge: false,
  },
  {
    nom: "reglages-depenses",
    libelle: "Dépenses IA et API, plafonds mensuels ; réglage d'un plafond.",
    toujoursCharge: false,
  },
  {
    nom: "suppressions",
    libelle: "Suppressions, archivage et déconnexions (irréversibles pour la plupart), avec les listes qui donnent les identifiants.",
    toujoursCharge: false,
  },
] as const);

/** Nom d'un groupe : union fermée (une faute de frappe dans `groupe` ne compile pas). */
export type GroupeOutil = (typeof GROUPES_OUTILS)[number]["nom"];

/** Groupe toujours chargé. */
export const GROUPE_NOYAU = "noyau" satisfies GroupeOutil;

/** Nom du méta-outil qui liste et active les groupes (`charger-outils.ts`), dans le noyau. */
export const NOM_CHARGER_OUTILS = "charger_outils";

/** Noms de tous les groupes. */
export const NOMS_GROUPES: readonly GroupeOutil[] = GROUPES_OUTILS.map((g) => g.nom);

/** Groupes que le modèle peut demander (tous sauf le noyau). */
export const NOMS_GROUPES_CHARGEABLES: readonly GroupeOutil[] = GROUPES_OUTILS.filter((g) => !g.toujoursCharge).map((g) => g.nom);

/** Vrai si la valeur est le nom exact d'un groupe connu. */
export function estGroupeOutil(valeur: unknown): valeur is GroupeOutil {
  return typeof valeur === "string" && (NOMS_GROUPES as readonly string[]).includes(valeur);
}

/** Libellé d'un groupe (une ligne), ou chaîne vide s'il est inconnu. */
export function libelleGroupe(nom: string): string {
  return GROUPES_OUTILS.find((g) => g.nom === nom)?.libelle ?? "";
}

/** Vrai si ce groupe est toujours chargé. */
export function estGroupeToujoursCharge(nom: string): boolean {
  return GROUPES_OUTILS.some((g) => g.nom === nom && g.toujoursCharge);
}

/**
 * Ensemble des groupes à proposer au modèle : le noyau, plus les groupes demandés (noms inconnus ignorés). Ordre de l'ensemble
 * sans importance : l'ordre des outils envoyés à l'API est celui du nom (voir `outilsPourApi`).
 */
export function groupesEffectifs(demandes: Iterable<string> = []): ReadonlySet<GroupeOutil> {
  const ensemble = new Set<GroupeOutil>([GROUPE_NOYAU]);
  for (const nom of demandes) if (estGroupeOutil(nom)) ensemble.add(nom);
  return ensemble;
}
