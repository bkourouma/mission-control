"use client";

import { AlertTriangle, CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { DemoBanner } from "@/components/seo/writing/demo-banner";
import { isAbortError } from "@/components/seo/writing/service-error";
import { ServiceNotice } from "@/components/seo/writing/service-notice";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ContentStrategyRequest, HandoffTarget } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { createKeywordsApi } from "./api-source";
import type { KeywordHandoffResult, KeywordsApi, KeywordsScreenContext, StrategyState } from "./api-types";
import { formatUsd } from "./keyword-format";
import { locationLabel, languageLabel } from "./location-options";
import { QuotePanel } from "./quote-panel";
import { SeedsForm } from "./seeds-form";
import { POLL_TIMEOUT_MESSAGE, describeStrategyStatus, isInProgress, isInternalHref, pollStrategy, resultSummary, type StrategyTone } from "./strategy-logic";
import { TopicMap } from "./topic-map";
import { useQuotedRun } from "./use-quoted-run";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const TONE_CLASSES: Record<StrategyTone, string> = {
  info: "border-border bg-muted/40",
  ok: "border-ok/40 bg-ok/10",
  error: "border-destructive/40 bg-destructive/10",
};

/** Retour d'un envoi vers la rédaction ou le suivi : message, lien vers la destination, ou erreur. */
export function HandoffResult({ message, href, error, siteId }: { message: string | null; href: string | null; error?: unknown; siteId: string }) {
  if (error) return <ServiceNotice error={error} service="ai" siteId={siteId} />;
  if (!message) return null;
  return (
    <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
      <span className="min-w-0">{message}</span>
      {isInternalHref(href) && (
        <Link href={href} className="font-medium text-info underline underline-offset-2">
          Ouvrir
        </Link>
      )}
    </p>
  );
}

type LoadState = { kind: "loading" } | { kind: "ready" } | { kind: "error"; error: unknown };

interface Watch {
  id: string;
  /** Change à chaque nouvelle surveillance, pour relancer la lecture d'une même stratégie. */
  token: number;
}

interface HandoffState {
  busy: boolean;
  result: KeywordHandoffResult | null;
  error: unknown;
}

const NO_HANDOFF: HandoffState = { busy: false, result: null, error: null };

/** Demande de lancement ou de reprise : `resumeId` désigne la stratégie à reprendre (sans repayer ce qui l'est déjà). */
interface StrategyRunParams {
  request: ContentStrategyRequest;
  resumeId: string | null;
}

/**
 * Écran Stratégie de contenu : de 1 à 5 mots-clés de départ, devis confirmé avant tout calcul payant, lecture de
 * l'avancement, puis carte des sujets (page pilier et sous-pages). Une stratégie déjà en cours est reprise sans rien relancer.
 */
export function StrategyScreen({ context, api }: { context: KeywordsScreenContext; api?: KeywordsApi }) {
  const defaultApi = useMemo(() => createKeywordsApi(context.siteId), [context.siteId]);
  const keywords = api ?? defaultApi;

  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [strategyState, setStrategyState] = useState<StrategyState | null>(null);
  const strategy = strategyState?.strategy ?? null;
  const [watch, setWatch] = useState<Watch | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [pollError, setPollError] = useState<unknown>(null);
  const [handled, setHandled] = useState<StrategyState | null>(null);
  const [handoff, setHandoff] = useState<HandoffState>(NO_HANDOFF);

  const run = useQuotedRun<StrategyRunParams, StrategyState>({
    quote: ({ request }) => keywords.quoteStrategy(request),
    run: ({ request, resumeId }) => (resumeId ? keywords.resumeStrategy(resumeId, request) : keywords.startStrategy(request)),
  });
  const { state, params, ask, confirm, cancel } = run;

  // Une stratégie lancée : on l'affiche et on suit son avancement (ajustement pendant le rendu, sans effet).
  if (state.phase === "done" && state.result !== handled) {
    setHandled(state.result);
    setStrategyState(state.result);
    setTimedOut(false);
    setPollError(null);
    setHandoff(NO_HANDOFF);
    setWatch({ id: state.result.strategy.id, token: (watch?.token ?? 0) + 1 });
  }

  // Dernière stratégie du site ; si elle est en cours, la lecture reprend sans rien relancer.
  useEffect(() => {
    let cancelled = false;
    keywords
      .latestStrategy()
      .then((latest) => {
        if (cancelled) return;
        setStrategyState((current) => current ?? latest);
        setLoad({ kind: "ready" });
        if (latest && !latest.resumable && isInProgress(latest.strategy.status)) setWatch((current) => current ?? { id: latest.strategy.id, token: 0 });
      })
      .catch((error: unknown) => {
        if (!cancelled && !isAbortError(error)) setLoad({ kind: "error", error });
      });
    return () => {
      cancelled = true;
    };
  }, [keywords, reloadKey]);

  // Lecture de l'avancement toutes les 4 s, annulée au démontage ou dès qu'une autre stratégie est suivie.
  useEffect(() => {
    if (!watch) return;
    let current = true;
    void pollStrategy(watch.id, null, {
      read: (id) => keywords.getStrategy(id),
      sleep,
      isCurrent: () => current,
      onUpdate: (next) => setStrategyState(next),
    }).then((outcome) => {
      if (!current) return;
      if (outcome.kind === "timeout") setTimedOut(true);
      else if (outcome.kind === "error" && !isAbortError(outcome.error)) setPollError(outcome.error);
    });
    return () => {
      current = false;
    };
  }, [watch, keywords]);

  function resumeWatching() {
    if (!strategy) return;
    setTimedOut(false);
    setPollError(null);
    setWatch({ id: strategy.id, token: (watch?.token ?? 0) + 1 });
  }

  // Reprise : le devis ne porte que sur ce qui reste à payer ; la stratégie existante est reprise, pas dupliquée.
  function resume() {
    if (!strategy) return;
    ask({ request: { seeds: strategy.seeds, locationCode: strategy.locationCode, languageCode: strategy.languageCode }, resumeId: strategy.id });
  }

  async function sendHandoff(to: HandoffTarget, keyword: string) {
    if (!strategy) return;
    setHandoff({ busy: true, result: null, error: null });
    try {
      const result = await keywords.sendHandoff({ to, keyword, locationCode: strategy.locationCode, languageCode: strategy.languageCode });
      setHandoff({ busy: false, result, error: null });
    } catch (error) {
      if (isAbortError(error)) setHandoff(NO_HANDOFF);
      else setHandoff({ busy: false, result: null, error });
    }
  }

  const view = strategy ? describeStrategyStatus(strategy, strategyState?.resumable ?? false) : null;
  const progress = strategyState?.progress ?? null;
  const quoting = state.phase === "quoting";
  const starting = state.phase === "running";
  const busy = quoting || starting || (view?.inProgress ?? false);

  return (
    <div className="min-w-0 space-y-4">
      <SectionHeader
        title="Stratégie de contenu"
        description="Partez de 5 mots-clés au plus : les idées hors sujet sont écartées, les autres regroupées en sujets, avec une page principale (pilier pour les grands sujets) et des sous-pages pour structurer votre contenu."
      />

      {keywords.demo && <DemoBanner what="La stratégie affichée est fictive : aucun calcul réel n’est fait et rien n’est facturé." />}

      <Panel title="Vos mots-clés de départ">
        <SeedsForm
          defaultLocationCode={context.locationCode}
          defaultLanguageCode={context.languageCode}
          busy={busy}
          onSubmit={(request) => ask({ request, resumeId: null })}
        />
      </Panel>

      <div aria-live="polite" className="min-w-0 space-y-3">
        {quoting && (
          <p role="status" className="text-sm text-muted-foreground">
            Calcul du coût de la stratégie…
          </p>
        )}
        {state.phase === "confirm" && (
          <QuotePanel
            quote={state.quote}
            notice={state.notice}
            confirmLabel={params?.resumeId ? "Reprendre la stratégie" : "Lancer la stratégie"}
            onConfirm={confirm}
            onCancel={cancel}
            siteId={context.siteId}
          />
        )}
        {starting && (
          <p role="status" aria-busy="true" className="text-sm text-muted-foreground">
            Lancement de la stratégie…
          </p>
        )}
        {state.phase === "error" && !isAbortError(state.error) && <ServiceNotice error={state.error} service="labs" siteId={context.siteId} />}
      </div>

      {load.kind === "loading" && (
        <div role="status" aria-busy="true" className="space-y-3">
          <p className="text-sm text-muted-foreground">Chargement de la dernière stratégie…</p>
          <Skeleton className="h-24 rounded-xl" />
        </div>
      )}

      {load.kind === "error" && (
        <div className="space-y-2">
          <ServiceNotice error={load.error} service="labs" siteId={context.siteId} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoad({ kind: "loading" });
              setReloadKey((k) => k + 1);
            }}
          >
            Réessayer
          </Button>
        </div>
      )}

      {load.kind === "ready" && !strategy && state.phase === "idle" && (
        <section aria-label="Aucune stratégie" className="space-y-1 rounded-xl border border-dashed border-border p-4 sm:p-6">
          <h2 className="text-base font-semibold">Aucune stratégie pour l’instant</h2>
          <p className="max-w-prose text-sm text-muted-foreground">
            Saisissez vos mots-clés de départ ci-dessus : vous verrez d’abord le coût estimé, puis vous confirmerez. Le résultat est une carte de sujets
            à traiter, chacun avec la page principale à écrire en premier.
          </p>
        </section>
      )}

      {strategy && view && (
        <section aria-label="Stratégie" className="min-w-0 space-y-4">
          <div role="status" className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-4 py-3", TONE_CLASSES[view.tone])}>
            {view.tone === "info" && <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />}
            {view.tone === "ok" && <CheckCircle2 className="size-4 shrink-0 text-ok" aria-hidden />}
            {view.tone === "error" && <AlertTriangle className="size-4 shrink-0 text-destructive" aria-hidden />}
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-medium">{view.message}</p>
              <p className="break-words text-xs text-muted-foreground">
                {strategy.seeds.join(" · ")} — {locationLabel(strategy.locationCode)}, {languageLabel(strategy.languageCode).toLowerCase()}
                {view.status === "DONE" && strategy.result ? ` — ${resultSummary(strategy.result)}` : ""}
              </p>
              {view.inProgress && progress && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  {progress.label}
                </p>
              )}
              {view.status === "DONE" && (
                <p className="text-xs text-muted-foreground tabular-nums">
                  Coût de cette stratégie : <strong className="font-medium text-foreground">{formatUsd(strategy.costUsd)}</strong>
                </p>
              )}
            </div>
            {view.canRetry && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={resume}>
                <RotateCcw aria-hidden />
                Reprendre
              </Button>
            )}
          </div>

          {view.inProgress && timedOut && (
            <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
              <span className="min-w-0">{POLL_TIMEOUT_MESSAGE}.</span>
              <Button type="button" variant="outline" size="sm" onClick={resumeWatching}>
                Reprendre le suivi
              </Button>
            </div>
          )}
          {view.inProgress && pollError !== null && (
            <div className="space-y-2">
              <ServiceNotice error={pollError} service="labs" siteId={context.siteId} />
              <Button type="button" variant="outline" size="sm" onClick={resumeWatching}>
                Réessayer la lecture
              </Button>
            </div>
          )}

          {view.showResult && strategy.result && (
            <Panel title="Carte des sujets" description="Chaque sujet regroupe des mots-clés proches : écrivez d’abord sa page principale (page pilier pour les sujets d’au moins 3 mots-clés).">
              <div className="space-y-3">
                <div aria-live="polite" className="space-y-2 empty:hidden">
                  {handoff.busy && (
                    <p role="status" className="text-sm text-muted-foreground">
                      Envoi en cours…
                    </p>
                  )}
                  <HandoffResult message={handoff.result?.message ?? null} href={handoff.result?.href ?? null} error={handoff.error} siteId={context.siteId} />
                </div>
                <TopicMap result={strategy.result} busy={handoff.busy} onHandoff={(to, keyword) => void sendHandoff(to, keyword)} />
              </div>
            </Panel>
          )}
        </section>
      )}
    </div>
  );
}
