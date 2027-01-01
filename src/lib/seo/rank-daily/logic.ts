import { estimateSerpTasksCost, roundUsd } from "@/lib/dataforseo/config";
import { baseRankTag, rankKeyString, type PlannedTask } from "@/lib/seo/rank-collect-logic";
import { RANK_DEPTH, RANK_DEVICES } from "@/lib/seo/rank-types";

/**
 * Relevé quotidien OPTIONNEL des mots-clés prioritaires : logique PURE (aucune base, aucun réseau).
 *
 * Principe : l'option relève chaque jour, au plus UNE fois par mot-clé, appareil, lieu et jour UTC, les mots-clés suivis portant
 * l'étiquette « prioritaire ». Elle complète le relevé hebdomadaire (elle met à jour la ligne de la semaine) sans le remplacer.
 * Chaque SeoKeyword = UN lieu : « mots-clés prioritaires × appareils » compte donc déjà les lieux.
 * Coût : file standard uniquement (jamais la file prioritaire), 0,0066 $ par relevé au top 100.
 */

/** Jours comptés dans le devis mensuel. */
export const DAILY_DAYS = 30;
/** Plafond mensuel de l'option par défaut (dollars, par site). */
export const DAILY_DEFAULT_CAP_USD = 2;
export const DAILY_CAP_MIN_USD = 0.1;
export const DAILY_CAP_MAX_USD = 50;
/** Deux relevés d'une même ligne ne sont jamais plus rapprochés que cela. */
export const DAILY_MIN_SPACING_MS = 12 * 3_600_000;
/** Tolérance de comparaison d'un devis confirmé (dollars). */
export const DAILY_QUOTE_TOLERANCE_USD = 0.0005;
/** Les relevés réservés plus vieux sont supprimés (jours). */
export const DAILY_TASK_RETENTION_DAYS = 120;
/** Fenêtre de dédoublonnage de l'événement « relevé limité » (ms). */
export const DAILY_LIMIT_EVENT_DEDUPE_MS = 6 * 3_600_000;

/** Précision d'arrondi pour comparer des montants en dollars. */
const EPS = 1e-9;

// ─────────────────────────────────────────────────────────────
// Mise en forme
// ─────────────────────────────────────────────────────────────

/** « 4,32 $ » (virgule décimale française). */
export function formatDailyUsd(value: number, digits = 2): string {
  return `${value.toFixed(digits).replace(".", ",")} $`;
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

// ─────────────────────────────────────────────────────────────
// Devis
// ─────────────────────────────────────────────────────────────

export interface DailyQuoteInput {
  /** Mots-clés prioritaires relevables (étiquette présente ET lieu résolu). */
  keywords: number;
  /** Appareils relevés (défaut : ordinateur + mobile). */
  devices?: number;
  days?: number;
  /** Lieux distincts parmi ces mots-clés (information seulement : chaque mot-clé a déjà son lieu). */
  locations?: number;
  /** Plafond mensuel de l'option (dollars, par site). */
  optionCapUsd: number;
  /** Devis mensuel déjà confirmé (null/absent = jamais confirmé). */
  acceptedQuoteUsd?: number | null;
  /** Reste du plafond mensuel DataForSEO global (information et alerte). */
  globalRemainingUsd?: number;
  globalCapUsd?: number;
}

export interface DailyQuote {
  keywords: number;
  locations: number;
  devices: number;
  days: number;
  tasksPerDay: number;
  tasksPerMonth: number;
  /** Prix d'un relevé (file standard, top 100). */
  unitUsd: number;
  /** Coût mensuel MAXIMAL si tous les relevés partent chaque jour : c'est le devis à confirmer. */
  maxMonthlyUsd: number;
  optionCapUsd: number;
  acceptedQuoteUsd: number | null;
  /** min(devis, plafond de l'option, devis confirmé s'il existe) : ce que l'option ne dépassera jamais en un mois. */
  effectiveLimitUsd: number;
  /** Le devis dépasse le plafond de l'option : tous les relevés ne partiront pas chaque jour. */
  exceedsOptionCap: boolean;
  /** Le devis dépasse le devis confirmé (des mots-clés ont été ajoutés depuis). */
  exceedsAcceptedQuote: boolean;
  /** Le devis dépasse le reste du plafond mensuel DataForSEO global. */
  exceedsGlobalRemaining: boolean;
  globalRemainingUsd: number | null;
  globalCapUsd: number | null;
}

export function estimateDailyQuote(input: DailyQuoteInput): DailyQuote {
  const count = (n: number | undefined, fallback: number) => (n === undefined || !Number.isFinite(n) ? fallback : Math.max(0, Math.floor(n)));
  const keywords = count(input.keywords, 0);
  const devices = count(input.devices, RANK_DEVICES.length);
  const days = count(input.days, DAILY_DAYS);
  const locations = Math.min(keywords, count(input.locations, keywords));
  const tasksPerDay = keywords * devices;
  const tasksPerMonth = tasksPerDay * days;
  const unitUsd = estimateSerpTasksCost(1, RANK_DEPTH);
  const maxMonthlyUsd = roundUsd(tasksPerMonth * unitUsd);
  const accepted = input.acceptedQuoteUsd ?? null;
  const globalRemainingUsd = input.globalRemainingUsd ?? null;
  const limits = [maxMonthlyUsd, input.optionCapUsd];
  if (accepted !== null) limits.push(accepted);
  return {
    keywords,
    locations,
    devices,
    days,
    tasksPerDay,
    tasksPerMonth,
    unitUsd,
    maxMonthlyUsd,
    optionCapUsd: input.optionCapUsd,
    acceptedQuoteUsd: accepted,
    effectiveLimitUsd: roundUsd(Math.min(...limits)),
    exceedsOptionCap: maxMonthlyUsd > input.optionCapUsd + EPS,
    exceedsAcceptedQuote: accepted !== null && maxMonthlyUsd > accepted + DAILY_QUOTE_TOLERANCE_USD,
    exceedsGlobalRemaining: globalRemainingUsd !== null && maxMonthlyUsd > globalRemainingUsd + EPS,
    globalRemainingUsd,
    globalCapUsd: input.globalCapUsd ?? null,
  };
}

/** Vrai si `confirmed` correspond au devis courant à 0,0005 $ près. */
export function quoteMatches(confirmed: number, quote: Pick<DailyQuote, "maxMonthlyUsd">): boolean {
  return Number.isFinite(confirmed) && Math.abs(confirmed - quote.maxMonthlyUsd) <= DAILY_QUOTE_TOLERANCE_USD + EPS;
}

/**
 * Phrases du devis, en français. La première est le calcul : « 12 mots-clés prioritaires × 2 appareils × 30 jours × 0,0066 $ =
 * 4,75 $ au plus par mois ». Les suivantes signalent ce qui limitera réellement la dépense.
 */
export function buildQuoteLines(quote: DailyQuote): string[] {
  const k = quote.keywords;
  const lines = [
    `${k} ${plural(k, "mot-clé prioritaire", "mots-clés prioritaires")} × ${quote.devices} ${plural(quote.devices, "appareil", "appareils")} × ${quote.days} jours × ${formatDailyUsd(quote.unitUsd, 4)} = ${formatDailyUsd(quote.maxMonthlyUsd)} au plus par mois.`,
  ];
  if (quote.exceedsOptionCap) {
    lines.push(
      `Le plafond de l'option (${formatDailyUsd(quote.optionCapUsd)} par mois) est inférieur à ce coût : les relevés s'arrêteront quand il sera atteint, certains jours ne seront pas relevés.`,
    );
  }
  if (quote.exceedsAcceptedQuote && quote.acceptedQuoteUsd !== null) {
    lines.push(`Le devis que vous avez confirmé (${formatDailyUsd(quote.acceptedQuoteUsd)}) est dépassé par l'ajout de mots-clés : il reste la limite tant que vous ne le confirmez pas à nouveau.`);
  }
  if (quote.exceedsGlobalRemaining && quote.globalRemainingUsd !== null) {
    lines.push(`Il ne reste que ${formatDailyUsd(quote.globalRemainingUsd)} sur le plafond mensuel DataForSEO : les relevés s'arrêteront à ce montant.`);
  }
  if (k > 0 && quote.locations > 1) lines.push(`${quote.locations} lieux différents sont concernés (chaque lieu est un mot-clé suivi à part).`);
  return lines;
}

// ─────────────────────────────────────────────────────────────
// Budget
// ─────────────────────────────────────────────────────────────

export type DailyLimit = "option" | "accepted_quote" | "global";

export interface DailyBudgetInput {
  unitUsd: number;
  /** Plafond mensuel de l'option et dépense déjà faite ce mois-ci par l'option, pour ce site. */
  optionCapUsd: number;
  optionSpentUsd: number;
  /** Devis confirmé (null = aucun : pas de limite de ce côté). */
  acceptedQuoteUsd: number | null;
  /** Reste du plafond mensuel DataForSEO global lu au début du passage. */
  globalRemainingUsd: number;
  /** Déjà réservé pendant ce passage (autres sites), non encore compté dans le reste global. */
  globalReservedUsd?: number;
}

export interface DailyBudget {
  /** Nombre de relevés qui peuvent encore partir (jamais négatif). */
  count: number;
  /** Ce qui limite : le plus petit des trois plafonds (égalité : option, puis devis confirmé, puis global). */
  limitedBy: DailyLimit;
  optionRemainingUsd: number;
  acceptedRemainingUsd: number | null;
  globalRemainingUsd: number;
}

const affordable = (remainingUsd: number, unitUsd: number): number => (unitUsd > 0 ? Math.max(0, Math.floor(remainingUsd / unitUsd + EPS)) : 0);

export function dailyBudget(input: DailyBudgetInput): DailyBudget {
  const optionRemainingUsd = roundUsd(Math.max(0, input.optionCapUsd - input.optionSpentUsd));
  const acceptedRemainingUsd = input.acceptedQuoteUsd === null ? null : roundUsd(Math.max(0, input.acceptedQuoteUsd - input.optionSpentUsd));
  const globalRemainingUsd = roundUsd(Math.max(0, input.globalRemainingUsd - (input.globalReservedUsd ?? 0)));
  const candidates: Array<[DailyLimit, number]> = [["option", affordable(optionRemainingUsd, input.unitUsd)]];
  if (acceptedRemainingUsd !== null) candidates.push(["accepted_quote", affordable(acceptedRemainingUsd, input.unitUsd)]);
  candidates.push(["global", affordable(globalRemainingUsd, input.unitUsd)]);
  let best = candidates[0]!;
  for (const c of candidates) if (c[1] < best[1]) best = c;
  return { count: best[1], limitedBy: best[0], optionRemainingUsd, acceptedRemainingUsd, globalRemainingUsd };
}

// ─────────────────────────────────────────────────────────────
// États lisibles
// ─────────────────────────────────────────────────────────────

export type DailyState =
  | "off"
  | "not_confirmed"
  | "no_priority_keywords"
  | "not_configured"
  | "active"
  | "option_cap_reached"
  | "accepted_quote_reached"
  | "global_cap_reached";

export interface DailyStateInput {
  enabled: boolean;
  confirmed: boolean;
  priorityKeywords: number;
  dataForSeoConfigured: boolean;
  /** Résultat de `dailyBudget` avec la dépense du mois. */
  budget: Pick<DailyBudget, "count" | "limitedBy">;
}

export function resolveDailyState(i: DailyStateInput): DailyState {
  if (!i.enabled) return "off";
  if (!i.confirmed) return "not_confirmed";
  if (i.priorityKeywords === 0) return "no_priority_keywords";
  if (!i.dataForSeoConfigured) return "not_configured";
  if (i.budget.count > 0) return "active";
  if (i.budget.limitedBy === "option") return "option_cap_reached";
  if (i.budget.limitedBy === "accepted_quote") return "accepted_quote_reached";
  return "global_cap_reached";
}

/** Message français de l'état (sans identifiant technique). */
export function dailyStateMessage(
  state: DailyState,
  ctx: { optionCapUsd: number; acceptedQuoteUsd: number | null; priorityTag: string; maxMonthlyUsd: number; globalCapUsd: number | null },
): string {
  switch (state) {
    case "off":
      return "Le relevé quotidien est désactivé : seul le relevé hebdomadaire est fait.";
    case "not_confirmed":
      return "Le relevé quotidien attend la confirmation de son coût : aucun relevé n'est lancé tant que le devis n'est pas confirmé.";
    case "no_priority_keywords":
      return `Aucun mot-clé suivi ne porte l'étiquette « ${ctx.priorityTag} » avec un lieu connu : aucun relevé quotidien n'est lancé.`;
    case "not_configured":
      return "DataForSEO n'est pas configuré : aucun relevé quotidien n'est lancé sans ses identifiants.";
    case "active":
      return `Relevé quotidien actif : les mots-clés « ${ctx.priorityTag} » sont relevés chaque jour, au plus ${formatDailyUsd(ctx.maxMonthlyUsd)} par mois.`;
    case "option_cap_reached":
      return `Plafond de l'option atteint ce mois-ci (${formatDailyUsd(ctx.optionCapUsd)}) : les relevés quotidiens reprennent le 1er du mois prochain.`;
    case "accepted_quote_reached":
      return `Le devis confirmé (${formatDailyUsd(ctx.acceptedQuoteUsd ?? 0)}) est atteint ce mois-ci : confirmez le nouveau devis pour poursuivre, sinon les relevés quotidiens reprennent le 1er du mois prochain.`;
    case "global_cap_reached":
      return `Le plafond mensuel DataForSEO${ctx.globalCapUsd !== null ? ` (${formatDailyUsd(ctx.globalCapUsd)})` : ""} est atteint : les relevés quotidiens reprennent le 1er du mois prochain.`;
  }
}

/** Message de l'événement d'échec journalisé quand le budget empêche des relevés d'aujourd'hui. */
export function limitEventMessage(limitedBy: DailyLimit, notLaunched: number, ctx: { optionCapUsd: number; acceptedQuoteUsd: number | null; globalCapUsd: number | null }): string {
  const what =
    limitedBy === "option"
      ? `plafond de l'option (${formatDailyUsd(ctx.optionCapUsd)}) atteint`
      : limitedBy === "accepted_quote"
        ? `devis confirmé (${formatDailyUsd(ctx.acceptedQuoteUsd ?? 0)}) atteint`
        : `plafond mensuel DataForSEO${ctx.globalCapUsd !== null ? ` (${formatDailyUsd(ctx.globalCapUsd)})` : ""} atteint`;
  return `Relevé quotidien limité : ${what}, ${notLaunched} relevé(s) non lancé(s) aujourd'hui.`;
}

// ─────────────────────────────────────────────────────────────
// Plan du jour
// ─────────────────────────────────────────────────────────────

/** Début du jour UTC (AAAA-MM-JJ). */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Clé d'unicité d'un relevé quotidien (sans le jour). */
export function dailyKey(t: { keywordId: string; device: string; locationCode: number }): string {
  return `${t.keywordId}|${t.device}|${t.locationCode}`;
}

export interface PlanDailyInput {
  /** Combinaisons de la semaine (expandCombinations), ordre stable. */
  combos: PlannedTask[];
  now: Date;
  /** `dailyKey` des relevés déjà réservés aujourd'hui. */
  reservedToday: ReadonlySet<string>;
  /** Date du dernier relevé de la ligne de la semaine, par `rankKeyString` ; absente = ligne de la semaine absente. */
  checkedAtByKey: ReadonlyMap<string, Date>;
  /** Étiquettes hebdomadaires (sans `:od`) ayant un marqueur en cours non périmé. */
  pendingBaseTags: ReadonlySet<string>;
  /** Étiquette hebdomadaire -> fin du refroidissement (ms). */
  cooldown: ReadonlyMap<string, number>;
  /** Plafond du nombre de relevés envoyés (budget) ; défaut : sans limite. */
  maxTasks?: number;
}

export interface PlanDailyResult {
  /** Combinaisons à réserver et envoyer, dans l'ordre. */
  selected: PlannedTask[];
  /** Combinaisons éligibles avant le plafond de nombre de tâches. */
  eligible: PlannedTask[];
  /** Éligibles non retenues faute de budget. */
  notLaunched: number;
  skipped: { reserved: number; noWeeklyRow: number; spacing: number; pending: number; cooldown: number };
}

/**
 * Règles de saut (dans l'ordre) : déjà réservé aujourd'hui ; ligne de la semaine absente (le relevé hebdomadaire s'en charge) ;
 * ligne relevée aujourd'hui (UTC) ou il y a moins de 12 h ; relevé déjà en cours (étiquette hebdomadaire ou `:od`) ; refroidissement
 * après un refus. Puis les `maxTasks` premières.
 */
export function planDailyCombos(input: PlanDailyInput): PlanDailyResult {
  const dayStart = new Date(`${utcDay(input.now)}T00:00:00Z`).getTime();
  const spacingLimit = input.now.getTime() - DAILY_MIN_SPACING_MS;
  const skipped = { reserved: 0, noWeeklyRow: 0, spacing: 0, pending: 0, cooldown: 0 };
  const eligible: PlannedTask[] = [];
  for (const t of input.combos) {
    if (input.reservedToday.has(dailyKey(t))) {
      skipped.reserved++;
      continue;
    }
    const checkedAt = input.checkedAtByKey.get(rankKeyString(t));
    if (!checkedAt) {
      skipped.noWeeklyRow++;
      continue;
    }
    if (checkedAt.getTime() >= dayStart || checkedAt.getTime() > spacingLimit) {
      skipped.spacing++;
      continue;
    }
    if (input.pendingBaseTags.has(baseRankTag(t.tag))) {
      skipped.pending++;
      continue;
    }
    if ((input.cooldown.get(baseRankTag(t.tag)) ?? 0) > input.now.getTime()) {
      skipped.cooldown++;
      continue;
    }
    eligible.push(t);
  }
  const max = input.maxTasks === undefined ? eligible.length : Math.max(0, Math.floor(input.maxTasks));
  const selected = eligible.slice(0, max);
  return { selected, eligible, notLaunched: eligible.length - selected.length, skipped };
}
