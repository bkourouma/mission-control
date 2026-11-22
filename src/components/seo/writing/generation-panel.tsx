"use client";

import { Sparkles, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { WritingApi } from "./api-types";
import {
  canStartGeneration,
  cleanGeneratedHtml,
  createProgressEmitter,
  finishLabel,
  generateButtonLabel,
  generationDisabledReason,
  progressLabel,
  replaceWarning,
} from "./generation-logic";
import { ServiceNotice } from "./service-notice";
import { useTextStream } from "./use-text-stream";

export type GenerationOutcome = "done" | "stopped" | "error";

export interface GenerationPanelProps {
  api: WritingApi;
  documentId: string;
  siteId: string;
  /** Vrai si l'éditeur contient déjà du texte : une confirmation précède alors le remplacement. */
  hasContent: boolean;
  /** Vrai quand le brief est validé. */
  briefReady: boolean;
  /** Appelé après confirmation, avant tout lancement : enregistre le texte actuel. Faux = la génération ne part pas. */
  prepare?: () => Promise<boolean>;
  /** Appelé au lancement effectif, avant le premier fragment (l'éditeur se vide). */
  onStart: () => void;
  /** Texte HTML cumulé, à cadence limitée. */
  onProgress: (html: string) => void;
  /** Appelé une seule fois par exécution, avec le texte final (ou partiel) et l'issue. */
  onFinish: (html: string, outcome: GenerationOutcome) => void;
  className?: string;
}

/** Bouton « Générer l'article » et suivi de la rédaction en flux. */
export function GenerationPanel({ api, documentId, siteId, hasContent, briefReady, prepare, onStart, onProgress, onFinish, className }: GenerationPanelProps) {
  const [confirming, setConfirming] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [prepareFailed, setPrepareFailed] = useState(false);
  const preparingRef = useRef(false);
  const stream = useTextStream((signal) => api.generateArticle(documentId, signal));
  const { phase, text } = stream.state;
  const streaming = phase === "streaming";
  const html = useMemo(() => cleanGeneratedHtml(text), [text]);

  // Les rappels du parent peuvent changer à chaque rendu : on garde toujours les derniers.
  const callbacks = useRef({ onStart, onProgress, onFinish });
  useEffect(() => {
    callbacks.current = { onStart, onProgress, onFinish };
  });
  const runningRef = useRef(false);
  const emitterRef = useRef<ReturnType<typeof createProgressEmitter> | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  // Texte cumulé transmis à l'éditeur pendant la rédaction.
  useEffect(() => {
    if (phase === "streaming" && runningRef.current) emitterRef.current?.push(html);
  }, [html, phase]);

  // Une seule fin par exécution, même en cas d'erreur.
  useEffect(() => {
    if (!runningRef.current) return;
    if (phase !== "done" && phase !== "stopped" && phase !== "error") return;
    runningRef.current = false;
    emitterRef.current?.flush();
    emitterRef.current = null;
    callbacks.current.onFinish(html, phase);
  }, [phase, html]);

  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);

  const disabledReason = generationDisabledReason({ briefReady });
  const startable = canStartGeneration({ briefReady, running: streaming });

  async function launch() {
    setConfirming(false);
    if (preparingRef.current || !canStartGeneration({ briefReady, running: runningRef.current || streaming })) return;
    setPrepareFailed(false);
    if (prepare) {
      preparingRef.current = true;
      setPreparing(true);
      let saved = false;
      try {
        saved = await prepare();
      } finally {
        preparingRef.current = false;
        setPreparing(false);
      }
      if (!saved) {
        setPrepareFailed(true);
        return;
      }
    }
    runningRef.current = true;
    emitterRef.current = createProgressEmitter((value) => callbacks.current.onProgress(value));
    callbacks.current.onStart();
    void stream.run();
  }

  function request() {
    if (!startable || preparing) return;
    if (hasContent) setConfirming(true);
    else void launch();
  }

  const warning = replaceWarning();
  const status =
    phase === "streaming" ? progressLabel(html) : phase === "done" || phase === "stopped" ? finishLabel(phase, html) : "";

  return (
    <section aria-label="Génération de l'article" className={cn("min-w-0 space-y-3 rounded-lg border border-border bg-card p-3", className)}>
      <div className="flex flex-wrap items-center gap-2">
        {!streaming && (
          <Button type="button" size="sm" aria-disabled={!startable || preparing || undefined} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50" onClick={request}>
            <Sparkles aria-hidden data-icon="inline-start" />
            {generateButtonLabel(hasContent)}
          </Button>
        )}
        {streaming && (
          <Button type="button" size="sm" variant="outline" onClick={() => stream.stop()}>
            <Square aria-hidden data-icon="inline-start" />
            Arrêter
          </Button>
        )}
        {disabledReason && <span className="text-xs text-muted-foreground">{disabledReason}</span>}
      </div>

      {confirming && (
        <div role="alertdialog" aria-labelledby="generation-confirm-title" aria-describedby="generation-confirm-text" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
          <p id="generation-confirm-title" className="text-sm font-medium">
            {warning.title}
          </p>
          <p id="generation-confirm-text" className="text-sm text-muted-foreground">
            {warning.message}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button ref={cancelRef} type="button" size="sm" variant="outline" onClick={() => setConfirming(false)}>
              {warning.cancelLabel}
            </Button>
            <Button type="button" size="sm" onClick={() => void launch()}>
              {warning.confirmLabel}
            </Button>
          </div>
        </div>
      )}

      <p role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
        {status}
      </p>

      {prepareFailed && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          La génération n&apos;a pas démarré : votre texte n&apos;a pas pu être enregistré. Vérifiez votre connexion, puis réessayez.
        </p>
      )}

      {phase === "error" && <ServiceNotice error={stream.state.error} service="ai" siteId={siteId} />}
      {phase === "error" && html && <p className="text-xs text-muted-foreground">Le texte déjà produit est conservé dans l&apos;éditeur.</p>}
    </section>
  );
}
