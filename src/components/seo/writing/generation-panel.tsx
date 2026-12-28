"use client";

import { AlertTriangle, RotateCcw, Sparkles, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { countWordsInHtml } from "@/lib/seo/writing/types";
import { cn } from "@/lib/utils";
import type { WritingApi } from "./api-types";
import {
  canStartGeneration,
  cleanGeneratedHtml,
  confirmView,
  costChangedGenerationQuote,
  createProgressEmitter,
  describeGenerationError,
  finishLabel,
  generateButtonLabel,
  generationCostChangedMessage,
  generationDisabledReason,
  isCostChangedError,
  progressLabel,
  watchCostChanged,
  type ConfirmView,
  type QuoteState,
} from "./generation-logic";
import { isAbortError, readableMessage } from "./service-error";
import { ServiceNotice } from "./service-notice";
import { useTextStream, type TextStreamPhase } from "./use-text-stream";

export type GenerationOutcome = "done" | "stopped" | "error";

export interface GenerationPanelProps {
  api: WritingApi;
  documentId: string;
  siteId: string;
  /** Vrai si l'éditeur contient déjà du texte : la confirmation avertit alors du remplacement. */
  hasContent: boolean;
  /** Vrai quand le brief est validé. */
  briefReady: boolean;
  /** Longueur visée par le brief (mots) : sert à signaler un article terminé nettement en dessous. */
  targetWords?: number | null;
  /** Appelé au lancement effectif, avant le premier fragment (l'éditeur se vide). */
  onStart: () => void;
  /** Texte HTML cumulé, à cadence limitée. */
  onProgress: (html: string) => void;
  /** Appelé une seule fois par exécution, avec le texte final (ou partiel) et l'issue. */
  onFinish: (html: string, outcome: GenerationOutcome) => void;
  className?: string;
}

const QUOTE_UNAVAILABLE = "le serveur n'a pas répondu";

/**
 * Bouton « Générer l'article » et suivi de la rédaction en flux.
 * Chaque lancement passe par une confirmation qui montre le devis (« au plus X $ ») calculé par le serveur avec la même
 * estimation que le contrôle du plafond ; le coût confirmé du premier appel est envoyé au lancement, et si le serveur
 * l'estime désormais plus cher (409 `cost_changed`), rien n'est lancé : la confirmation revient avec le devis à jour.
 * Un article vide ou incomplet n'est jamais annoncé comme un succès.
 */
export function GenerationPanel({ api, documentId, siteId, hasContent, briefReady, targetWords, onStart, onProgress, onFinish, className }: GenerationPanelProps) {
  const [confirming, setConfirming] = useState(false);
  const [quote, setQuote] = useState<QuoteState>({ status: "loading" });
  // Coût confirmé du premier appel (devis affiché au moment de la confirmation) ; nul sans devis (démonstration, devis indisponible).
  const confirmedRef = useRef<number | null>(null);
  const stream = useTextStream((signal) => {
    const confirmed = confirmedRef.current;
    const source = api.generateArticle(documentId, signal, confirmed === null ? undefined : { maxCostUsd: confirmed });
    return watchCostChanged(source, (error) => {
      // Rien n'a été lancé : la confirmation revient avec le devis à jour (joint à la réponse, sinon relu).
      const next = costChangedGenerationQuote(error);
      const notice = generationCostChangedMessage(next, confirmed);
      setConfirming(true);
      if (next) {
        quoteAbortRef.current?.abort();
        setQuote({ status: "ready", quote: next, notice });
      } else {
        void loadQuote(notice);
      }
    });
  });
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
  const quoteAbortRef = useRef<AbortController | null>(null);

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

  // Démontage : le devis en cours de calcul est abandonné.
  useEffect(() => () => quoteAbortRef.current?.abort(), []);

  const disabledReason = generationDisabledReason({ briefReady });
  const startable = canStartGeneration({ briefReady, running: streaming });

  /** Lit le devis par `api.quoteArticle` (aucun appel en démonstration). `notice` : message du devis rechargé après un 409. */
  async function loadQuote(notice?: string) {
    quoteAbortRef.current?.abort();
    if (api.demo) {
      setQuote({ status: "demo" });
      return;
    }
    const controller = new AbortController();
    quoteAbortRef.current = controller;
    setQuote({ status: "loading" });
    try {
      const parsed = await api.quoteArticle(documentId, controller.signal);
      if (controller.signal.aborted) return;
      setQuote(notice ? { status: "ready", quote: parsed, notice } : { status: "ready", quote: parsed });
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      const message = error instanceof Error && error.message.trim() ? readableMessage(error.message.trim(), "ai") : QUOTE_UNAVAILABLE;
      setQuote({ status: "unavailable", message });
    }
  }

  function cancel() {
    quoteAbortRef.current?.abort();
    setConfirming(false);
  }

  function launch() {
    quoteAbortRef.current?.abort();
    setConfirming(false);
    if (!canStartGeneration({ briefReady, running: runningRef.current || streaming })) return;
    confirmedRef.current = quote.status === "ready" ? quote.quote.firstAttemptMaxCostUsd : null;
    runningRef.current = true;
    emitterRef.current = createProgressEmitter((value) => callbacks.current.onProgress(value));
    callbacks.current.onStart();
    void stream.run();
  }

  function request() {
    if (!startable) return;
    setConfirming(true);
    void loadQuote();
  }

  const view = confirmView({ hasContent, quote });

  return (
    <section aria-label="Génération de l'article" className={cn("min-w-0 space-y-3 rounded-lg border border-border bg-card p-3", className)}>
      <div className="flex flex-wrap items-center gap-2">
        {!streaming && (
          <Button type="button" size="sm" variant={hasContent ? "outline" : "default"} aria-disabled={!startable || undefined} className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50" onClick={request}>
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

      {confirming && <GenerationConfirm view={view} cancelRef={cancelRef} onCancel={cancel} onConfirm={launch} />}

      <GenerationState phase={phase} html={html} error={stream.state.error} siteId={siteId} targetWords={targetWords} canRegenerate={startable} onRegenerate={request} />
    </section>
  );
}

/** Étape de confirmation : devis « au plus X $ » (ou son calcul), avertissement de remplacement, refus du plafond. */
export function GenerationConfirm({
  view,
  cancelRef,
  onCancel,
  onConfirm,
}: {
  view: ConfirmView;
  cancelRef?: Ref<HTMLButtonElement>;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div role="alertdialog" aria-labelledby="generation-confirm-title" aria-describedby="generation-confirm-text" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
      <p id="generation-confirm-title" className="text-sm font-medium">
        {view.title}
      </p>
      <div id="generation-confirm-text" className="space-y-1 text-sm text-muted-foreground">
        <p>{view.message}</p>
        <p aria-live="polite" className="tabular-nums">
          {view.costLine}
        </p>
        {view.remainingLine && <p className="tabular-nums">{view.remainingLine}</p>}
      </div>
      {view.noticeMessage && (
        <p role="alert" className="flex items-start gap-2 rounded-md border border-warning/40 bg-background/60 p-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span>{view.noticeMessage}</span>
        </p>
      )}
      {view.blockedMessage && (
        <p role="alert" className="flex items-start gap-2 rounded-md bg-destructive/10 p-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{view.blockedMessage}</span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button ref={cancelRef} type="button" size="sm" variant="outline" onClick={onCancel}>
          {view.cancelLabel}
        </Button>
        <Button type="button" size="sm" disabled={view.confirmDisabled} onClick={onConfirm}>
          {view.confirmLabel}
        </Button>
      </div>
    </div>
  );
}

/**
 * État de la rédaction : progression, fin normale, échec (aucun texte), article incomplet (limite de longueur) ou erreur.
 * Un texte sans aucun mot n'est jamais annoncé comme un succès.
 */
export function GenerationState({
  phase,
  html,
  error,
  siteId,
  targetWords,
  canRegenerate,
  onRegenerate,
}: {
  phase: TextStreamPhase;
  html: string;
  error: unknown;
  siteId: string;
  targetWords?: number | null;
  canRegenerate: boolean;
  onRegenerate: () => void;
}) {
  const incomplete = phase === "error" ? describeGenerationError(error) : null;
  // Devis dépassé au lancement : rien n'a été lancé, la confirmation (avec le devis à jour) tient lieu de message.
  const costChanged = phase === "error" && isCostChangedError(error);
  const words = countWordsInHtml(html);
  const status =
    phase === "streaming"
      ? progressLabel(html)
      : phase === "done" || phase === "stopped"
        ? finishLabel(phase, html, targetWords)
        : incomplete
          ? finishLabel("truncated", html)
          : "";
  return (
    <>
      <p role="status" aria-live="polite" className={status ? "text-xs text-muted-foreground" : "sr-only"}>
        {status}
      </p>

      {phase === "done" && words === 0 && (
        <p role="alert" className="text-sm text-destructive">
          Aucun article n&apos;a été produit : votre texte précédent est conservé.
        </p>
      )}

      {incomplete && (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 space-y-2">
            <p className="font-medium">{incomplete.title}</p>
            <p className="text-muted-foreground">{incomplete.message}</p>
            <Button type="button" size="sm" variant="outline" aria-disabled={!canRegenerate || undefined} onClick={onRegenerate}>
              <RotateCcw aria-hidden data-icon="inline-start" />
              Régénérer l&apos;article
            </Button>
          </div>
        </div>
      )}
      {phase === "error" && !incomplete && !costChanged && <ServiceNotice error={error} service="ai" siteId={siteId} />}
      {phase === "error" && !incomplete && !costChanged && words > 0 && <p className="text-xs text-muted-foreground">Le texte déjà produit est conservé dans l&apos;éditeur.</p>}
    </>
  );
}
