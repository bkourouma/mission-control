/**
 * Nature d'un message d'erreur du serveur (logique pure, partagée par la rédaction, la visibilité IA, l'originalité, les
 * backlinks et les concurrents). Chaque écran garde ses propres textes ; seule la RECONNAISSANCE est ici, pour qu'une même
 * erreur n'ait jamais deux causes différentes selon l'écran.
 *
 * Règle : une cause n'est nommée que si la phrase du serveur la dit. Tout le reste est « unknown » → message générique.
 */
export type MessageNature =
  /** Clé, identifiants ou jeton refusés par le service. */
  | "refused"
  /** Crédit, solde ou limite d'usage du compte chez le fournisseur. */
  | "credit"
  /** Plafond de dépense fixé dans l'application. */
  | "cap"
  | "quota"
  /** Panne passagère : service injoignable, trop lent, surchargé. */
  | "outage"
  /** Le service n'est pas configuré : un réglage manque ou n'est pas utilisable. */
  | "config"
  | "unknown";

/** Nom de variable d'environnement (ex. DATAFORSEO_LOGIN) : reconnu à ses majuscules, donc sans l'option « i ». */
const ENV_NAME = String.raw`[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+`;
const ENV_NAME_PATTERN = new RegExp(String.raw`\b${ENV_NAME}\b`);

/** Texte étranger cité par le serveur après sa propre phrase : jamais une preuve de la cause, jamais affiché. */
const PROVIDER_DETAIL = /\s*Détail(?: du fournisseur)?\s*:[\s\S]*$/u;

/** Fichier .env, commande npm, fournisseur d'IA, détail cité, statut HTTP d'une réponse inattendue, erreur JavaScript ou système. */
const TECHNICAL_PATTERNS = [
  ENV_NAME_PATTERN,
  /\.env\b/i,
  /\bnpm (?:run|install)\b/i,
  /\bOpenRouter\b|\bAnthropic\b/i,
  PROVIDER_DETAIL,
  /\(statut \d{3}\)/i,
  /\b(?:[A-Z][A-Za-z]*)?Error\b|\bfetch failed\b|Failed to fetch|Load failed|Request failed/,
  /\bE(?:CONN|TIMED|HOST|NOT|AI_|PIPE|ACCES|PERM|NOENT)[A-Z]*\b/,
];

/** Vrai si le message est écrit pour un développeur : il ne doit pas atteindre l'écran. */
export function isTechnicalText(message: string): boolean {
  return TECHNICAL_PATTERNS.some((pattern) => pattern.test(message));
}

const SECRET = String.raw`(?:clés?|identifiants?|mots? de passe|jetons?)(?![\p{L}-])`;

/** L'ordre compte : un refus de clé cite aussi le fichier .env, un quota atteint peut demander de renseigner une variable. */
const NATURES: ReadonlyArray<readonly [Exclude<MessageNature, "unknown">, readonly RegExp[]]> = [
  [
    "refused",
    [
      // « a refusé la clé », « a refusé les identifiants » ; pas « a refusé la requête », ni « le paramètre (mot-clé…) ».
      new RegExp(String.raw`refus(?:e|ent|é|ée|és|ées)\s+(?:(?:la|le|les|votre|vos|cette|ces|ce)\s+|l['’])?${SECRET}`, "iu"),
      // « La clé OpenRouter est refusée » ; pas « Le mot-clé … est refusé ».
      new RegExp(String.raw`(?<![\p{L}-])${SECRET}(?:\s[^.:;,()«»]{0,40})?\s(?:est|sont|a été|ont été)\s+refusé`, "iu"),
    ],
  ],
  ["credit", [/(?:crédit|solde)(?!\p{L})[^.;:]{0,80}(?:épuisé|insuffisant)/iu, /limite d['’]usage[^.;:]{0,80}atteinte/iu]],
  ["cap", [/plafond[^.;:]{0,80}(?:atteint|dépassé|ne permet pas)/iu, /dépasse ce qu['’]il reste du plafond/iu]],
  ["quota", [/quota[^.;:]{0,60}(?:atteint|épuisé|dépassé)/iu]],
  [
    "outage",
    [
      /injoignable|momentanément indisponible|surchargé|délai dépassé|limite le nombre de requêtes/iu,
      /n['’]a pas répondu|n['’]a envoyé aucune réponse|s['’]est interrompu avant sa fin|a interrompu la réponse/iu,
      // Messages du navigateur quand la réponse n'arrive pas.
      /^(?:TypeError: )?(?:Failed to fetch|Load failed|NetworkError\b.*|fetch failed)$/,
    ],
  ],
  [
    "config",
    [
      /n['’](?:est|a) pas (?:encore )?(?:été )?(?:configuré|renseigné|défini)|ne sont pas (?:encore )?(?:configuré|renseigné|défini)/iu,
      /n['’]est pas une adresse/iu,
      // « Ajoutez la clé X dans le fichier .env » ; pas « ajoutez le modèle et son tarif ».
      new RegExp(String.raw`(?:[Aa]joutez|[Rr]enseignez|[Dd]éfinissez)\s[^.;:]{0,80}(?:\b${ENV_NAME}\b|\.env\b)`, "u"),
      new RegExp(String.raw`\b${ENV_NAME}(?:\s+(?:est|sont))?\s+(?:absent|manquant)`, "u"),
    ],
  ],
];

/** Nature d'un message, lue dans la phrase du serveur seulement (le détail cité du fournisseur est ignoré). */
export function messageNature(message: string): MessageNature {
  const own = message.replace(PROVIDER_DETAIL, "");
  return NATURES.find(([, patterns]) => patterns.some((pattern) => pattern.test(own)))?.[0] ?? "unknown";
}
