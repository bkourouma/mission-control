/**
 * Messages RÉELS du serveur, rangés par nature, pour les tests des écrans (jamais importé par l'application). Ils sont produits
 * par les fonctions du serveur quand elles sont importables : un gabarit modifié là-bas casse les tests ici.
 */
import { explainBingError } from "@/lib/bing/client";
import { DataForSeoCapReachedError, DataForSeoNotConfiguredError, translateApiError } from "@/lib/dataforseo/errors";
import { erreurAnthropic } from "@/lib/seo/ai/anthropic-erreurs";
import { aiErrorFromHttp, aiErrorFromStreamPayload } from "@/lib/seo/ai/errors";
import { MODEL_UNAVAILABLE_MESSAGE, MODEL_UNAVAILABLE_NO_ANSWER_MESSAGE } from "@/lib/seo/ai-visibility/runner";

export const NOT_CONFIGURED = [
  // src/lib/seo/ai/client.ts, anthropic-client.ts, ai-visibility/quote.ts, ai-visibility/runner.ts, chat/moteur-logique.ts
  "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur, puis redémarrez l'application.",
  "L'IA n'est pas configurée : ajoutez la clé ANTHROPIC_API_KEY (console.anthropic.com) dans le fichier .env du serveur, puis redémarrez l'application.",
  "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY pour lancer un relevé.",
  "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur. Le relevé pourra être repris ensuite.",
  "L'IA n'est pas configurée sur le serveur (clé ANTHROPIC_API_KEY ou OPENROUTER_API_KEY absente).",
  "La variable OPENROUTER_BASE_URL du fichier .env du serveur n'est pas une adresse http(s) valide : corrigez-la ou retirez-la.",
];
export const NOT_CONFIGURED_OTHER = [
  new DataForSeoNotConfiguredError().message,
  "DataForSEO n'est pas configuré : ajoutez DATAFORSEO_LOGIN et DATAFORSEO_PASSWORD dans le fichier .env, puis redémarrez le dashboard. Aucun relevé de position n'est lancé sans ces identifiants.",
  "La clé d'API Bing Webmaster Tools n'est pas configurée sur le serveur (BING_WEBMASTER_API_KEY).",
  "Search Console n'est pas configuré sur le serveur (GSC_CREDENTIALS manquant).",
];

export const REFUSED_AI = [
  aiErrorFromHttp(401).message,
  erreurAnthropic({ status: 401 }).message,
  erreurAnthropic({ status: 403 }).message,
  "La clé OpenRouter est refusée : le relevé est interrompu. Vérifiez la clé, puis reprenez le relevé.",
];
export const REFUSED_OTHER = [
  translateApiError(401).message,
  translateApiError(null, 40100).message,
  explainBingError(401, { ErrorCode: 3, Message: "InvalidApiKey" }),
  "Umami a refusé l'identifiant ou le mot de passe (UMAMI_USERNAME / UMAMI_PASSWORD).",
];

export const CREDIT_AI = [
  aiErrorFromHttp(402).message,
  erreurAnthropic({ status: 400, message: "Your credit balance is too low to access the Anthropic API." }).message,
  erreurAnthropic({ status: 400, message: "You have reached your specified API usage limits." }).message,
  "Le crédit OpenRouter est épuisé : le relevé est interrompu. Rechargez le compte, puis reprenez le relevé.",
];
export const CREDIT_OTHER = [translateApiError(402).message];

export const CAP = [
  new DataForSeoCapReachedError({ spentUsd: 50, capUsd: 50, estimatedUsd: 1, month: "2026-12" }).message,
  "Le plafond mensuel d'IA ne permet pas cet appel : 9.90 $ dépensés en 2026-12 sur un plafond de 10.00 $ (coût maximal estimé de l'appel : 0.20 $). Relevez le plafond dans Paramètres › IA ou attendez le mois suivant.",
  "Le coût de cette analyse (0,20 $) dépasse ce qu'il reste du plafond mensuel DataForSEO (0,10 $) : attendez le mois suivant.",
];
export const QUOTA = ["Le quota PageSpeed est atteint. Renseignez la variable d'environnement PAGESPEED_API_KEY du serveur pour obtenir un quota plus large ; la série reprendra plus tard."];

export const OUTAGE = [
  aiErrorFromHttp(408).message,
  aiErrorFromHttp(429, { retryAfter: "20" }).message,
  aiErrorFromHttp(503).message,
  erreurAnthropic({ status: 429 }).message,
  erreurAnthropic({ status: 529 }).message,
  "Le flux de réponse d'Anthropic s'est interrompu avant sa fin : réessayez.",
  "Le fournisseur d'IA est injoignable depuis le serveur (réseau coupé ou service indisponible).",
  aiErrorFromStreamPayload({ error: { message: "OpenRouter stream aborted" } }).message,
  translateApiError(429).message,
  translateApiError(500).message,
  "Umami est injoignable (http://umami:3000). Vérifie qu'il tourne et que UMAMI_URL est correcte.",
];

/** Erreurs de requête : le serveur ne dit ni qu'un réglage manque, ni qu'une clé est refusée. */
export const UNKNOWN_REQUEST = [
  aiErrorFromHttp(422, { providerMessage: "Anthropic returned an error" }).message,
  aiErrorFromHttp(400, { providerMessage: "anthropic: prompt is too long" }).message,
  "Le fournisseur d'IA a refusé la requête (paramètres invalides). Détail : anthropic: prompt is too long",
  // Le détail cité ne prouve rien, même s'il parle de clé, de quota ou de variable.
  aiErrorFromHttp(400, { providerMessage: "Le quota est atteint, la clé est refusée : ajoutez OPENROUTER_API_KEY (service injoignable)" }).message,
  aiErrorFromHttp(403, { providerMessage: "OpenRouter: input was flagged" }).message,
  erreurAnthropic({ status: 400, message: "max_tokens: Field required" }).message,
  erreurAnthropic({ status: 404, message: "model: not found" }).message,
  erreurAnthropic({ status: 418 }).message,
  "Le modèle a refusé de répondre à cette demande (filtre de sécurité d'Anthropic) : reformulez-la ou modifiez le texte fourni.",
  "Le modèle du chat « x » (variable SEO_CHAT_MODEL) n'a pas d'équivalent connu chez Anthropic. Corrigez SEO_CHAT_MODEL, ou ajoutez le modèle et son tarif dans src/lib/seo/ai/anthropic-modeles.ts.",
  MODEL_UNAVAILABLE_MESSAGE,
  MODEL_UNAVAILABLE_NO_ANSWER_MESSAGE,
];
export const UNEXPECTED = ["TypeError: Cannot read properties of undefined (reading 'id')", "connect ECONNREFUSED 127.0.0.1:5432", "Erreur SEO_CHAT_MODEL"];

/** Ce qui ne doit jamais atteindre l'écran. */
export const FORBIDDEN_ON_SCREEN = /[A-Z][A-Z0-9]*_[A-Z0-9_]+|\.env|OpenRouter|Anthropic|prompt is too long|TypeError|ECONN|statut \d/i;
