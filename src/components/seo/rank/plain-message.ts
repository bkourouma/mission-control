/**
 * Traduit à l'AFFICHAGE les messages venus du serveur (relevés, devis, erreurs) : ils peuvent citer des variables
 * d'environnement, le fichier `.env` ou le nom technique du fournisseur.
 *
 * Seules des phrases PRÉCISES du serveur sont reconnues (`lib/dataforseo/**`, `lib/seo/rank-*`, `lib/seo/keyword-location.ts`,
 * relevé du top 10) ; chacune garde sa nature (configuration, solde, accès, réponse inattendue…). Un message composé
 * (bilan, « Dernier échec : … ») est traduit phrase reconnue par phrase reconnue. Tout le reste passe tel quel : jamais de
 * remplacement de mots isolés. Le message d'origine part dans la console. Testé dans `plain-message.test.ts`.
 */
export const NOT_CONNECTED_MESSAGE =
  "Le compte du service de relevé de positions n'est pas encore relié : aucun relevé n'est lancé. Demandez à l'administrateur de le relier.";

export const REFUSED_ACCOUNT_MESSAGE =
  "Le service de relevé de positions refuse le compte enregistré. Demandez à l'administrateur de vérifier les identifiants.";

const SERVICE = "Le service de relevé de positions";

const RULES: [RegExp, string][] = [
  // Configuration manquante.
  [
    /Les identifiants DataForSEO ne sont pas renseignés : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier \.env \(identifiants API sur https:\/\/app\.dataforseo\.com\/api-access\), puis redémarrez le dashboard\./g,
    NOT_CONNECTED_MESSAGE,
  ],
  [
    /DataForSEO n'est pas configuré : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier \.env, puis redémarrez le dashboard\. Aucun relevé de position n'est lancé sans ces identifiants\./g,
    NOT_CONNECTED_MESSAGE,
  ],
  [
    /DataForSEO n'est pas configuré : aucun relevé quotidien n'est lancé sans ses identifiants\./g,
    "Le compte du service de relevé de positions n'est pas encore relié : aucun relevé quotidien n'est lancé. Demandez à l'administrateur de le relier.",
  ],
  [
    /DataForSEO n'est pas configuré sur ce serveur : le relevé du top 10 est indisponible\./g,
    "Le compte du service de relevé de positions n'est pas encore relié : le relevé du top 10 est indisponible. Demandez à l'administrateur de le relier.",
  ],
  [
    /La recherche de ville n'est pas disponible : DataForSEO n'est pas configuré sur ce serveur\./g,
    "La recherche de ville n'est pas disponible : le compte du service de relevé de positions n'est pas encore relié. Demandez à l'administrateur de le relier.",
  ],
  // Compte : identifiants, solde, accès.
  [
    /DataForSEO a refusé les identifiants : vérifiez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD \(page « API Access » de votre compte DataForSEO\)\./g,
    REFUSED_ACCOUNT_MESSAGE,
  ],
  [
    /Le solde du compte DataForSEO est insuffisant : rechargez-le sur app\.dataforseo\.com\./g,
    "Le solde du compte du service de relevé de positions est insuffisant : demandez à l'administrateur de le recharger.",
  ],
  [
    /Votre compte DataForSEO n'a pas accès à cette API : activez l'abonnement correspondant sur app\.dataforseo\.com \(page « Subscriptions »\)\./g,
    "Le compte du service de relevé de positions n'a pas accès à cette fonction : demandez à l'administrateur d'activer l'abonnement correspondant.",
  ],
  // Réponses et pannes du service.
  [/Réponse DataForSEO inattendue : le format reçu n'est pas celui attendu\./g, "Réponse inattendue du service de relevé de positions : le format reçu n'est pas celui attendu."],
  [
    /DataForSEO a répondu et l'appel a été facturé \(([^)]*)\), mais le format de la réponse n'est pas reconnu\./g,
    `${SERVICE} a répondu et l'appel a été facturé ($1), mais le format de la réponse n'est pas reconnu.`,
  ],
  [/DataForSEO a refusé un paramètre de la requête \(/g, `${SERVICE} a refusé un paramètre de la requête (`],
  [/DataForSEO a refusé le paramètre « ([^»]+) »( \([^)]*\))? de la requête\./g, `${SERVICE} a refusé le paramètre « $1 »$2 de la requête.`],
  [/DataForSEO limite le nombre de requêtes : /g, `${SERVICE} limite le nombre de requêtes : `],
  [/DataForSEO ne trouve pas la ressource demandée \(/g, `${SERVICE} ne trouve pas la ressource demandée (`],
  [/DataForSEO est momentanément indisponible : /g, `${SERVICE} est momentanément indisponible : `],
  [/DataForSEO a répondu une erreur inattendue : /g, `${SERVICE} a répondu une erreur inattendue : `],
  [/DataForSEO n'a pas répondu à temps : /g, `${SERVICE} n'a pas répondu à temps : `],
  [/DataForSEO est injoignable depuis le serveur \(réseau coupé\)\./g, `${SERVICE} est injoignable depuis le serveur (réseau coupé).`],
  [/DataForSEO n'a pas confirmé la création de cette tâche\./g, `${SERVICE} n'a pas confirmé la création de ce relevé.`],
  [/La recherche de ville a échoué : DataForSEO ne répond pas\./g, "La recherche de ville a échoué : le service de relevé de positions ne répond pas."],
  [/Google n'a pas répondu à DataForSEO pour ce relevé \(erreur temporaire\)\./g, "Google n'a pas répondu au service de relevé de positions (erreur temporaire)."],
  [/DataForSEO n'a pas réussi à exécuter ce relevé\./g, `${SERVICE} n'a pas réussi à exécuter ce relevé.`],
  // Suivi d'un relevé.
  [/Le relevé n'est pas encore prêt chez DataForSEO : /g, "Le relevé n'est pas encore prêt auprès du service de relevé : "],
  [/Le résultat du relevé n'a pas pu être lu chez DataForSEO \(/g, "Le résultat du relevé n'a pas pu être lu auprès du service de relevé ("],
  [/La liste des relevés prêts n'a pas pu être lue chez DataForSEO\./g, "La liste des relevés prêts n'a pas pu être lue auprès du service de relevé."],
  [/Le relevé( à la demande)? n'est pas revenu de DataForSEO au bout de 24 h/g, "Le relevé$1 n'est pas revenu du service de relevé au bout de 24 h"],
  [/Le relevé n'a pas pu être envoyé à DataForSEO\./g, "Le relevé n'a pas pu être envoyé au service de relevé."],
  [/(\d+) en attente de DataForSEO\b/g, "$1 en attente du service de relevé"],
  [/(\d+) × refusé par DataForSEO\b/g, "$1 × refusé par le service de relevé"],
  // Plafond mensuel.
  [/Le plafond mensuel DataForSEO( \([^)]*\))? est atteint(?= :| \()/g, "Le plafond mensuel des relevés de positions$1 est atteint"],
  [/Plafond mensuel DataForSEO : budget restant insuffisant\./g, "Plafond mensuel des relevés de positions : budget restant insuffisant."],
  [/sur le plafond mensuel DataForSEO : les relevés s'arrêteront à ce montant\./g, "sur le plafond mensuel des relevés de positions : les relevés s'arrêteront à ce montant."],
  [/Relevé quotidien limité : plafond mensuel DataForSEO( \([^)]*\))? atteint,/g, "Relevé quotidien limité : plafond mensuel des relevés de positions$1 atteint,"],
];

/** Messages d'origine déjà journalisés : la traduction est rappelée à chaque rendu. */
const logged = new Set<string>();

export function plainServerMessage(message: string): string {
  const text = RULES.reduce((current, [pattern, by]) => current.replace(pattern, by), message);
  if (text !== message && !logged.has(message)) {
    logged.add(message);
    console.warn("[relevés] message d'origine :", message);
  }
  return text;
}
