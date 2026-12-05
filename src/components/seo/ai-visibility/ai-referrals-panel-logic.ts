import type { AiReferralSource } from "@/lib/seo/ai-referrals/classify";
import type { AiReferralLink, AiReferralPeriod, AiReferralsDto } from "@/lib/seo/ai-referrals/types";

export const SOURCE_LABELS: Record<AiReferralSource, string> = {
  chatgpt: "ChatGPT",
  perplexity: "Perplexity",
  gemini: "Gemini",
  copilot: "Copilot",
  claude: "Claude",
  other: "Autres assistants",
};

export const PERIOD_OPTIONS: { value: AiReferralPeriod; label: string }[] = [
  { value: 7, label: "7 derniers jours" },
  { value: 28, label: "28 derniers jours" },
  { value: 90, label: "90 derniers jours" },
];

/** Message d'état selon la liaison Umami ; null quand la mesure est possible. */
export function linkMessage(link: AiReferralLink): string | null {
  if (link === "not_configured") return "Umami n'est pas configuré sur le serveur. Demandez à l'administrateur de renseigner la connexion à Umami pour mesurer ces visites.";
  if (link === "not_linked") return "Reliez ce site à Umami dans ses paramètres pour mesurer ces visites.";
  return null;
}

export function visitsLabel(n: number): string {
  return `${new Intl.NumberFormat("fr-FR").format(n)} visite${n > 1 ? "s" : ""}`;
}

/** « +12,5 % » / « −8 % » ; null si la comparaison n'a pas de sens. */
export function changeLabel(changePercent: number | null): string | null {
  if (changePercent === null) return null;
  const abs = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(Math.abs(changePercent));
  return `${changePercent > 0 ? "+" : changePercent < 0 ? "\u2212" : ""}${abs}\u00a0%`;
}

export function shareLabel(sharePercent: number): string {
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(sharePercent)}\u00a0%`;
}

/** Aucune visite à montrer : ni données ni comptage sur la période. */
export const isEmptyPeriod = (d: AiReferralsDto): boolean => d.total === 0;
