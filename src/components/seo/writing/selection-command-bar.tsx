"use client";

import { ChevronDown, Sparkles, Square } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { SELECTION_COMMANDS, type SelectionCommand, type SelectionCommandRequest } from "@/lib/seo/writing/types";
import type { EditorSelection, WritingApi } from "./api-types";
import { ServiceNotice } from "./service-notice";
import {
  acceptOptions,
  AI_MAY_BE_WRONG_NOTICE,
  buildProposal,
  buildSelectionRequest,
  canRun,
  commandHelp,
  dismissLabel,
  NO_SELECTION_MESSAGE,
  plainProposal,
  runButtonLabel,
  selectionChangedSince,
  SELECTION_CHANGED_MESSAGE,
  selectionLengthLabel,
  splitParagraphs,
  type AcceptMode,
  type SelectionRequestField,
} from "./selection-command-logic";
import { useTextStream } from "./use-text-stream";

export interface SelectionCommandBarProps {
  api: WritingApi;
  documentId: string;
  siteId: string;
  selection: EditorSelection | null;
  /** `html` : HTML nettoyé par le serveur, à insérer tel quel ; absent pour un texte brut. */
  onAccept: (text: string, how: AcceptMode, html?: string) => void;
  className?: string;
  /** Commande choisie au départ (« Reformuler » par défaut). */
  initialCommand?: SelectionCommand;
}

const COLLAPSED_HINT = "Sélectionnez un passage pour le reformuler, le développer ou poser une question";

const DISABLED_CLASSES = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/**
 * Barre de commandes IA sur le passage sélectionné de l'éditeur. La proposition arrive au fil de l'eau ; rien n'est
 * appliqué au texte sans un clic sur « Remplacer la sélection » ou « Insérer après ».
 */
export function SelectionCommandBar({ api, documentId, siteId, selection, onAccept, className, initialCommand = "rephrase" }: SelectionCommandBarProps) {
  const uid = useId();
  const [command, setCommand] = useState<SelectionCommand>(initialCommand);
  const [question, setQuestion] = useState("");
  const [instruction, setInstruction] = useState("");
  const [fieldError, setFieldError] = useState<{ field: SelectionRequestField; message: string } | null>(null);
  // Commande et passage sur lesquels la proposition affichée a été demandée.
  const [launched, setLaunched] = useState<{ command: SelectionCommand; selection: EditorSelection } | null>(null);
  const requestRef = useRef<SelectionCommandRequest | null>(null);
  // HTML final nettoyé par le serveur, reçu à la fin du flux.
  const [finalHtml, setFinalHtml] = useState<string | null>(null);
  // Replié par défaut, et jamais ouvert par la sélection : le texte de l'éditeur ne doit pas bouger.
  const [open, setOpen] = useState(false);

  const stream = useTextStream((signal) => {
    const request = requestRef.current;
    if (!request) throw new Error("Aucune demande à envoyer.");
    setFinalHtml(null);
    return api.runSelectionCommand(documentId, request, signal, { onDone: setFinalHtml });
  });
  const { phase, text } = stream.state;
  const streaming = phase === "streaming";
  const hasSelection = selection !== null && selection.text.trim().length > 0;
  const runnable = canRun(selection, command, question) && !streaming;
  const showProposal = phase === "streaming" || phase === "done" || phase === "stopped";
  const proposalCommand = launched?.command ?? command;
  // Une génération en cours ou une proposition affichée maintient le panneau ouvert.
  const expanded = open || showProposal;
  const bodyId = `${uid}-body`;
  const changed = selectionChangedSince(launched?.selection ?? null, selection);
  const questionId = `${uid}-question`;
  const instructionId = `${uid}-instruction`;
  const questionError = fieldError?.field === "question" ? fieldError : null;
  const instructionError = fieldError?.field === "instruction" ? fieldError : null;

  function chooseCommand(next: SelectionCommand) {
    if (streaming) return;
    setCommand(next);
    setFieldError(null);
  }

  function run() {
    if (!runnable) return;
    const built = buildSelectionRequest({ command, selection, question, instruction });
    if (!built.ok) {
      setFieldError({ field: built.field, message: built.message });
      return;
    }
    setFieldError(null);
    requestRef.current = built.request;
    setLaunched({ command, selection: selection as EditorSelection });
    void stream.run();
  }

  function close() {
    stream.reset();
    setLaunched(null);
  }

  // Pendant le flux, seul un aperçu en texte est affiché : jamais de balises en clair.
  const finished = phase === "done";
  const proposal = finished ? buildProposal(text, finalHtml) : { text: plainProposal(text), html: null };

  function accept(how: AcceptMode) {
    if (!proposal.text.trim()) return;
    onAccept(proposal.text, how, proposal.html ?? undefined);
    close();
  }

  const paragraphs = splitParagraphs(proposal.text);

  return (
    <section aria-label="Commandes IA sur la sélection" className={cn("min-w-0 space-y-3 rounded-lg border border-border bg-card p-3", className)}>
      <div>
        <h3 className="text-sm font-medium">
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={bodyId}
            aria-disabled={showProposal || undefined}
            onClick={() => {
              if (!showProposal) setOpen(!open);
            }}
            className="flex min-h-11 w-full items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-default"
          >
            <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">Assistant IA</span>
            <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", expanded && "rotate-180")} aria-hidden />
          </button>
        </h3>

        <p role="status" className="text-xs text-muted-foreground">
          {hasSelection ? selectionLengthLabel(selection) : expanded ? NO_SELECTION_MESSAGE : COLLAPSED_HINT}
        </p>
      </div>

      {/* Toujours monté : la consigne, la question et la proposition survivent au repli. */}
      <div id={bodyId} hidden={!expanded}>
        <div className="space-y-3">
          <div role="group" aria-label="Commande" className="flex flex-wrap gap-2">
            {SELECTION_COMMANDS.map((c) => {
              const disabled = !hasSelection || streaming;
              const active = c.id === command;
              return (
                <Button
                  key={c.id}
                  type="button"
                  size="sm"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  aria-disabled={disabled || undefined}
                  className={DISABLED_CLASSES}
                  onClick={() => {
                    if (!disabled) chooseCommand(c.id);
                  }}
                >
                  {c.label}
                </Button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{commandHelp(command)}</p>

          {command === "ask" && (
            <div className="space-y-1">
              <label htmlFor={questionId} className="text-sm font-medium">
                Votre question
              </label>
              <Input
                id={questionId}
                value={question}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  if (fieldError?.field === "question") setFieldError(null);
                }}
                placeholder="Par exemple : cette phrase est-elle exacte ?"
                aria-invalid={questionError ? true : undefined}
                aria-describedby={questionError ? `${questionId}-error` : undefined}
                disabled={streaming}
              />
              {questionError && (
                <p id={`${questionId}-error`} role="alert" className="text-xs text-destructive">
                  {questionError.message}
                </p>
              )}
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor={instructionId} className="text-sm font-medium">
              Consigne <span className="font-normal text-muted-foreground">(facultatif)</span>
            </label>
            <Input
              id={instructionId}
              value={instruction}
              onChange={(e) => {
                setInstruction(e.target.value);
                if (fieldError?.field === "instruction") setFieldError(null);
              }}
              placeholder="Par exemple : plus court, plus direct"
              aria-invalid={instructionError ? true : undefined}
              aria-describedby={instructionError ? `${instructionId}-error` : undefined}
              disabled={streaming}
            />
            {instructionError && (
              <p id={`${instructionId}-error`} role="alert" className="text-xs text-destructive">
                {instructionError.message}
              </p>
            )}
          </div>

          {fieldError && fieldError.field !== "question" && fieldError.field !== "instruction" && (
            <p role="alert" className="text-xs text-destructive">
              {fieldError.message}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" aria-disabled={!runnable || undefined} className={DISABLED_CLASSES} onClick={run}>
              {runButtonLabel(command)}
            </Button>
            {streaming && (
              <Button type="button" size="sm" variant="outline" onClick={() => stream.stop()}>
                <Square aria-hidden data-icon="inline-start" />
                Arrêter
              </Button>
            )}
            {!hasSelection && <span className="text-xs text-muted-foreground">{NO_SELECTION_MESSAGE}.</span>}
            {hasSelection && command === "ask" && !question.trim() && <span className="text-xs text-muted-foreground">Saisissez votre question.</span>}
          </div>

          {phase === "error" && <ServiceNotice error={stream.state.error} service="ai" siteId={siteId} />}

          <div aria-live="polite" className={cn("min-w-0 space-y-3", !showProposal && "hidden")}>
            {showProposal && (
              <div className="min-w-0 space-y-3 rounded-lg border border-border bg-muted/40 p-3">
                <p className="text-xs font-medium text-muted-foreground">{streaming ? "Proposition en cours de rédaction…" : phase === "stopped" ? "Proposition interrompue" : "Proposition"}</p>
                <div className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
                  {paragraphs.length === 0 ? <p className="text-muted-foreground">En attente de la réponse…</p> : paragraphs.map((p, i) => <p key={i} className="whitespace-pre-line">{p}</p>)}
                </div>
              </div>
            )}
          </div>

          {showProposal && !streaming && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {acceptOptions(proposalCommand).map((option) => {
                  const disabled = option.how === "replace" ? changed || !hasSelection : !hasSelection;
                  return (
                    <Button
                      key={option.how}
                      type="button"
                      size="sm"
                      variant={option.how === "replace" ? "default" : "outline"}
                      aria-disabled={disabled || undefined}
                      className={DISABLED_CLASSES}
                      onClick={() => {
                        if (!disabled) accept(option.how);
                      }}
                    >
                      {option.label}
                    </Button>
                  );
                })}
                <Button type="button" size="sm" variant="ghost" onClick={close}>
                  {dismissLabel(proposalCommand)}
                </Button>
              </div>
              {changed && <p className="text-xs text-warning">{SELECTION_CHANGED_MESSAGE} : relancez la commande pour remplacer le nouveau passage.</p>}
              {!hasSelection && !changed && <p className="text-xs text-muted-foreground">{NO_SELECTION_MESSAGE}.</p>}
            </div>
          )}

          <p className="text-xs text-muted-foreground">{AI_MAY_BE_WRONG_NOTICE}</p>
        </div>
      </div>
    </section>
  );
}
