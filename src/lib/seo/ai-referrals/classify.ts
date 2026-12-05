/**
 * Classement des domaines référents : quels visiteurs viennent d'un assistant d'IA ?
 * Fonctions pures, sans accès réseau ni base. La liste `AI_REFERRER_RULES` est la SEULE source de vérité.
 */

export const AI_REFERRAL_SOURCES = ["chatgpt", "perplexity", "gemini", "copilot", "claude", "other"] as const;
export type AiReferralSource = (typeof AI_REFERRAL_SOURCES)[number];

export interface AiReferrerRule {
  /** Domaine exact ; ses sous-domaines sont compris (« openai.com » couvre « platform.openai.com »). */
  host: string;
  /** Préfixe de chemin exigé (ex. « /chat ») : la règle ne vaut que si l'entrée contient un chemin qui commence ainsi. */
  pathPrefix?: string;
  source: AiReferralSource;
}

export const AI_REFERRER_RULES = [
  { host: "chatgpt.com", source: "chatgpt" },
  { host: "chat.openai.com", source: "chatgpt" },
  { host: "openai.com", source: "chatgpt" },
  { host: "chat.com", source: "chatgpt" },
  { host: "perplexity.ai", source: "perplexity" },
  { host: "gemini.google.com", source: "gemini" },
  { host: "bard.google.com", source: "gemini" },
  { host: "copilot.microsoft.com", source: "copilot" },
  { host: "copilot.cloud.microsoft", source: "copilot" },
  // Umami ne donne que le domaine : « bing.com » seul n'est jamais compté. Une URL complète en /chat l'est.
  { host: "bing.com", pathPrefix: "/chat", source: "copilot" },
  { host: "claude.ai", source: "claude" },
  { host: "chat.mistral.ai", source: "other" },
  { host: "chat.deepseek.com", source: "other" },
  { host: "you.com", source: "other" },
  { host: "phind.com", source: "other" },
  { host: "meta.ai", source: "other" },
  { host: "grok.com", source: "other" },
  { host: "x.ai", source: "other" },
  { host: "poe.com", source: "other" },
  { host: "duck.ai", source: "other" },
  { host: "huggingface.co", pathPrefix: "/chat", source: "other" },
] as const satisfies readonly AiReferrerRule[];

/** Hôte et chemin d'une entrée libre (hôte nu, URL complète, majuscules, « www. », port, point final) ; null si inexploitable. */
export function parseReferrer(input: unknown): { host: string; path: string } | null {
  if (typeof input !== "string") return null;
  let s = input.trim().toLowerCase();
  if (!s || s.length > 2048) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  const cut = s.search(/[/?#]/);
  const authority = cut === -1 ? s : s.slice(0, cut);
  const rest = cut === -1 ? "" : s.slice(cut);
  const host = authority
    .replace(/^[^@]*@/, "")
    .replace(/:\d*$/, "")
    .replace(/\.+$/, "")
    .replace(/^www\./, "");
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host)) return null;
  const path = rest.startsWith("/") ? (rest.split(/[?#]/)[0] ?? "") : "";
  return { host, path };
}

const matchesHost = (host: string, rule: string) => host === rule || host.endsWith(`.${rule}`);

/** Assistant d'IA correspondant au référent, ou null si ce n'est pas un assistant connu (google.com, bing.com seuls : null). */
export function classifyReferrer(input: unknown): AiReferralSource | null {
  const parsed = parseReferrer(input);
  if (!parsed) return null;
  for (const rule of AI_REFERRER_RULES as readonly AiReferrerRule[]) {
    if (!matchesHost(parsed.host, rule.host)) continue;
    if (rule.pathPrefix) {
      const p = parsed.path;
      if (!(p === rule.pathPrefix || p.startsWith(`${rule.pathPrefix}/`))) continue;
    }
    return rule.source;
  }
  return null;
}

export type AiReferralTotals = Record<AiReferralSource, number>;

export const emptyTotals = (): AiReferralTotals => ({ chatgpt: 0, perplexity: 0, gemini: 0, copilot: 0, claude: 0, other: 0 });

/** Additionne les lignes Umami `{ x: référent, y: visites }` par assistant ; les référents qui ne sont pas des assistants sont ignorés. */
export function aggregateReferrers(rows: readonly { x?: unknown; y?: unknown }[]): AiReferralTotals {
  const totals = emptyTotals();
  for (const row of rows) {
    const source = classifyReferrer(row?.x);
    if (!source) continue;
    const y = typeof row.y === "number" && Number.isFinite(row.y) ? Math.max(0, Math.round(row.y)) : 0;
    totals[source] += y;
  }
  return totals;
}
