/**
 * Logique pure du panneau des titres et descriptions : statut de longueur en texte, ton visuel, jauge,
 * recalcul quand l'utilisateur modifie une proposition, texte copié, conditions d'activation.
 */
import {
  DESCRIPTION_LENGTH,
  MAX_CONTENT_LENGTH,
  TITLE_LENGTH,
  lengthStatus,
  type LengthKind,
  type LengthStatus,
  type TitleDescriptionProposals,
  type TitleProposalsRequest,
} from "@/lib/seo/writing/types";

/** Seuils de longueur d'un type de texte. */
export function lengthBounds(kind: LengthKind): { min: number; ideal: number; max: number } {
  return kind === "title" ? TITLE_LENGTH : DESCRIPTION_LENGTH;
}

/** Longueur mesurée comme Google la lit : espaces de bord retirés, espaces répétés réduits à un. */
export function measuredLength(text: string): number {
  return (text ?? "").trim().replace(/\s+/g, " ").length;
}

function plural(count: number): string {
  return count > 1 ? "caractères" : "caractère";
}

const STATUS_TEXT: Record<LengthStatus, string> = {
  ok: "longueur idéale",
  long: "trop long, risque d'être coupé dans Google",
  short: "trop court",
};

/** Statut d'une proposition, éventuellement modifiée (texte vide = trop court). */
export function proposalStatus(kind: LengthKind, text: string): LengthStatus {
  return measuredLength(text) === 0 ? "short" : lengthStatus(kind, text);
}

/** Texte du statut, par exemple « 54 caractères : longueur idéale ». Recalculé à chaque modification. */
export function lengthStatusText(kind: LengthKind, text: string): string {
  const count = measuredLength(text);
  return `${count} ${plural(count)} : ${STATUS_TEXT[proposalStatus(kind, text)]}`;
}

export interface LengthTone {
  /** Classe du texte du statut. */
  text: string;
  /** Classe de la barre de la jauge. */
  bar: string;
  /** Symbole placé devant le statut (la couleur n'est jamais seule). */
  symbol: string;
}

/** Ton visuel : vert quand c'est bon, rouge trop long, ambre trop court. Toujours accompagné du texte et d'un symbole. */
export function lengthTone(status: LengthStatus): LengthTone {
  if (status === "ok") return { text: "text-ok", bar: "bg-ok", symbol: "✓" };
  if (status === "long") return { text: "text-urgent", bar: "bg-urgent", symbol: "!" };
  return { text: "text-amber-500", bar: "bg-amber-500", symbol: "↑" };
}

/** Remplissage de la jauge en pourcentage de la longueur maximale (0 à 100, entier). */
export function gaugePercent(kind: LengthKind, text: string): number {
  const pct = Math.round((measuredLength(text) / lengthBounds(kind).max) * 100);
  return Math.max(0, Math.min(100, pct));
}

/** Positions (en %) des repères « minimum » sur la jauge. */
export function gaugeMinMarker(kind: LengthKind): number {
  const b = lengthBounds(kind);
  return Math.round((b.min / b.max) * 100);
}

/** Textes courants des champs modifiables. */
export interface ProposalDrafts {
  titles: string[];
  descriptions: string[];
}

export function draftsFromProposals(proposals: TitleDescriptionProposals): ProposalDrafts {
  return { titles: proposals.titles.map((p) => p.text), descriptions: proposals.descriptions.map((p) => p.text) };
}

/** Remplace une proposition modifiée sans toucher aux autres. */
export function updateDraft(drafts: ProposalDrafts, kind: LengthKind, index: number, value: string): ProposalDrafts {
  const key = kind === "title" ? "titles" : "descriptions";
  if (index < 0 || index >= drafts[key].length) return drafts;
  const next = drafts[key].slice();
  next[index] = value;
  return { ...drafts, [key]: next };
}

/** Texte copié ou appliqué : espaces de bord retirés, retours à la ligne réduits à un espace. */
export function prepareCopyText(text: string): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** Texte brut d'un contenu HTML, pour ne pas envoyer le balisage à l'IA. */
export function htmlToPlainText(html: string): string {
  return (html ?? "")
    .replace(/<\/(p|div|h[1-6]|li)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Raison pour laquelle le bouton « Proposer » est inactif ; nulle quand il est utilisable. */
export function proposeDisabledReason(input: { keyword: string; content: string }): string | null {
  const hasKeyword = input.keyword.trim().length > 0;
  const hasContent = htmlToPlainText(input.content).length > 0;
  if (!hasKeyword && !hasContent) return "Indiquez un mot-clé ou écrivez un peu de contenu pour obtenir des propositions.";
  if (!hasKeyword) return "Indiquez le mot-clé cible du document : il est nécessaire pour proposer des titres.";
  return null;
}

/** Demande envoyée à l'accès : titre et contenu facultatifs, omis s'ils sont vides. */
export function buildTitlesRequest(input: { keyword: string; title: string; content: string }): TitleProposalsRequest {
  const request: TitleProposalsRequest = { keyword: input.keyword.trim() };
  const title = input.title.trim();
  if (title) request.title = title;
  const content = htmlToPlainText(input.content).slice(0, MAX_CONTENT_LENGTH);
  if (content) request.content = content;
  return request;
}

/** Copie dans le presse-papiers ; repli par sélection temporaire si l'API moderne est indisponible. Renvoie vrai si la copie a réussi. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // On tente le repli ci-dessous.
  }
  try {
    if (typeof document === "undefined") return false;
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** Message de confirmation (ou d'échec) après une copie. */
export function copyFeedback(ok: boolean, what: string): string {
  return ok ? `${what} copié dans le presse-papiers.` : "La copie a échoué : sélectionnez le texte puis copiez-le avec Ctrl+C.";
}
