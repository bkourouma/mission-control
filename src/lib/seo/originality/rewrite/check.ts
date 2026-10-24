/** Contrôles serveur d'une proposition de réécriture (fonctions pures, moteur d'originalité réel). */
import { computeOriginality, type EngineSource } from "../engine";
import { LENGTH_TOLERANCE, RETRY_REASON_COPIED, RETRY_REASON_KEYWORD, RETRY_REASON_LENGTH, RETRY_REASON_MISSING } from "./prompt";

function countWords(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}

/** Minuscules, sans accents, apostrophes et espaces normalisés : pour comparer un mot-clé. */
function normalizeKeyword(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’‘ʼ]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function engineSource(id: string, kind: EngineSource["kind"], label: string, text: string): EngineSource {
  return { id, kind, label, url: null, documentId: null, position: null, text };
}

/** Vrai si la proposition reprend encore au moins un passage (≥ 8 mots) de la source ou du passage original. */
export function isStillCopied(input: { rewritten: string; original: string; excerpt: string; sourceLabel: string }): boolean {
  const report = computeOriginality({
    text: input.rewritten,
    sources: [
      engineSource("source", "COMPETITOR", input.sourceLabel, input.excerpt),
      engineSource("original", "SITE_DOCUMENT", "Passage original", input.original),
    ],
  });
  return report.passages.length > 0;
}

/** Longueur en mots à plus ou moins 30 % de l'original. */
export function lengthRatioOk(original: string, rewritten: string): boolean {
  const base = countWords(original);
  if (base === 0) return true;
  const ratio = countWords(rewritten) / base;
  return ratio >= 1 - LENGTH_TOLERANCE - 1e-9 && ratio <= 1 + LENGTH_TOLERANCE + 1e-9;
}

/** Le mot-clé de l'original est-il toujours là ? Sans objet (vrai) si l'original ne le contient pas. */
export function keywordKept(keyword: string, original: string, rewritten: string): boolean {
  const k = normalizeKeyword(keyword);
  if (!k) return true;
  if (!normalizeKeyword(original).includes(k)) return true;
  return normalizeKeyword(rewritten).includes(k);
}

const QUOTE_PAIRS: Array<[string, string]> = [
  ["«", "»"],
  ["“", "”"],
  ['"', '"'],
  ["'", "'"],
];

/** Texte brut propre : sans balise, espaces réduits, sans guillemets d'enrobage évidents. */
export function cleanRewrite(text: string): string {
  let out = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 2; i++) {
    let stripped = false;
    for (const [open, close] of QUOTE_PAIRS) {
      if (out.length < 2 || !out.startsWith(open) || !out.endsWith(close)) continue;
      const inner = out.slice(open.length, out.length - close.length);
      if (inner.includes(open) || inner.includes(close)) continue;
      out = inner.trim();
      stripped = true;
      break;
    }
    if (!stripped) break;
  }
  return out;
}

/** Remarques en français sur une proposition ; null s'il n'y a rien à dire. */
export function buildNote(input: { keyword: string; original: string; rewritten: string }): string | null {
  const notes: string[] = [];
  const keyword = input.keyword.trim();
  if (keyword && normalizeKeyword(input.original).includes(normalizeKeyword(keyword))) {
    notes.push(
      keywordKept(keyword, input.original, input.rewritten)
        ? "Le mot-clé a été conservé."
        : `Le mot-clé « ${keyword} » n'apparaît plus dans cette proposition.`,
    );
  }
  if (!lengthRatioOk(input.original, input.rewritten)) notes.push("La longueur diffère de plus de 30 % de l'original.");
  return notes.length ? notes.join(" ") : null;
}

export interface RewriteAssessment {
  copied: boolean;
  lengthOk: boolean;
  keywordOk: boolean;
  /** Motifs de refus (pour la retentative) ; vide si la proposition est conforme. */
  reasons: string[];
}

/** Contrôle complet d'une proposition déjà nettoyée ; une proposition vide est refusée. */
export function assessRewrite(input: {
  rewritten: string;
  original: string;
  excerpt: string;
  sourceLabel: string;
  keyword: string;
}): RewriteAssessment {
  if (!input.rewritten.trim()) return { copied: false, lengthOk: false, keywordOk: false, reasons: [RETRY_REASON_MISSING] };
  const copied = isStillCopied(input);
  const lengthOk = lengthRatioOk(input.original, input.rewritten);
  const keywordOk = keywordKept(input.keyword, input.original, input.rewritten);
  const reasons: string[] = [];
  if (copied) reasons.push(RETRY_REASON_COPIED);
  if (!lengthOk) reasons.push(RETRY_REASON_LENGTH);
  if (!keywordOk) reasons.push(RETRY_REASON_KEYWORD);
  return { copied, lengthOk, keywordOk, reasons };
}
