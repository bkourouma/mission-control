/**
 * Logique pure de l'écran Stratégie de contenu : saisie des mots-clés de départ, états de la stratégie, lecture
 * répétée de l'avancement (avec plafond) et données d'affichage de la carte des sujets.
 * Aucun import de React : tout est testable sans navigateur.
 */
import { safeHttpUrl } from "@/lib/seo/safe-url";
import type { StrategyState } from "./api-types";
import {
  CONTENT_STRATEGY_STATUS_LABELS,
  MAX_SEEDS,
  contentStrategyRequestSchema,
  normalizeKeyword,
  type ContentStrategyDto,
  type ContentStrategyRequest,
  type ContentStrategyResult,
  type ContentStrategyStatus,
  type StrategyKeyword,
  type StrategyTopic,
} from "@/lib/seo/keywords-research/types";

// ─────────────────────────────────────────────────────────────
// Saisie des mots-clés de départ
// ─────────────────────────────────────────────────────────────

/** Nombre de résultats de la page de résultats lus pour chaque mot-clé (seuil de similarité sur 10 adresses). */
export const SERP_SIZE_FOR_SIMILARITY = 10;

export interface ParsedSeeds {
  /** Mots-clés normalisés, sans doublon ni vide, dans l'ordre de saisie. */
  seeds: string[];
  /** Nombre de doublons ignorés. */
  duplicates: number;
}

/** Une graine par ligne, ou séparées par des virgules / points-virgules : normalisées, sans doublon. */
export function parseSeeds(text: string): ParsedSeeds {
  const seen = new Set<string>();
  const seeds: string[] = [];
  let duplicates = 0;
  for (const part of text.split(/[\n\r,;，]+/)) {
    const seed = normalizeKeyword(part);
    if (!seed) continue;
    if (seen.has(seed)) {
      duplicates += 1;
      continue;
    }
    seen.add(seed);
    seeds.push(seed);
  }
  return { seeds, duplicates };
}

/** Compteur affiché sous le champ : « 3 / 5 ». */
export function seedsCounterLabel(count: number): string {
  return `${count} / ${MAX_SEEDS}`;
}

export type StrategyInputValidation = { ok: true; request: ContentStrategyRequest } | { ok: false; error: string };

/** Valide la saisie complète (graines, pays, langue) ; en cas d'échec, un message français unique. */
export function validateStrategyInput(input: { text: string; locationCode: number; languageCode: string }): StrategyInputValidation {
  const { seeds } = parseSeeds(input.text);
  if (seeds.length === 0) return { ok: false, error: `Saisissez 1 à ${MAX_SEEDS} mots-clés de départ, un par ligne.` };
  if (seeds.length > MAX_SEEDS) {
    return { ok: false, error: `${MAX_SEEDS} mots-clés de départ au plus : vous en avez saisi ${seeds.length}. Retirez-en ${seeds.length - MAX_SEEDS}.` };
  }
  const parsed = contentStrategyRequestSchema.safeParse({ seeds, locationCode: input.locationCode, languageCode: input.languageCode });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "La saisie est invalide." };
  return { ok: true, request: parsed.data };
}

// ─────────────────────────────────────────────────────────────
// États de la stratégie
// ─────────────────────────────────────────────────────────────

export type StrategyTone = "info" | "ok" | "error";

export interface StrategyStatusView {
  status: ContentStrategyStatus;
  label: string;
  tone: StrategyTone;
  /** Phrase affichée dans la barre d'état. */
  message: string;
  /** Vrai tant que le calcul se poursuit (lecture répétée). */
  inProgress: boolean;
  /** Vrai si la carte des sujets doit être affichée. */
  showResult: boolean;
  /** Vrai si le bouton « Réessayer » est proposé. */
  canRetry: boolean;
}

const FAILED_FALLBACK = "le calcul n’a pas abouti.";

/** Message d'une stratégie « en cours » dont plus rien ne tourne (le serveur a pu redémarrer). */
export const INTERRUPTED_MESSAGE = "Interrompue : le calcul ne tourne plus. Reprenez-le : ce qui est déjà payé ne sera pas facturé de nouveau.";

/**
 * Libellé, ton, message et contenu affiché pour chaque état d'une stratégie. `resumable` (donné par le serveur) signale
 * une stratégie « en cours » qui ne tourne plus : elle est présentée comme interrompue, avec la reprise proposée.
 */
export function describeStrategyStatus(strategy: Pick<ContentStrategyDto, "status" | "error" | "result">, resumable = false): StrategyStatusView {
  const label = CONTENT_STRATEGY_STATUS_LABELS[strategy.status];
  if (resumable && isInProgress(strategy.status)) {
    return { status: strategy.status, label: "Interrompue", tone: "error", message: INTERRUPTED_MESSAGE, inProgress: false, showResult: false, canRetry: true };
  }
  switch (strategy.status) {
    case "PENDING":
      return { status: "PENDING", label, tone: "info", message: "En attente… le calcul va démarrer.", inProgress: true, showResult: false, canRetry: false };
    case "RUNNING":
      return {
        status: "RUNNING",
        label,
        tone: "info",
        message: "En cours… les résultats sont lus puis regroupés en sujets.",
        inProgress: true,
        showResult: false,
        canRetry: false,
      };
    case "DONE":
      return { status: "DONE", label, tone: "ok", message: "Terminée", inProgress: false, showResult: strategy.result !== null, canRetry: false };
    case "FAILED": {
      const reason = strategy.error?.trim() || FAILED_FALLBACK;
      return { status: "FAILED", label, tone: "error", message: `Échouée : ${reason}`, inProgress: false, showResult: false, canRetry: true };
    }
  }
}

// ─────────────────────────────────────────────────────────────
// Lecture répétée de l'avancement
// ─────────────────────────────────────────────────────────────

/** Délai entre deux lectures de l'avancement. */
export const POLL_INTERVAL_MS = 4000;
/** Plafond de lectures (75 × 4 s = 5 minutes). */
export const MAX_POLL_ATTEMPTS = 75;

export const POLL_TIMEOUT_MESSAGE = "Le calcul prend plus de temps que prévu : vous pouvez fermer cette page, il continue en arrière-plan";

/** Vrai tant qu'un état justifie une nouvelle lecture. */
export function isInProgress(status: ContentStrategyStatus): boolean {
  return status === "PENDING" || status === "RUNNING";
}

export type PollDecision = "poll" | "finished" | "timeout";

/** Décide de la suite après `attempts` lectures déjà faites. */
export function pollDecision(status: ContentStrategyStatus, attempts: number, maxAttempts: number = MAX_POLL_ATTEMPTS): PollDecision {
  if (!isInProgress(status)) return "finished";
  return attempts >= maxAttempts ? "timeout" : "poll";
}

export type PollOutcome =
  | { kind: "finished"; state: StrategyState }
  | { kind: "timeout"; state: StrategyState }
  | { kind: "cancelled" }
  | { kind: "error"; error: unknown };

export interface PollDeps {
  /** Lecture de l'état (`api.getStrategy`). */
  read: (id: string) => Promise<StrategyState>;
  /** Attente entre deux lectures. */
  sleep: (ms: number) => Promise<void>;
  /** Faux dès que la lecture n'a plus lieu d'être (démontage, nouveau lancement). */
  isCurrent: () => boolean;
  /** Appelée à chaque état lu. */
  onUpdate: (state: StrategyState) => void;
  intervalMs?: number;
  maxAttempts?: number;
}

/**
 * Relit l'état d'une stratégie toutes les 4 s tant qu'elle est en attente ou en cours, dans la limite du plafond. La lecture
 * s'arrête dès que la stratégie est reprenable (le calcul ne tourne plus : le relire ne servirait à rien).
 * Une réponse tardive après annulation est ignorée. Ne lance jamais de nouveau calcul : seules des lectures sont faites.
 */
export async function pollStrategy(id: string, current: StrategyState | null, deps: PollDeps): Promise<PollOutcome> {
  const interval = deps.intervalMs ?? POLL_INTERVAL_MS;
  const max = deps.maxAttempts ?? MAX_POLL_ATTEMPTS;
  let latest = current;
  for (let attempts = 0; ; attempts += 1) {
    if (!deps.isCurrent()) return { kind: "cancelled" };
    if (latest) {
      const decision = latest.resumable ? "finished" : pollDecision(latest.strategy.status, attempts, max);
      if (decision === "finished") return { kind: "finished", state: latest };
      if (decision === "timeout") return { kind: "timeout", state: latest };
      await deps.sleep(interval);
      if (!deps.isCurrent()) return { kind: "cancelled" };
    }
    try {
      latest = await deps.read(id);
    } catch (error) {
      return deps.isCurrent() ? { kind: "error", error } : { kind: "cancelled" };
    }
    if (!deps.isCurrent()) return { kind: "cancelled" };
    deps.onUpdate(latest);
  }
}

// ─────────────────────────────────────────────────────────────
// Carte des sujets
// ─────────────────────────────────────────────────────────────

export interface KeywordRow {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
}

export interface SharedUrl {
  href: string;
  /** Texte du lien : l'adresse sans protocole ni barre finale. */
  label: string;
}

export interface TopicCardData {
  id: string;
  label: string;
  /** Somme des volumes connus ; nul si aucun volume n'est connu (jamais 0 à la place d'une donnée inconnue). */
  totalVolume: number | null;
  /** Difficulté moyenne arrondie des mots-clés dont la difficulté est connue ; nulle sinon. */
  averageDifficulty: number | null;
  keywordCount: number;
  pillar: KeywordRow & { sharedUrls: SharedUrl[]; sharedLabel: string };
  subpages: KeywordRow[];
  subpageCount: number;
  subpageCountLabel: string;
}

const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Somme des volumes connus ; nulle si aucun n'est connu. */
export function sumKnownVolumes(keywords: readonly Pick<StrategyKeyword, "volume">[]): number | null {
  let total = 0;
  let known = 0;
  for (const k of keywords) {
    if (isNum(k.volume)) {
      total += k.volume;
      known += 1;
    }
  }
  return known > 0 ? total : null;
}

/** Moyenne arrondie des difficultés connues ; nulle si aucune n'est connue. */
export function averageKnownDifficulty(keywords: readonly Pick<StrategyKeyword, "difficulty">[]): number | null {
  const values = keywords.map((k) => k.difficulty).filter(isNum);
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

/** Libellé de pluriel : « 1 sous-page », « 4 sous-pages », « Aucune sous-page ». */
export function subpageCountLabel(count: number): string {
  if (count <= 0) return "Aucune sous-page";
  return count === 1 ? "1 sous-page" : `${count} sous-pages`;
}

/** « Partagée par plusieurs mots-clés » : nombre d'adresses communes du pilier. */
export function sharedUrlsLabel(count: number): string {
  if (count <= 0) return "Aucune adresse commune";
  return count === 1 ? "1 adresse commune" : `${count} adresses communes`;
}

/** Texte d'une adresse sans protocole ni barre finale. */
export function urlLabel(href: string): string {
  return href.replace(/^https?:\/\//i, "").replace(/\/$/, "");
}

/** Adresses communes du pilier : liens http(s) seulement, sans doublon. */
export function safeSharedUrls(urls: readonly string[]): SharedUrl[] {
  const seen = new Set<string>();
  const out: SharedUrl[] = [];
  for (const url of urls) {
    const href = safeHttpUrl(url);
    if (!href || seen.has(href)) continue;
    seen.add(href);
    out.push({ href, label: urlLabel(href) });
  }
  return out;
}

/** Comparaison de volumes décroissants, valeurs inconnues à la fin. */
function byVolumeDesc<T extends { volume: number | null }>(a: T, b: T): number {
  if (isNum(a.volume) && isNum(b.volume)) return b.volume - a.volume;
  if (isNum(a.volume)) return -1;
  if (isNum(b.volume)) return 1;
  return 0;
}

function toRow(k: StrategyKeyword): KeywordRow {
  return { keyword: k.keyword, volume: isNum(k.volume) ? k.volume : null, difficulty: isNum(k.difficulty) ? k.difficulty : null };
}

/** Données d'affichage d'un sujet. */
export function topicCardData(topic: StrategyTopic): TopicCardData {
  // Le pilier fait partie des mots-clés du sujet ; s'il y manque, il est compté une fois.
  const hasPillar = topic.keywords.some((k) => k.keyword === topic.pillar.keyword);
  const all = hasPillar ? topic.keywords : [topic.pillar, ...topic.keywords];
  const sharedUrls = safeSharedUrls(topic.pillar.sharedUrls);
  const subpages = [...topic.subpages].map(toRow).sort(byVolumeDesc);
  return {
    id: topic.id,
    label: topic.label,
    totalVolume: sumKnownVolumes(all),
    averageDifficulty: averageKnownDifficulty(all),
    keywordCount: all.length,
    pillar: { ...toRow(topic.pillar), sharedUrls, sharedLabel: sharedUrlsLabel(sharedUrls.length) },
    subpages,
    subpageCount: subpages.length,
    subpageCountLabel: subpageCountLabel(subpages.length),
  };
}

/** Sujets triés par volume cumulé décroissant (volume inconnu à la fin, puis ordre alphabétique). */
export function sortedTopicCards(result: Pick<ContentStrategyResult, "topics">): TopicCardData[] {
  return result.topics
    .map(topicCardData)
    .sort((a, b) => byVolumeDesc({ volume: a.totalVolume }, { volume: b.totalVolume }) || a.label.localeCompare(b.label, "fr"));
}

/** Mots-clés non rattachés, du plus au moins recherché. */
export function sortedUnassigned(result: Pick<ContentStrategyResult, "unassigned">): KeywordRow[] {
  return result.unassigned.map(toRow).sort(byVolumeDesc);
}

/** « 3 adresses communes sur 10 » : seuil de similarité utilisé pour regrouper les mots-clés. */
export function similarityLabel(similarity: number): string {
  const n = Number.isFinite(similarity) ? Math.max(0, Math.round(similarity)) : 0;
  return `${n} ${n > 1 ? "adresses communes" : "adresse commune"} sur ${SERP_SIZE_FOR_SIMILARITY}`;
}

/** Phrase de synthèse du résultat : « 4 sujets, 3 mots-clés non rattachés ». */
export function resultSummary(result: Pick<ContentStrategyResult, "topics" | "unassigned">): string {
  const topics = result.topics.length;
  const left = result.unassigned.length;
  const topicsText = topics === 0 ? "Aucun sujet" : topics === 1 ? "1 sujet" : `${topics} sujets`;
  const leftText = left === 0 ? "aucun mot-clé non rattaché" : left === 1 ? "1 mot-clé non rattaché" : `${left} mots-clés non rattachés`;
  return `${topicsText}, ${leftText}`;
}

/** Un lien de retour d'envoi n'est affiché que s'il reste dans l'application (chemin absolu, pas d'adresse externe). */
export function isInternalHref(href: string | null | undefined): href is string {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//");
}
