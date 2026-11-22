"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { MAX_HISTORY, type CopiedPassage, type ParaphrasedPassage, type RepeatedPassage } from "@/lib/seo/originality/types";
import { htmlToText } from "@/lib/seo/writing/types";
import { askBlockedReason, canAsk, classifyOriginalityError, initialFlow, maxCostFor, originalityFlowReducer, type PanelError } from "./flow";
import type { OriginalityHighlightSource } from "./highlight-logic";
import { baselineAfterLoad, effectiveStale, quoteBlockMessage } from "./logic";
import type { OriginalityApi, OriginalityHistoryItem, OriginalityOverview, OriginalityQuoteView } from "./overview";
import { QuoteCard, RunButton } from "./quote-card";
import { ReportView } from "./report-view";
import { RewriteProvider, type RewriteApi, type RewriteApplyHandler } from "./rewrite";
import { ErrorNotice } from "./stale-notice";

export interface OriginalityTabProps {
  api: OriginalityApi & Partial<RewriteApi>;
  documentId: string;
  siteId: string;
  /** HTML actuel de l'éditeur. */
  content: string;
  /** Modifications non enregistrées : l'analyse porte sur la dernière version enregistrée, elle est donc refusée. */
  dirty: boolean;
  /** Enregistrement ou génération en cours. */
  disabled: boolean;
  /** Vrai quand l'onglet est affiché : le surlignage n'apparaît que dans ce cas. */
  active: boolean;
  /** Passages à surligner dans l'éditeur (`null` : aucun). */
  onHighlightsChange: (source: OriginalityHighlightSource | null) => void;
  /** Sélectionne la plage dans l'éditeur ; faux si le texte a changé. */
  onSelectRange: (range: { start: number; end: number; expectedText: string }) => boolean;
  /** Appelé après chaque analyse réussie (l'avertissement de publication se met à jour). */
  onRunComplete?: () => void;
  /** Applique une réécriture acceptée dans l'éditeur ; faux si le texte a changé. */
  onApplyRewrite?: RewriteApplyHandler;
}

type Load = { phase: "loading" } | { phase: "ready"; overview: OriginalityOverview } | { phase: "error"; error: PanelError };

/** Onglet « Originalité » : relevé, devis avant analyse, passages et sources. Les appels réseau passent par `api`. */
export function OriginalityTab({ api, documentId, siteId, content, dirty, disabled, active, onHighlightsChange, onSelectRange, onRunComplete, onApplyRewrite }: OriginalityTabProps) {
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [flow, dispatch] = useReducer(originalityFlowReducer, initialFlow);
  // Texte brut pour lequel le relevé affiché est exact ; `null` : inconnu (donc relevé tenu pour périmé).
  const [baselineText, setBaselineText] = useState<string | null>(null);
  const [activePassage, setActivePassage] = useState<CopiedPassage | null>(null);
  const [activeParaphrase, setActiveParaphrase] = useState<ParaphrasedPassage | null>(null);
  const [withParaphrase, setWithParaphrase] = useState(false);
  const [selectNote, setSelectNote] = useState<string | null>(null);
  const [runningQuote, setRunningQuote] = useState<OriginalityQuoteView | null>(null);

  const apiRef = useRef(api);
  const contentRef = useRef(content);
  useEffect(() => {
    apiRef.current = api;
    contentRef.current = content;
  });

  const plainNow = useMemo(() => htmlToText(content), [content]);
  const plainRef = useRef(plainNow);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    plainRef.current = plainNow;
    dirtyRef.current = dirty;
  }, [plainNow, dirty]);

  const refresh = useCallback(
    () => {
      let cancelled = false;
      apiRef.current
        .getOriginality(documentId)
        .then((overview) => {
          if (cancelled) return;
          setLoad({ phase: "ready", overview });
          // Le serveur compare au texte ENREGISTRÉ : avec des modifications en attente, la référence est inconnue (relevé tenu pour périmé).
          setBaselineText(baselineAfterLoad(overview.latest, dirtyRef.current, plainRef.current));
        })
        .catch((error: unknown) => {
          if (!cancelled) setLoad({ phase: "error", error: classifyOriginalityError(error) });
        });
      return () => {
        cancelled = true;
      };
    },
    [documentId],
  );

  useEffect(() => refresh(), [refresh]);

  // Une fois les modifications enregistrées, le serveur peut dire si le relevé correspond encore au texte.
  const wasDirty = useRef(dirty);
  const latestKnown = load.phase === "ready" && load.overview.latest !== null;
  useEffect(() => {
    const was = wasDirty.current;
    wasDirty.current = dirty;
    if (was && !dirty && latestKnown && baselineText === null) return refresh();
  }, [dirty, latestKnown, baselineText, refresh]);

  // Devis : demandé à l'entrée dans l'étape « quoting » (première demande ou après un devis devenu caduc).
  useEffect(() => {
    if (flow.phase !== "quoting") return;
    let cancelled = false;
    apiRef.current
      .quoteOriginality(documentId, { withParaphrase })
      .then((quote) => {
        if (!cancelled) dispatch({ type: "quoted", quote });
      })
      .catch((error: unknown) => {
        if (!cancelled) dispatch({ type: "failed", error: classifyOriginalityError(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [flow, documentId, withParaphrase]);

  const latest = load.phase === "ready" ? load.overview.latest : null;
  const history = load.phase === "ready" ? load.overview.history : [];
  const textChanged = baselineText === null || plainNow !== baselineText;
  const stale = latest ? effectiveStale(latest, { textChanged }) : false;

  // Passages surlignés : seulement si le relevé correspond au texte affiché et que l'onglet est ouvert.
  const highlightSource = useMemo<OriginalityHighlightSource | null>(() => {
    if (!active || !latest || stale || baselineText === null) return null;
    return { passages: latest.report.passages, paraphrases: latest.report.paraphrases ?? [], expectedText: baselineText };
  }, [active, latest, stale, baselineText]);
  const highlightRef = useRef(onHighlightsChange);
  useEffect(() => {
    highlightRef.current = onHighlightsChange;
  });
  useEffect(() => {
    highlightRef.current(highlightSource);
  }, [highlightSource]);
  useEffect(() => () => highlightRef.current(null), []);

  const blocked = askBlockedReason({ disabled, dirty, empty: plainNow.length === 0 });
  const askable = canAsk(flow, { disabled, dirty }) && blocked === null;

  function ask() {
    setSelectNote(null);
    dispatch({ type: "ask" });
  }

  async function confirm() {
    if (flow.phase !== "confirm") return;
    const quote = flow.quote;
    if (quoteBlockMessage(quote)) return;
    // Le serveur analyse la dernière version enregistrée : c'est ce texte que le relevé décrira.
    const textAtStart = plainRef.current;
    setRunningQuote(quote);
    dispatch({ type: "confirm" });
    try {
      const run = await apiRef.current.runOriginality(documentId, { maxCostUsd: maxCostFor(quote), withParaphrase });
      setLoad((previous) => {
        const old = previous.phase === "ready" ? previous.overview.history : [];
        const entry: OriginalityHistoryItem = { id: run.id, createdAt: run.createdAt, score: run.report.score, level: run.report.level, stale: false };
        const next = [entry, ...old.filter((item) => item.id !== run.id).map((item) => ({ ...item, stale: true }))].slice(0, MAX_HISTORY);
        return { phase: "ready", overview: { latest: run, history: next } };
      });
      setBaselineText(textAtStart);
      setActivePassage(null);
      setActiveParaphrase(null);
      dispatch({ type: "started" });
      onRunComplete?.();
    } catch (error) {
      const info = classifyOriginalityError(error);
      if (info.kind === "conflict") dispatch({ type: "conflict", message: info.message });
      else dispatch({ type: "failed", error: info });
    }
  }

  function selectRange(start: number, end: number): boolean {
    if (baselineText === null) return false;
    const ok = onSelectRange({ start, end, expectedText: baselineText });
    setSelectNote(ok ? null : "Le texte a changé depuis l'analyse : relancez l'analyse pour retrouver ce passage.");
    return ok;
  }

  function onSelectPassage(passage: CopiedPassage) {
    setActivePassage(passage);
    setActiveParaphrase(null);
    selectRange(passage.start, passage.end);
  }

  function onSelectParaphrase(paraphrase: ParaphrasedPassage) {
    setActivePassage(null);
    setActiveParaphrase(paraphrase);
    selectRange(paraphrase.start, paraphrase.end);
  }

  function onSelectRepeat(repeat: RepeatedPassage) {
    setActivePassage(null);
    setActiveParaphrase(null);
    selectRange(repeat.start, repeat.end);
  }

  const busy = flow.phase === "quoting" || flow.phase === "running";

  return (
    <section aria-label="Originalité du texte" className="min-w-0 max-w-full space-y-4">
      <p className="text-sm text-muted-foreground">
        Cette analyse compare votre texte aux pages concurrentes de votre mot-clé et à vos autres textes. Elle repère les suites de mots reprises à
        l&apos;identique. Une simple paraphrase n&apos;est pas détectée, sauf si vous cochez « Chercher aussi les reformulations » : une IA
        repère alors aussi les passages reformulés.
      </p>

      {load.phase === "loading" && (
        <div role="status" aria-busy="true" className="space-y-2">
          <span className="sr-only">Chargement du dernier relevé…</span>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-8 w-40" />
        </div>
      )}

      {load.phase === "error" && (
        <div className="space-y-2">
          <ErrorNotice error={load.error} siteId={siteId} />
          <Button
            type="button"
            variant="outline"
            className="pointer-coarse:min-h-10"
            onClick={() => {
              setLoad({ phase: "loading" });
              refresh();
            }}
          >
            Réessayer
          </Button>
        </div>
      )}

      {load.phase === "ready" && (
        <>
          {!latest && flow.phase === "idle" && (
            <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
              Ce texte n&apos;a pas encore été analysé. Lancez l&apos;analyse pour connaître sa note d&apos;originalité.
            </p>
          )}

          {(flow.phase === "idle" || flow.phase === "error") && (
            <RunButton
              onAsk={ask}
              disabled={!askable}
              reason={blocked}
              hasReport={latest !== null}
              withParaphrase={withParaphrase}
              onWithParaphraseChange={setWithParaphrase}
            />
          )}

          {flow.phase === "error" && <ErrorNotice error={flow.error} siteId={siteId} onDismiss={() => dispatch({ type: "dismiss" })} />}

          {(flow.phase === "quoting" || flow.phase === "confirm" || flow.phase === "running") && (
            <div className="space-y-2">
              {(flow.phase === "quoting" || flow.phase === "confirm") && flow.notice && (
                <p role="status" className="text-sm text-amber-500">
                  {flow.notice}
                </p>
              )}
              <QuoteCard
                quote={flow.phase === "confirm" ? flow.quote : flow.phase === "running" ? runningQuote : null}
                loading={flow.phase === "quoting"}
                running={flow.phase === "running"}
                onConfirm={() => void confirm()}
                onCancel={() => dispatch({ type: "cancel" })}
                withParaphrase={withParaphrase}
                onWithParaphraseChange={(checked) => {
                  setWithParaphrase(checked);
                  dispatch({ type: "requote" });
                }}
              />
              {flow.phase === "running" && (
                <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
                  Analyse en cours : lecture des pages et comparaison, cela peut prendre quelques dizaines de secondes…
                </p>
              )}
            </div>
          )}

          {selectNote && (
            <p role="status" className="text-sm text-amber-500">
              {selectNote}
            </p>
          )}

          {latest && (
            <RewriteProvider
              api={api}
              siteId={siteId}
              documentId={documentId}
              run={latest}
              stale={stale}
              getLiveText={() => plainRef.current}
              requestBlockedReason={blocked}
              applyDisabled={disabled}
              onApply={onApplyRewrite ?? (() => false)}
            >
              <ReportView
                run={latest}
                siteId={siteId}
                stale={stale}
                plainText={stale ? null : baselineText}
                activePassage={stale ? null : activePassage}
                onSelectPassage={onSelectPassage}
                onSelectRepeat={onSelectRepeat}
                activeParaphrase={stale ? null : activeParaphrase}
                onSelectParaphrase={onSelectParaphrase}
                history={history}
                onRerun={ask}
                rerunDisabled={!askable || busy}
              />
            </RewriteProvider>
          )}
        </>
      )}
    </section>
  );
}
