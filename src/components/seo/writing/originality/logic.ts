/**
 * Logique pure de l'onglet « Originalité » de l'éditeur de rédaction (sans React ni DOM) :
 * libellés, niveaux, formats d'affichage et regroupement des passages repris.
 */
import {
  MAX_HISTORY,
  SCORE_THRESHOLDS,
  type CopiedPassage,
  type OriginalityLevel,
  type ParaphrasedPassage,
  type OriginalityReport,
  type OriginalityRun,
  type OriginalitySource,
} from "@/lib/seo/originality/types";
import type { OriginalityHistoryItem, OriginalityQuoteView } from "./overview";
import { readableMessage } from "../service-error";

export const LEVEL_LABELS: Record<OriginalityLevel, string> = {
  good: "Texte original",
  watch: "À surveiller",
  low: "Trop repris",
};

export const LEVEL_ADVICE: Record<OriginalityLevel, string> = {
  good: "Votre texte est original : vous pouvez le publier tel quel.",
  watch: "Reformulez les passages signalés pour vous démarquer davantage des sources.",
  low: "Trop de passages sont repris d'autres textes : réécrivez-les avant de publier.",
};

/** Niveau d'une note ; une valeur hors 0-100 est bornée, une valeur illisible (NaN) compte pour 0. */
export function levelOfScore(score: number): OriginalityLevel {
  const s = Number.isFinite(score) ? Math.min(100, Math.max(0, score)) : 0;
  if (s >= SCORE_THRESHOLDS.good) return "good";
  if (s >= SCORE_THRESHOLDS.watch) return "watch";
  return "low";
}

const CLASSES: Record<OriginalityLevel, { text: string; bar: string; badge: string }> = {
  good: { text: "text-ok", bar: "bg-ok", badge: "border-ok/40 bg-ok/10 text-ok" },
  watch: { text: "text-warning", bar: "bg-warning", badge: "border-warning/40 bg-warning/10 text-warning" },
  low: { text: "text-destructive", bar: "bg-destructive", badge: "border-destructive/40 bg-destructive/10 text-destructive" },
};

export function levelClasses(level: OriginalityLevel): { text: string; bar: string; badge: string } {
  return CLASSES[level];
}

/** « 0,002 $ », « 0,01 $ », « 1,25 $ » ; zéro (ou valeur illisible) → « Gratuit ». */
export function formatCostUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "Gratuit";
  const rounded = Math.round(usd * 1000) / 1000;
  if (rounded === 0) return "moins de 0,001 $";
  let text = rounded.toFixed(3);
  if (text.endsWith("0")) text = text.slice(0, -1); // jamais moins de 2 décimales
  return `${text.replace(".", ",")} $`;
}

function plural(n: number, one: string, many: string): string {
  return n > 1 ? many : one;
}

/** Service mis en cause par un message du devis : l'IA par défaut, les données de recherche s'il cite DataForSEO. */
export function originalityService(message: string): "ai" | "labs" {
  return /dataforseo/i.test(message) ? "labs" : "ai";
}

/** Raison qui interdit l'analyse (champ facultatif `block` du devis), ou `null`. */
export function quoteBlockMessage(q: OriginalityQuoteView): string | null {
  const message = q.block?.message;
  return message ? readableMessage(message, originalityService(message)) : null;
}

export function quoteSummary(q: OriginalityQuoteView): { lines: string[]; costLabel: string; siteOnly: boolean } {
  const lines: string[] = [];
  if (q.pagesToRead <= 0) lines.push("Aucune page concurrente à lire");
  else lines.push(`${q.pagesToRead} ${plural(q.pagesToRead, "page concurrente", "pages concurrentes")} à lire`);
  if (q.siteDocuments <= 0) lines.push("Aucun autre texte de votre site à comparer");
  else lines.push(`${q.siteDocuments} ${plural(q.siteDocuments, "autre texte de votre site comparé", "autres textes de votre site comparés")}`);
  if (q.serpCached) lines.push("Classement Google déjà en cache : aucun coût");
  if (typeof q.aiCostUsd === "number" && Number.isFinite(q.aiCostUsd) && q.aiCostUsd > 0) {
    lines.push(`Recherche de reformulations par IA : jusqu'à ${formatCostUsd(q.aiCostUsd)}`);
  }
  const free = !Number.isFinite(q.estimatedCostUsd) || q.estimatedCostUsd <= 0;
  const costLabel = free ? "Gratuit (relevé Google en cache)" : formatCostUsd(q.estimatedCostUsd);
  return { lines, costLabel, siteOnly: q.mode === "site_only" || q.pagesToRead === 0 };
}

/** « 24 oct. 2026 à 14:05 » ; date invalide → « date inconnue ». */
export function formatRunDate(iso: string, opts?: { timeZone?: string }): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "date inconnue";
  try {
    const parts = new Intl.DateTimeFormat("fr-FR", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      ...(opts?.timeZone ? { timeZone: opts.timeZone } : {}),
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("day")} ${get("month")} ${get("year")} à ${get("hour")}:${get("minute")}`;
  } catch {
    return "date inconnue";
  }
}

export function sortPassages(p: readonly CopiedPassage[]): CopiedPassage[] {
  return [...p].sort((a, b) => a.start - b.start || a.end - b.end);
}

export function sortParaphrases(p: readonly ParaphrasedPassage[]): ParaphrasedPassage[] {
  return [...p].sort((a, b) => a.start - b.start || a.end - b.end);
}

export interface SourceSummary {
  source: OriginalitySource;
  passageCount: number;
  copiedWords: number;
  /** Reformulations probables citant cette source (comptées à part : elles n'entrent pas dans les mots repris). */
  paraphraseCount: number;
}

export function summarizeSources(report: OriginalityReport): SourceSummary[] {
  const byId = new Map<string, SourceSummary>();
  for (const source of report.sources) byId.set(source.id, { source, passageCount: 0, copiedWords: 0, paraphraseCount: 0 });
  for (const passage of report.passages) {
    const entry = byId.get(passage.sourceId);
    if (!entry) continue;
    entry.passageCount += 1;
    entry.copiedWords += passage.wordCount;
  }
  for (const paraphrase of report.paraphrases ?? []) {
    const entry = byId.get(paraphrase.sourceId);
    if (entry) entry.paraphraseCount += 1;
  }
  return [...byId.values()].sort(
    (a, b) => b.copiedWords - a.copiedWords || (a.source.id < b.source.id ? -1 : a.source.id > b.source.id ? 1 : 0),
  );
}

export function sourceOfPassage(report: OriginalityReport, passage: { sourceId: string }): OriginalitySource | null {
  return report.sources.find((s) => s.id === passage.sourceId) ?? null;
}

/** URL affichable comme lien : seulement http(s) valide. */
export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export function siteDocumentHref(siteId: string, documentId: string): string {
  return `/seo/${encodeURIComponent(siteId)}/redaction/${encodeURIComponent(documentId)}`;
}

export function scoreHeadline(report: OriginalityReport): string {
  if (!(report.wordCount > 0)) return "Aucun mot à analyser";
  return `${report.copiedWordCount} ${plural(report.copiedWordCount, "mot", "mots")} repris sur ${report.wordCount}`;
}

function labelOrDefault(label: string): string {
  return label.trim() || "Source sans titre";
}

export function sourceLabel(source: OriginalitySource): string {
  const label = labelOrDefault(source.label);
  if (source.kind === "SITE_DOCUMENT") return `Votre texte · ${label}`;
  return source.position != null ? `n° ${source.position} sur Google · ${label}` : label;
}

export function passageTitle(passage: CopiedPassage, source: OriginalitySource | null): string {
  const words = `${passage.wordCount} ${plural(passage.wordCount, "mot", "mots")}`;
  return `${words} · ${source ? labelOrDefault(source.label) : "Source inconnue"}`;
}

type SegmenterCtor = new (locale?: string, options?: { granularity: string }) => { segment(input: string): Iterable<{ segment: string }> };

function graphemes(text: string): string[] {
  const Seg = (Intl as unknown as { Segmenter?: SegmenterCtor }).Segmenter;
  if (Seg) return Array.from(new Seg("fr", { granularity: "grapheme" }).segment(text), (s) => s.segment);
  return Array.from(text);
}

/** Coupe à `max` caractères visibles au plus (« … » compris), sur une frontière de mot, sans casser un emoji. */
export function ellipsize(text: string, max: number): string {
  const chars = graphemes(text.trim());
  if (chars.length <= max) return chars.join("");
  if (max <= 1) return max === 1 ? "…" : "";
  const room = max - 1;
  let cut = room;
  if (!/\s/.test(chars[room] ?? "")) {
    let i = room;
    while (i > 0 && !/\s/.test(chars[i - 1])) i -= 1;
    if (i > 0) cut = i; // sinon un seul mot trop long : coupe franche
  }
  return `${chars.slice(0, cut).join("").trimEnd()}…`;
}

export function effectiveStale(run: OriginalityRun, ctx: { textChanged: boolean }): boolean {
  return run.stale || ctx.textChanged;
}

export function historyEntries(
  history: readonly OriginalityHistoryItem[],
  currentId: string | null,
  opts?: { timeZone?: string },
): { id: string; score: number; level: OriginalityLevel; date: string; current: boolean; stale: boolean }[] {
  return history.slice(0, MAX_HISTORY).map((run) => ({
    id: run.id,
    score: run.score,
    level: run.level,
    date: formatRunDate(run.createdAt, opts),
    current: run.id === currentId,
    stale: run.stale,
  }));
}

/**
 * Texte de référence d'un relevé qu'on vient de charger : le texte actuel si le serveur dit que le relevé correspond au texte
 * enregistré ET que l'éditeur n'a aucune modification en attente ; sinon `null` (relevé tenu pour périmé, pas de surlignage).
 */
export function baselineAfterLoad(latest: { stale: boolean } | null, dirty: boolean, plainText: string): string | null {
  return latest && !latest.stale && !dirty ? plainText : null;
}
