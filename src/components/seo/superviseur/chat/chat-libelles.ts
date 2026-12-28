/**
 * Libellés de l'écran « Discussion » (français, typographie française : espace insécable avant « : », « ? », « ! » et dans les
 * guillemets « »). Un seul fichier, comme les autres écrans du centre.
 */

/** Espace insécable. */
export const NBSP = "\u00a0";

export const LIBELLES = {
  onglet: "Discussion",
  titreFil: "Discussion avec le superviseur",
  accueilTitre: "Discutez avec le superviseur SEO",
  accueilTexte:
    "Posez une question sur vos sites\u00a0: le superviseur lit vos données, peut lancer des analyses ou créer des tâches, et vous demande toujours confirmation avant une action sensible.",
  accueilTexteCourt: "Il demande votre accord avant toute action sensible.",
  exemplesTitre: "Pour commencer",
  exemples: [
    `Que s'est-il passé cette semaine sur mes sites${NBSP}?`,
    `Quelles recommandations attendent ma décision${NBSP}?`,
    "Lance un audit technique de ",
    "Crée une tâche pour ",
  ],

  // Liste des conversations
  listeTitre: "Conversations",
  listeAria: "Liste des conversations",
  nouvelle: "Nouvelle discussion",
  nouvelleTitre: "Nouvelle discussion",
  nouvelleDescription: "Choisissez ce dont le superviseur peut parler dans cette discussion.",
  porteeLabel: "Portée",
  porteeTous: "Tous les sites",
  porteeSite: "Un seul site",
  siteLabel: "Site",
  siteChoisir: "Choisir un site",
  creer: "Créer la discussion",
  annuler: "Annuler",
  fermer: "Fermer",
  afficherListe: "Conversations",
  masquerListe: "Masquer la liste",
  voirArchivees: "Voir les archivées",
  masquerArchivees: "Masquer les archivées",
  listeVide: "Aucune discussion pour le moment.",
  listeVideArchivees: "Aucune discussion archivée.",
  listeErreur: "Impossible de charger les conversations.",
  reessayer: "Réessayer",
  confirmationAttend: "Une confirmation attend votre réponse",
  tousSites: "Tous les sites",
  menuActions: "Actions de la discussion",
  renommer: "Renommer",
  renommerTitre: "Renommer la discussion",
  renommerLabel: "Titre",
  enregistrer: "Enregistrer",
  archiver: "Archiver",
  desarchiver: "Désarchiver",
  supprimer: "Supprimer",
  supprimerTitre: "Supprimer cette discussion\u00a0?",
  supprimerTexte: "La discussion et tous ses messages seront supprimés définitivement. Cette action est irréversible.",
  supprimerConfirmer: "Supprimer définitivement",
  archivee: "Archivée",

  // Fil
  vous: "Vous",
  superviseur: "Superviseur",
  enCours: "Le superviseur écrit…",
  reflexion: "Le superviseur réfléchit…",
  arreter: "Arrêter",
  alleraBas: "Aller en bas",
  messageInterrompu: "Réponse interrompue.",
  messageErreur: "La réponse a échoué.",
  renvoyer: "Renvoyer le message",
  chargement: "Chargement de la discussion…",
  chargementErreur: "Impossible de charger cette discussion.",
  conversationIntrouvable: "Cette discussion n'existe plus.",
  filAria: "Messages de la discussion",
  reponseAria: "Réponse du superviseur",
  coutMessage: "Coût",
  modeleMessage: "Modèle",

  // Appels d'outils
  appelLecture: "Lecture",
  appelEcriture: "Écriture",
  appelEnCours: "En cours",
  appelReussi: "Terminé",
  appelEchoue: "Échoué",
  appelDetails: "Voir le détail",
  appelMasquer: "Masquer le détail",

  // Carte de confirmation
  confirmationTitre: "Confirmation demandée",
  confirmationSite: "Site concerné",
  confirmationCout: "Coût estimé",
  confirmationCoutNonEstime: `Coût non estimé${NBSP}: une action payante sera refusée à l'exécution.`,
  confirmer: "Confirmer",
  refuser: "Refuser",
  confirmationEnCours: "Exécution en cours…",
  refusEnCours: "Refus en cours…",
  confirmationReussie: "Confirmée et exécutée",
  confirmationEchouee: "Confirmée, mais l'action a échoué",
  confirmationRefusee: "Refusée",
  confirmationExpiree: "Cette demande n'a pas été confirmée à temps",
  confirmationAttente: "En attente de votre réponse",
  confirmationBloque: "Répondez à la demande de confirmation pour continuer la discussion.",

  // Carte de confirmation : explications permanentes
  confirmationEffet: "Ce qui va se passer",
  confirmationRisque: "Rien n'est exécuté sans votre accord. Confirmer lance réellement l'action.",

  // Listes et accueil
  attenteCourte: "À confirmer",
  exemplesAide: "Un exemple remplit la zone de saisie\u00a0: rien n'est envoyé sans vous.",
  tableauAria: "Tableau (défilement horizontal)",
  codeAria: "Extrait de code (défilement horizontal)",

  // Saisie
  saisieLabel: "Votre message",
  saisiePlaceholder: "Écrivez au superviseur…",
  saisieAide: "Entrée pour envoyer, Maj+Entrée pour passer à la ligne.",
  envoyer: "Envoyer",
  saisieBloqueFlux: "Le superviseur est en train de répondre.",
  saisieBloqueConfirmation: "Répondez d'abord à la demande de confirmation ci-dessus.",
  saisieSansConversation: "Choisissez ou créez une discussion pour écrire.",
  saisieNonConfigure: "Le chat n'est pas configuré\u00a0: l'accès au service d'IA est à régler par la personne qui installe l'application.",
  saisiePlafondAtteint: "Le plafond mensuel du chat est atteint\u00a0: relevez-le pour continuer.",

  // Budget
  budgetTitre: "Budget du chat",
  budgetDepense: "Dépensé ce mois-ci",
  budgetPlafond: "Plafond mensuel",
  budgetModifier: "Modifier le plafond",
  budgetDialogTitre: "Plafond mensuel du chat",
  budgetDialogTexte: "Montant maximal que le chat peut dépenser en un mois, en dollars. Au-delà, les réponses sont refusées jusqu'au mois suivant ou jusqu'à un relèvement du plafond.",
  budgetLabel: "Plafond (en dollars)",
  budgetDefaut: "Revenir au plafond par défaut",
  budgetEnregistre: "Plafond enregistré.",
  budgetErreurChargement: "Impossible de lire le budget du chat.",
  budgetInvalide: "Saisissez un montant en dollars, supérieur ou égal à zéro.",
  budgetTropEleve: "Ce montant dépasse le maximum autorisé.",

  // Erreurs génériques
  erreurReseau: "Connexion impossible. Vérifiez votre réseau, puis réessayez.",
  erreurGenerique: "Une erreur est survenue. Réessayez dans un instant.",
  coupure: "La connexion a été interrompue avant la fin de la réponse. Le texte déjà reçu est conservé.",
} as const;
