/**
 * Catalogue UNIQUE des robots reconnus (passages des robots, tous robots).
 *
 * Le classement se fait côté serveur à partir de l'agent utilisateur ; l'agent brut n'est jamais stocké, seul le nom canonique
 * (`name`) l'est (table `SeoBotVisitDay.bot`). Un agent absent de cette liste est ignoré.
 *
 * ORDRE DE TEST : de haut en bas, la première entrée qui reconnaît l'agent gagne. Les entrées plus précises sont donc AVANT les
 * plus générales. Recouvrements connus :
 *  - ChatGPT-User, OAI-SearchBot et GPTBot sont trois robots d'OpenAI distincts (le motif de GPTBot ne reconnaît pas
 *    « ChatGPT-User ») ; ils sont néanmoins placés du plus précis au plus général ;
 *  - Claude-User / ClaudeBot et Perplexity-User / PerplexityBot : même logique ;
 *  - Googlebot : l'agent d'AdsBot-Google, de Google-Extended ou de Google-InspectionTool n'est PAS compté comme Googlebot
 *    (champ `exclude`), même s'il mentionne « Googlebot » dans sa description ;
 *  - Applebot : « Applebot-Extended » est un simple jeton de robots.txt, il n'est pas compté comme Applebot.
 *
 * Un test vérifie qu'aucun agent d'exemple n'est reconnu par deux entrées.
 * Attention : l'identité n'est PAS vérifiée (pas de DNS inverse). N'importe qui peut imiter ces agents.
 */

export type BotFamily = "IA" | "moteur de recherche" | "autre";

export interface BotDefinition {
  /** Nom canonique, stocké dans `SeoBotVisitDay.bot`. */
  readonly name: string;
  /** Motif de reconnaissance appliqué à l'agent utilisateur (insensible à la casse). */
  readonly pattern: RegExp;
  /** Si ce motif reconnaît aussi l'agent, l'entrée est écartée. */
  readonly exclude?: RegExp;
  readonly family: BotFamily;
  readonly publisher: string;
  /** Rôle court en français. */
  readonly role: string;
  /** Un vrai agent utilisateur, utilisé par les tests. */
  readonly example: string;
}

export const BOT_CATALOG = [
  {
    name: "ChatGPT-User",
    pattern: /(?<![A-Za-z0-9])ChatGPT-User(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "OpenAI",
    role: "Consultation à la demande d'un utilisateur de ChatGPT",
    example: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  },
  {
    name: "OAI-SearchBot",
    pattern: /(?<![A-Za-z0-9])OAI-SearchBot(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "OpenAI",
    role: "Recherche : alimente les résultats de recherche de ChatGPT",
    example: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot",
  },
  {
    name: "GPTBot",
    pattern: /(?<![A-Za-z0-9-])GPTBot(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "OpenAI",
    role: "Entraînement des modèles d'OpenAI",
    example: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)",
  },
  {
    name: "Claude-User",
    pattern: /(?<![A-Za-z0-9])Claude-User(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "Anthropic",
    role: "Consultation à la demande d'un utilisateur de Claude",
    example: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
  },
  {
    name: "ClaudeBot",
    pattern: /(?<![A-Za-z0-9-])ClaudeBot(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "Anthropic",
    role: "Entraînement des modèles d'Anthropic",
    example: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
  },
  {
    name: "Perplexity-User",
    pattern: /(?<![A-Za-z0-9])Perplexity-User(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "Perplexity",
    role: "Consultation à la demande d'un utilisateur de Perplexity",
    example: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)",
  },
  {
    name: "PerplexityBot",
    pattern: /(?<![A-Za-z0-9-])PerplexityBot(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "Perplexity",
    role: "Recherche : alimente les réponses de Perplexity",
    example: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  },
  {
    name: "meta-externalagent",
    pattern: /(?<![A-Za-z0-9])meta-externalagent(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "Meta",
    role: "Entraînement des modèles d'IA de Meta",
    example: "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
  },
  {
    name: "Amazonbot",
    pattern: /(?<![A-Za-z0-9])Amazonbot(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "Amazon",
    role: "Amélioration des services d'Amazon (Alexa, réponses) et de ses modèles d'IA",
    example: "Mozilla/5.0 AppleWebKit/600.2.5 (KHTML, like Gecko) Version/8.0.2 Safari/600.2.5 (Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot)",
  },
  {
    name: "Bytespider",
    pattern: /(?<![A-Za-z0-9])Bytespider(?![A-Za-z0-9])/i,
    family: "IA",
    publisher: "ByteDance",
    role: "Entraînement des modèles d'IA de ByteDance",
    example: "Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)",
  },
  {
    name: "CCBot",
    pattern: /(?<![A-Za-z0-9])CCBot(?![A-Za-z0-9])/i,
    family: "autre",
    publisher: "Common Crawl",
    role: "Constitution d'une archive publique du web, souvent réutilisée pour entraîner des IA",
    example: "CCBot/2.0 (https://commoncrawl.org/faq/)",
  },
  {
    name: "Bingbot",
    pattern: /(?<![A-Za-z0-9])bingbot(?![A-Za-z0-9])/i,
    family: "moteur de recherche",
    publisher: "Microsoft",
    role: "Indexation pour Bing (et les réponses de Copilot)",
    example: "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  },
  {
    name: "Applebot",
    // « Applebot-Extended » n'est pas un robot qui visite : seulement un jeton de robots.txt.
    pattern: /(?<![A-Za-z0-9])Applebot(?![A-Za-z0-9-])/i,
    family: "moteur de recherche",
    publisher: "Apple",
    role: "Indexation pour Siri et Spotlight",
    example: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  },
  {
    name: "Googlebot",
    pattern: /(?<![A-Za-z0-9])Googlebot(?![A-Za-z0-9])/i,
    exclude: /AdsBot|Google-Extended|Google-InspectionTool|GoogleOther|Mediapartners/i,
    family: "moteur de recherche",
    publisher: "Google",
    role: "Indexation pour Google Search",
    example: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  },
] as const satisfies readonly BotDefinition[];

export type BotName = (typeof BOT_CATALOG)[number]["name"];

export const BOT_NAMES: readonly string[] = BOT_CATALOG.map((b) => b.name);

/** Longueur maximale d'agent utilisateur prise en compte (le reste est ignoré). */
export const USER_AGENT_MAX = 500;

/** Reconnaît le robot d'un agent utilisateur ; `null` si l'agent est inconnu (il est alors ignoré, jamais stocké). */
export function classifyBot(userAgent: string): BotDefinition | null {
  if (!userAgent) return null;
  const ua = userAgent.slice(0, USER_AGENT_MAX);
  for (const bot of BOT_CATALOG as readonly BotDefinition[]) {
    if (bot.pattern.test(ua) && !(bot.exclude && bot.exclude.test(ua))) return bot;
  }
  return null;
}

export function botDefinition(name: string): BotDefinition | null {
  return (BOT_CATALOG as readonly BotDefinition[]).find((b) => b.name === name) ?? null;
}

export function botFamily(name: string): BotFamily | null {
  return botDefinition(name)?.family ?? null;
}

/** Noms des robots de la famille « IA » (requêtes de lecture). */
export const AI_BOT_NAMES: readonly string[] = BOT_CATALOG.filter((b) => b.family === "IA").map((b) => b.name);
