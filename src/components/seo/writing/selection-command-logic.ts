import {
  MAX_CONTEXT_LENGTH,
  SELECTION_COMMANDS,
  selectionCommandRequestSchema,
  type SelectionCommand,
  type SelectionCommandRequest,
} from "@/lib/seo/writing/types";
import type { EditorSelection } from "./api-types";

/**
 * Logique pure de la barre de commandes IA sur la sélection : construction de la requête, textes, règles d'activation.
 * Aucun accès à React ni au réseau.
 */

export type AcceptMode = "replace" | "insert_after";

export type SelectionRequestField = "selection" | "question" | "instruction" | "command" | "context";

export type BuildRequestResult =
  | { ok: true; request: SelectionCommandRequest }
  | { ok: false; field: SelectionRequestField; message: string };

export const NO_SELECTION_MESSAGE = "Sélectionnez un passage du texte pour utiliser l'IA";
export const SELECTION_CHANGED_MESSAGE = "La sélection a changé";
export const AI_MAY_BE_WRONG_NOTICE = "L'IA peut se tromper : relisez le texte avant de le garder.";

/** Coupe un texte à `max` caractères sans séparer une paire de substitution (émoji, etc.). */
export function truncateSafe(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  let end = max;
  const last = text.charCodeAt(end - 1);
  // Moitié haute d'une paire coupée en deux : on la retire aussi.
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

const FIELDS: readonly SelectionRequestField[] = ["selection", "question", "instruction", "command", "context"];

function toField(path: ReadonlyArray<PropertyKey>): SelectionRequestField {
  const head = path[0];
  return FIELDS.find((f) => f === head) ?? "selection";
}

/**
 * Construit la requête envoyée à l'IA. Le contexte est tronqué sans bruit (il n'est qu'un repère) ; la sélection, la
 * question et la consigne ne le sont jamais, car les couper changerait le sens de la demande : un message français
 * est renvoyé à la place. La question n'est transmise que pour « Poser une question ».
 */
export function buildSelectionRequest(input: {
  command: SelectionCommand;
  selection: EditorSelection | null;
  question?: string;
  instruction?: string;
}): BuildRequestResult {
  if (!input.selection || !input.selection.text.trim()) {
    return { ok: false, field: "selection", message: "Sélectionnez d'abord un passage du texte." };
  }
  const question = input.command === "ask" ? input.question?.trim() : undefined;
  const instruction = input.instruction?.trim();
  const candidate = {
    command: input.command,
    selection: input.selection.text,
    context: truncateSafe(input.selection.context, MAX_CONTEXT_LENGTH) || undefined,
    question: question || undefined,
    instruction: instruction || undefined,
  };
  const parsed = selectionCommandRequestSchema.safeParse(candidate);
  if (parsed.success) return { ok: true, request: parsed.data };
  const issue = parsed.error.issues[0];
  return { ok: false, field: toField(issue?.path ?? []), message: issue?.message ?? "La demande n'est pas valide." };
}

/** Vrai si la commande peut être lancée : un passage est sélectionné et, pour une question, elle est saisie. */
export function canRun(selection: EditorSelection | null, command: SelectionCommand, question: string): boolean {
  if (!selection || !selection.text.trim()) return false;
  if (command === "ask" && !question.trim()) return false;
  return true;
}

/** Libellé du bouton qui lance la commande choisie. */
export function runButtonLabel(command: SelectionCommand): string {
  switch (command) {
    case "rephrase":
      return "Reformuler la sélection";
    case "expand":
      return "Développer la sélection";
    case "summarize":
      return "Résumer la sélection";
    case "continue":
      return "Rédiger la suite";
    case "ask":
      return "Poser la question";
  }
}

/** Phrase d'aide sous les boutons : ce que fait la commande choisie. */
export function commandHelp(command: SelectionCommand): string {
  return SELECTION_COMMANDS.find((c) => c.id === command)?.description ?? "";
}

const NUMBER = new Intl.NumberFormat("fr-FR");

/** « Passage sélectionné : 128 caractères » (nombre en fr-FR, singulier pour 1). */
export function selectionLengthLabel(selection: EditorSelection | null): string {
  const n = selection?.text.length ?? 0;
  return `Passage sélectionné : ${NUMBER.format(n)} ${n > 1 ? "caractères" : "caractère"}`;
}

/** Découpe une proposition en paragraphes (séparés par une ligne vide) pour l'aperçu. */
export function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Vrai si la sélection actuelle n'est plus celle sur laquelle la commande a été lancée. */
export function selectionChangedSince(launched: EditorSelection | null, current: EditorSelection | null): boolean {
  if (!launched) return false;
  if (!current) return true;
  return launched.text !== current.text;
}

export interface AcceptOption {
  how: AcceptMode;
  label: string;
}

/** Actions proposées une fois la proposition terminée : une réponse à une question ne remplace jamais le texte. */
export function acceptOptions(command: SelectionCommand): AcceptOption[] {
  if (command === "ask") return [{ how: "insert_after", label: "Insérer après" }];
  return [
    { how: "replace", label: "Remplacer la sélection" },
    { how: "insert_after", label: "Insérer après" },
  ];
}

/** Libellé du bouton qui écarte la proposition. */
export function dismissLabel(command: SelectionCommand): string {
  return command === "ask" ? "Fermer" : "Refuser";
}
