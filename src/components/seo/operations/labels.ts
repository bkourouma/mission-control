/**
 * Libellés français de l'écran « Opérations SEO ».
 * Une seule table : aucun code interne (REPO_NOT_LINKED, SUCCESS, GA4…) ne doit s'afficher tel quel.
 * Les valeurs stockées et les réponses d'API ne changent pas : on traduit uniquement à l'affichage.
 *
 * Repli pour un code absent de la table : « SOME_CODE » devient « Some code » (minuscules, tirets bas
 * remplacés par des espaces, majuscule initiale). Choix : on garde l'information (utile pour signaler un
 * nouveau code) tout en supprimant l'aspect « code brut » ; « État inconnu » la masquerait.
 */

import { texteSansReglage } from "@/components/seo/superviseur/messages-lisibles";

const BASE: Record<string, string> = {
  // États d'une collecte, d'une demande ou d'une synchronisation
  PENDING: "En attente",
  QUEUED: "En attente",
  WAITING: "En attente",
  CHECKING: "Vérification en cours",
  REQUESTED: "Demandée",
  DISPATCHING: "Envoi en cours",
  RUNNING: "En cours",
  RETRYING: "Nouvelle tentative prévue",
  RETRY: "Nouvelle tentative prévue",
  SUCCESS: "Réussie",
  SUCCEEDED: "Réussie",
  OK: "Réussie",
  DONE: "Traitement terminé",
  FAILED: "Échouée",
  ERROR: "Échouée",
  CANCELLED: "Annulée",
  CANCELED: "Annulée",
  CANCEL_REQUESTED: "Annulation demandée",
  STOPPED: "Arrêtée",
  NOT_EXECUTABLE: "Non exécutable",
  AMBIGUOUS: "Résultat ambigu",
  UNAVAILABLE: "Aucune mesure disponible",
  MODEL_UNAVAILABLE: "Modèle indisponible",
  MEASURING: "Mesure en cours",
  MEASURED: "Mesure obtenue",
  CACHED: "Résultat antérieur réutilisé",
  BASELINE: "Référence avant action",
  PREPARED: "Préparée",
  PUBLISHING: "Publication en cours",
  ROLLED_BACK: "Remise en brouillon",
  NEEDS_REVIEW: "À revoir",
  PROPOSED: "Proposée",
  APPROVED: "Approuvée",
  IN_PROGRESS: "En cours",
  TRACKED: "Suivie",
  VALIDATED: "Validé",
  // Déploiement, contrôle en ligne et retour arrière (src/lib/seo/autopilote/types.ts : DEPLOY_STATES, POST_DEPLOY_STATES, ROLLBACK_STATES)
  TIMEOUT: "Délai dépassé",
  NO_WORKFLOW: "Aucun déploiement automatique",
  PASSED: "Contrôle réussi",
  MERGED: "Fusionnée",
  DEPLOYING: "Mise en ligne en cours",
  VERIFYING: "Vérification en cours",
  INTEGRATED: "Intégrée",
  OPEN: "Ouverte",
  SEEN: "Vue",
  INSUFFICIENT: "Données insuffisantes",
  // Verdicts et états d'observation
  POSITIVE: "Effet positif",
  NEGATIVE: "Effet négatif",
  CONFIRMED: "Confirmé",
  DETECTED: "Détecté",
  DECLARED: "Déclaré",
  COVERED: "Période couverte",
  AUTOPILOT: "Autopilote",
  MANUAL: "Manuel",
  EXTERNAL_MANUAL: "Action manuelle externe",
  // Mesure et diagnostic
  BENEFIT: "Amélioration observée",
  NO_OBSERVED_EFFECT: "Sans effet observé",
  DEGRADATION: "Dégradation observée",
  REGRESSION: "Régression observée",
  INSUFFICIENT_DATA: "Données insuffisantes",
  VERIFIED: "Version vérifiée",
  UNVERIFIED: "Version non attestée",
  WORKFLOW_FAILED: "Déploiement échoué",
  ZERO_OBSERVED: "Zéro observé sur la période couverte",
  OBSERVED: "Événements observés",
  MISSING: "Couverture incomplète",
  PARTIAL: "Événements reçus, couverture incomplète",
  NOT_CONFIGURED: "Source non configurée",
  REVIEW_EXPIRED: "Validation à renouveler",
  REVIEW_REQUIRED: "Validation requise",
  DISABLED: "Désactivée",
  SINGLE_HYPOTHESIS: "Une hypothèse étayée",
  MULTIPLE_HYPOTHESES: "Plusieurs hypothèses",
  UNKNOWN: "Indéterminé",
  INDEXATION: "Indexation",
  DEMAND: "Demande de recherche",
  DEMAND_OR_INDEXATION: "Demande ou indexation à départager",
  RANKING: "Positionnement",
  RANKING_OR_COMPETITION: "Positionnement ou concurrence",
  COMPETITION: "Concurrence",
  CTR: "Taux de clic",
  CTR_SERP_LAYOUT: "Taux de clic et présentation des résultats",
  CTR_OR_SERP_LAYOUT: "Taux de clic et présentation des résultats",
  CONVERSION: "Parcours de conversion",
  // Décisions éditoriales
  ENRICH: "Enrichir une page existante",
  MERGE: "Fusionner avec redirections",
  INTERNAL_LINKS: "Renforcer les liens internes",
  CREATE: "Créer une page",
  WAIT: "Attendre des preuves suffisantes",
  // Objectifs et sources métier
  FORM_SUBMISSIONS: "Formulaires reçus (non qualifiés)",
  QUALIFIED_LEADS: "Leads qualifiés",
  SALES: "Ventes",
  REGISTRATIONS: "Inscriptions",
  ORGANIC_CONVERSIONS: "Conversions organiques",
  BUSINESS_EVENTS: "Événements métier",
  CRM: "CRM",
  WEBHOOK: "Formulaire ou application",
  // Sources de données et types de collecte
  GA4: "Google Analytics",
  GSC: "Search Console",
  SEARCH_CONSOLE: "Search Console",
  GSC_PAGE: "Page vue dans Search Console",
  UMAMI: "Umami",
  AI_VISIBILITY: "Visibilité IA",
  BACKLINKS: "Backlinks",
  AUDIT: "Audit",
  SEO_AUDIT: "Audit technique",
  SPEED: "Vitesse",
  POSITIONS: "Positions",
  PAGE_PROBE: "Pages importantes",
  URL_INSPECTION: "Inspection d’une page",
  SERP_COMPARISON: "Comparaison des résultats de recherche",
  SITE_QUALIFICATION: "Préparation du site",
  BACKFILL: "Reprise de l’historique",
  DAILY: "Import quotidien",
  ALERT: "Alerte",
  IDEA: "Idée",
  AGENT: "Agent",
  SUPERVISOR: "Superviseur",
  RANKS: "Positions",
  DEPLOYMENT: "Déploiement",
  REPOSITORY: "Dépôt",
  // Technologies détectées
  CMS: "Gestionnaire de contenu (CMS)",
  WORDPRESS: "WordPress",
  NEXTJS: "Next.js",
  REACT: "React",
  NODE: "Node.js",
  // Base métier
  OFFER: "Offre",
  PRICE: "Tarif",
  FEATURE: "Fonctionnalité",
  MARKET: "Marché",
  REFERENCE: "Référence",
  FORBIDDEN: "Affirmation interdite",
  // Capacités
  CODE: "Corrections via pull request",
  WORDPRESS_PUBLISH: "Publication WordPress",
  DETERMINISTIC_METADATA: "Métadonnées ciblées",
  // Verdicts d'indexation Google
  PASS: "Indexée",
  FAIL: "Erreur d’indexation",
  NEUTRAL: "Exclue de l’index",
  VERDICT_UNSPECIFIED: "Verdict non précisé",
  // Appareils
  ALL: "Tous",
  MOBILE: "Mobile",
  DESKTOP: "Ordinateur",
  TABLET: "Tablette",
  // Statuts WordPress (stockés en minuscules)
  PUBLISH: "Publié",
  DRAFT: "Brouillon",
  FUTURE: "Programmé",
  PRIVATE: "Privé",
  // Raisons d'inactivité de l'autopilote (formes courtes ; détail dans src/lib/seo/autopilote/types.ts)
  KILL_SWITCH: "Autopilote coupé",
  SITE_DISABLED: "Autopilote coupé pour ce site",
  REPO_NOT_LINKED: "Dépôt non relié",
  POLICY_MATCH: "Conforme à la politique d’autonomie",
  KIND_NOT_ALLOWED: "Type d’action non approuvé automatiquement",
  SOURCE_NOT_ALLOWED: "Source non approuvée automatiquement",
  PRIORITY_NOT_ALLOWED: "Priorité non approuvée automatiquement",
  EFFORT_NOT_ALLOWED: "Effort non approuvé automatiquement",
  ALREADY_HANDLED: "Déjà pris en charge par une personne",
  CAP_APPROVALS_PER_DAY: "Plafond d’approbations du jour atteint",
  CAP_OPEN_PRS: "Plafond de propositions ouvertes atteint",
  CAP_MERGES_PER_DAY: "Plafond de fusions du jour atteint",
  CAP_SITE_BUDGET: "Budget IA du site atteint",
  CAP_GLOBAL_BUDGET: "Budget IA global atteint",
  MERGE_DISABLED: "Fusions automatiques coupées",
  SITE_PAUSED: "Fusions du site suspendues",
  PROTECTED_PATH: "Fichier protégé touché",
  VERIFIER_REQUIRED: "Validation du second agent attendue",
  VERIFIER_REFUSED: "Modification refusée par le second agent",
  CI_NOT_GREEN: "Contrôles automatiques non réussis",
  NOT_MERGEABLE: "Fusion impossible en l’état",
  PUBLICATION_BLOCKED: "Problème technique de la page",
  MERGE_IN_FLIGHT: "Autre fusion en cours de mise en ligne",
  DEPLOY_UNHEALTHY: "Dernier déploiement non sain",
  MERGE_TOKEN_MISSING: "Jeton de fusion absent",
  // Constats fréquents dans les preuves et les limites
  GOOGLEBOT_VERIFIED: "Passage de Googlebot vérifié",
  VERIFIED_GOOGLEBOT: "Passage de Googlebot vérifié",
  PR_OPEN: "Proposition ouverte",
  READY_TO_MERGE: "Prête à fusionner",
  HTML_NOINDEX: "Page exclue de l’index (noindex)",
  HTML_TITLE_ABSENT: "Titre de page absent",
  HTML_H1_ABSENT: "Titre principal absent",
  PAGE_FETCH_FAILED: "Page inaccessible",
  QUOTA_EXHAUSTED: "Quota épuisé",
  TOO_EARLY: "Trop tôt pour conclure",
  NO_DUE_PAGES: "Aucune page à contrôler",
  CONFIDENCE_LOW: "Confiance faible",
  SOURCE_STALE: "Source trop ancienne",
  // Limites, signaux et constats listés dans les détails (src/lib/seo/operations/**)
  ANALYTICS_DISCOVERY_UNAVAILABLE: "Recherche des sources d’analyse indisponible",
  AUDIT_ALREADY_RUNNING: "Audit déjà en cours",
  AUDIT_HTTP_ERROR: "Erreur à l’ouverture de la page lors de l’audit",
  AUDIT_NOINDEX_OBSERVED: "Exclusion de l’index constatée à l’audit",
  AUDIT_PAGE_MISSING: "Page absente de l’audit",
  AUDIT_RECALCULATING: "Audit en cours de recalcul",
  AUDIT_STALE: "Audit trop ancien",
  BASELINE_AFTER_ACTION: "Référence prise après l’action",
  BASELINE_MISSING: "Référence avant action absente",
  BASELINE_TOO_OLD: "Référence avant action trop ancienne",
  BOT_OBSERVED_WITH_NON_INDEXED_SNAPSHOT: "Robot passé sur une page non indexée",
  BUSINESS_COUNTRY_ALPHA2_REQUIRED: "Pays à indiquer sur 2 lettres",
  BUSINESS_COVERAGE_INCOMPLETE: "Couverture des résultats métier incomplète",
  BUSINESS_CURRENCY_MIXED: "Plusieurs devises mélangées",
  BUSINESS_CURRENCY_UNKNOWN: "Devise inconnue",
  BUSINESS_SEGMENT_ATTRIBUTION_INCOMPLETE: "Attribution par segment incomplète",
  BUSINESS_SOURCE_AMBIGUOUS: "Source métier ambiguë",
  BUSINESS_SOURCE_NOT_CONFIGURED: "Source métier non configurée",
  BUSINESS_SOURCE_STALE: "Source métier trop ancienne",
  CAUSAL_DIAGNOSIS_REQUIRED: "Diagnostic des causes requis",
  COMPARABLE_FRESH_SERP_CHECKS: "Relevés récents et comparables des résultats de recherche",
  COMPLETE_SITE_INDEXATION_COVERAGE: "Couverture d’indexation complète du site",
  CONVERSION_FORM_ACTION_INVALID: "Action du formulaire invalide",
  CONVERSION_SUBMIT_CONTROL_MISSING: "Bouton d’envoi du formulaire absent",
  CONVERSION_TARGET_MISSING: "Cible de conversion absente",
  COUNTRY_ALPHA3_REQUIRED: "Pays à indiquer sur 3 lettres",
  CRM_ATTRIBUTION_DIMENSIONS_NOT_CAPTURED: "Pays, langue et appareil non enregistrés par le CRM",
  CRM_COUNTRY_IS_CONTACT_DECLARATION: "Pays déclaré par le contact",
  DEPLOYMENT_CONFIGURATION_UNAVAILABLE: "Configuration de déploiement indisponible",
  DISCOVERY_RECONCILIATION_CONFLICT_NO_OVERRIDE: "Sources en désaccord, aucune valeur forcée",
  EXACT_KEYWORD_FROM_RECOMMENDATION_TITLE: "Mot-clé exact tiré du titre de la recommandation",
  EXACT_PRODUCT_URL_DOMAIN: "Adresse exacte du produit",
  EXACT_RECOMMENDATION_MEASUREMENT_LINK_MISSING: "Lien exact entre recommandation et mesure absent",
  EXTERNAL_RELATIONSHIP_REQUIRES_REVIEW: "Relation externe à valider",
  FACTS_MISSING: "Faits métier manquants",
  FRESH_INDEXED_SNAPSHOT: "Version indexée récente",
  GA4_ADMIN_ACCOUNT_NOT_CONFIGURED: "Compte d’administration Google Analytics non configuré",
  GA4_ADMIN_INVENTORY_EXCEEDS_BOUNDED_SCAN: "Trop de propriétés Google Analytics pour tout examiner",
  GA4_ADMIN_INVENTORY_UNAVAILABLE_CHECK_ACCESS_AND_API: "Liste Google Analytics indisponible : vérifier l’accès",
  GA4_ADMIN_WEB_STREAM: "Flux web Google Analytics",
  GA4_DATA_API_POSITIVE_HOSTNAME: "Données Google Analytics reçues pour ce domaine",
  GA4_LANGUAGE_IS_BROWSER_LANGUAGE: "Langue Google Analytics : celle du navigateur",
  GA4_ORGANIC_CHANNEL_ATTRIBUTION: "Attribution au canal organique de Google Analytics",
  GA4_PROPERTY_DISCOVERY_AMBIGUOUS: "Plusieurs propriétés Google Analytics possibles",
  GA4_PROPERTY_DOMAIN_NOT_CONFIRMED: "Domaine de la propriété Google Analytics non confirmé",
  GA4_STREAM_INVENTORY_INCOMPLETE: "Liste des flux Google Analytics incomplète",
  GITHUB_ACTIONS_CONTAINER: "Déploiement par conteneur via GitHub",
  GITHUB_ACTIONS_EXECUTED_WORKFLOW: "Déploiement automatique GitHub exécuté",
  GITHUB_ACTIONS_NETLIFY: "Déploiement Netlify via GitHub",
  GITHUB_ACTIONS_SSH: "Déploiement par connexion sécurisée via GitHub",
  GITHUB_ACTIONS_VERCEL: "Déploiement Vercel via GitHub",
  GITHUB_ACTIONS_WORKFLOW: "Déploiement automatique GitHub",
  GITHUB_DISCOVERY_TOKEN_MISSING: "Jeton GitHub de recherche absent",
  GITHUB_DOMAIN_CONFIGURATION_SCAN_BOUNDED_TO_12_REPOSITORIES: "Recherche limitée à 12 dépôts",
  GITHUB_REPOSITORY_CANDIDATE_SCAN_INCOMPLETE: "Recherche du dépôt incomplète",
  GITHUB_REPOSITORY_DISCOVERY_UNAVAILABLE: "Recherche du dépôt indisponible",
  GITHUB_REPOSITORY_INVENTORY_INCOMPLETE: "Liste des dépôts incomplète",
  GOOGLE_INDEXED_SNAPSHOT: "Version indexée par Google",
  GSC_ACCOUNT_NOT_CONFIGURED: "Compte Search Console non configuré",
  GSC_FINE_ROWS_EXCLUDE_ANONYMISED_QUERIES: "Requêtes anonymisées exclues du détail Search Console",
  GSC_INVENTORY_UNAVAILABLE: "Liste Search Console indisponible",
  GSC_PROPERTY_DISCOVERY_AMBIGUOUS: "Plusieurs propriétés Search Console possibles",
  INDEXATION_SCOPE_INCOMPLETE: "Périmètre d’indexation incomplet",
  INDEXED_SNAPSHOT_AND_AUDIT_NOINDEX_DIFFER: "Version indexée et audit en désaccord sur l’exclusion de l’index",
  INSPECTION_MISSING: "Inspection absente",
  INSPECTION_STALE: "Inspection trop ancienne",
  JAVASCRIPT_ADDED_NOINDEX: "Exclusion de l’index ajoutée par le script de la page",
  JAVASCRIPT_REMOVED_H1: "Titre principal retiré par le script de la page",
  JAVASCRIPT_REMOVED_TITLE: "Titre de page retiré par le script de la page",
  LANGUAGE_DIMENSION_NOT_STORED: "Langue non enregistrée",
  MOBILE_HORIZONTAL_OVERFLOW: "Défilement horizontal sur mobile",
  PAGES_LEASED: "Pages réservées pour contrôle",
  PAGES_MISSING: "Pages absentes",
  POLICY_KEY_PAGE: "Page importante de la politique du site",
  POSITION_CHANGE_REQUIRES_QUALIFIED_DIAGNOSIS: "Changement de position à expliquer par un diagnostic",
  PUBLIC_HTML_INVALID_UTF8: "Page publique illisible (encodage)",
  PUBLIC_HTML_TOO_LARGE: "Page publique trop volumineuse",
  PUBLIC_HTML_TRUNCATED: "Page publique tronquée",
  PUBLIC_HTML_UNAVAILABLE_OR_UNSAFE: "Page publique indisponible ou non sûre",
  QUALIFIED_EVENT_NOT_STORED: "Événement qualifié non enregistré",
  RECENT_VERIFIED_BOT_VISIT: "Passage récent d’un robot vérifié",
  REPEATED_COMPARABLE_OBSERVATIONS_REQUIRED: "Plusieurs observations comparables requises",
  REPOSITORY_ALREADY_LINKED_ELSEWHERE: "Dépôt déjà relié à un autre site",
  REPOSITORY_DISCOVERY_AMBIGUOUS: "Plusieurs dépôts possibles",
  ROBOTS_CRAWL_DELAY: "Délai d’exploration imposé par robots.txt",
  ROBOTS_DISALLOW: "Exploration interdite par robots.txt",
  ROBOTS_UNAVAILABLE: "Fichier robots.txt indisponible",
  SEGMENT_NOT_MEASURED: "Segment non mesuré",
  SITE_CHANGED_DURING_DISCOVERY: "Site modifié pendant la recherche",
  SITE_LATEST_MEASUREMENT_ONLY: "Dernière mesure du site seulement",
  SNAPSHOT_CAPTURED_NOT_PROVIDER_FETCH_TIME: "Date de capture, non celle de la collecte du fournisseur",
  SOURCE_NOT_REPRODUCED: "Source non reproduite",
  UMAMI_ACCOUNT_NOT_CONFIGURED: "Compte Umami non configuré",
  UMAMI_INVENTORY_UNAVAILABLE: "Liste Umami indisponible",
  UMAMI_WEBSITE_DISCOVERY_AMBIGUOUS: "Plusieurs sites Umami possibles",
  UPSTREAM_FRESHNESS_NOT_ATTESTED: "Fraîcheur de la source non attestée",
  AGENT_HYPOTHESIS_REQUIRES_MEASURED_PROOF: "Hypothèse de l’agent à prouver par une mesure",
  API_OBSERVATION_NOT_PUBLIC_INTERFACE: "Observation d’une interface non publique",
  IDEA_REQUIRES_SOURCE_CONFIRMATION: "Idée à confirmer par une source",
  NEW_MEASUREMENTS: "Nouvelles mesures",
  PARTIAL_MEASUREMENTS: "Mesures partielles",
  MEASUREMENTS_OBTAINED: "Mesures obtenues",
  CACHE_REUSED: "Résultat antérieur réutilisé",
};

/** Libellés qui dépendent du contexte d'affichage quand un même code a plusieurs sens. */
const CONTEXTUAL: Record<string, Record<string, string>> = {
  publication: {
    VERIFIED: "Publication vérifiée",
    PREPARED: "Préparée",
    RETRY: "Nouvelle tentative prévue",
    FAILED: "Échouée",
  },
  indexation: {
    PASS: "Indexée",
    FAIL: "Erreur d’indexation",
    NEUTRAL: "Exclue de l’index",
  },
  synchronisation: {
    SUCCESS: "Réussie",
    RETRYING: "Nouvelle tentative prévue",
  },
};

export type ContexteLibelle = keyof typeof CONTEXTUAL;

const CODE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;
/** Mot entier de type SOME_CODE, isolé : jamais au milieu d'une URL, d'un chemin, d'un jeton ou d'un nom de fichier. */
const CODE_EN_TEXTE = /(?<![A-Za-z0-9_\-/.:@=])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![A-Za-z0-9_\-/@=]|\.[A-Za-z0-9])/g;

/** « SOME_CODE » → « Some code ». */
export function repliCode(code: string): string {
  const mots = code.toLowerCase().replace(/_+/g, " ").trim();
  return mots ? mots.charAt(0).toUpperCase() + mots.slice(1) : code;
}

/** Vrai pour un identifiant du type SOME_CODE, SUCCESS ou GA4 (pas pour du texte ordinaire). */
export function estCode(valeur: string): boolean {
  return CODE.test(valeur) && /[A-Z]{2}/.test(valeur);
}

/** Libellé français d'un code. Une valeur absente donne « Non renseigné » ; un texte libre reste inchangé. */
export function libelle(code: string | null | undefined, contexte?: ContexteLibelle): string {
  if (code === null || code === undefined || code === "") return "Non renseigné";
  const cle = code.toUpperCase();
  const contextuel = contexte ? CONTEXTUAL[contexte]?.[cle] : undefined;
  if (contextuel) return contextuel;
  const direct = BASE[cle];
  if (direct && (CODE.test(code) || code === code.toLowerCase())) return direct;
  return estCode(code) ? repliCode(code) : code;
}

/** Libellé d'un code seulement s'il figure tel quel dans la table ; toute autre valeur est rendue inchangée. */
export function libelleExact(valeur: string): string {
  return Object.hasOwn(BASE, valeur) ? BASE[valeur] : valeur;
}

/** Vrai si le code a une entrée dans la table (et non un simple repli). */
export function estConnu(code: string): boolean {
  return Object.hasOwn(BASE, code);
}

/**
 * Remplace dans une phrase les mots entiers qui sont des codes connus de la table (SOME_CODE).
 * Aucun repli : un identifiant libre reste tel quel. Seul un nom de variable du serveur (GITHUB_TOKEN) disparaît.
 */
export function humaniserTexte(texte: string | null | undefined): string {
  if (!texte) return "";
  return texteSansReglage(texte.replace(CODE_EN_TEXTE, (code) => (Object.hasOwn(BASE, code) ? BASE[code] : code)));
}

/**
 * Champs JSON dont la valeur est un code d'état, de type ou de verdict. Seules ces valeurs sont traduites,
 * et seulement si la valeur entière est dans la table. Tout autre champ (noms d'événement, dépôts, URL, jetons) reste intact.
 */
const CHAMPS_CODE = new Set([
  "etat", "état", "state", "seostate", "statut", "status", "stage", "etape", "étape", "step",
  "verdict", "indexedverdict", "kind", "type", "source", "action", "metric", "motif", "reason",
  "technology", "technologie", "hypothesis",
]);
/** Champs dont la valeur est une liste de codes (preuves, manques, signaux, limites, blocages, hypothèses). */
const CHAMPS_LISTE_CODES = new Set([
  "sources", "manques", "missing", "evidence", "signals", "limitations", "blockers", "blocages",
  "hypotheses", "conflits", "conflicts",
]);
/** Clé de secret : jeton, secret, clé d'API (pas « keyword »), ou le mot « clé » entier (clé, cle, cles, clés, cléWebhook, webhookCle ; pas « article » ni « cleanUrl »). */
const CLE_SENSIBLE = /token|secret|key(?!word)/i;
const MOT_CLE = /(?:(?<![A-Za-zÀ-ÿ])[cC]|(?<=[a-zà-ÿ])C)[lL][éeÉE][sS]?(?![a-zà-ÿ])/;

/** Vrai si une clé, à n'importe quelle profondeur, désigne un secret : le bloc entier doit alors rester brut. */
function contientSecret(valeur: unknown): boolean {
  if (Array.isArray(valeur)) return valeur.some(contientSecret);
  if (valeur && typeof valeur === "object") {
    return Object.entries(valeur as Record<string, unknown>).some(([cle, v]) => CLE_SENSIBLE.test(cle) || MOT_CLE.test(cle) || contientSecret(v));
  }
  return false;
}

function traduire(valeur: unknown, cle: string | null, dansListeCodes: boolean): unknown {
  if (typeof valeur === "string") {
    return dansListeCodes || (cle !== null && CHAMPS_CODE.has(cle.toLowerCase())) ? libelleExact(valeur) : valeur;
  }
  if (Array.isArray(valeur)) {
    const liste = dansListeCodes || (cle !== null && CHAMPS_LISTE_CODES.has(cle.toLowerCase()));
    return valeur.map((v) => traduire(v, cle, liste));
  }
  if (valeur && typeof valeur === "object") {
    return Object.fromEntries(Object.entries(valeur as Record<string, unknown>).map(([k, v]) => [k, traduire(v, k, false)]));
  }
  return valeur;
}

/**
 * Copie d'une valeur JSON pour l'affichage « détails ». Les clés ne sont jamais réécrites. Seules les valeurs des champs
 * d'état connus sont traduites, et seulement si elles figurent dans la table. Un objet contenant un champ de type
 * jeton, secret ou clé est rendu tel quel.
 */
export function humaniserDonnees(valeur: unknown): unknown {
  if (contientSecret(valeur)) return valeur;
  return traduire(valeur, null, false);
}
