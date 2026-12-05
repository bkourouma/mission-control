"use client";

import { Copy, ExternalLink, Loader2, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useReducer, useRef, useState } from "react";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { PageSuggestion } from "@/lib/seo/writing/types";
import type { ComputeScores, PageOptimizationResult, WritingApi, WritingScreenContext } from "./api-types";
import { createWritingApi, defaultComputeScores } from "./api-source";
import { DemoBanner } from "./demo-banner";
import {
  buildScoreInput,
  correctionsCountLabel,
  domainWarning,
  editorHref,
  expectedDomainNote,
  groupSuggestions,
  optimizeReducer,
  suggestionCopyText,
  validateOptimizeForm,
  type OptimizeFormErrors,
} from "./optimize-logic";
import { ScoresPanel } from "./scores-panel";
import { isAbortError } from "./service-error";
import { ServiceNotice } from "./service-notice";
import { copyFeedback, copyTextToClipboard } from "./titles-logic";

/** Corrections proposées, regroupées par type avec un compteur. */
export function SuggestionsList({ suggestions, onCopy }: { suggestions: readonly PageSuggestion[]; onCopy?: (text: string) => void }) {
  const groups = groupSuggestions(suggestions);
  if (groups.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
        Aucune correction proposée : l&apos;IA n&apos;a rien trouvé à améliorer sur cette page.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.kind} aria-label={`${group.label} : ${correctionsCountLabel(group.count)}`} className="space-y-2">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {group.label}
            <span className="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">{correctionsCountLabel(group.count)}</span>
          </h3>
          <ul className="space-y-2">
            {group.items.map((item) => (
              <li key={item.id} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3 text-sm">
                {item.target.trim() && (
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Passage concerné</p>
                    <p className="break-words rounded border border-border bg-muted/40 px-2 py-1">{item.target}</p>
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">Problème</p>
                  <p className="break-words">{item.reason}</p>
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted-foreground">Proposition</p>
                  <p className="break-words font-medium">{item.proposal}</p>
                </div>
                {onCopy && (
                  <Button type="button" size="sm" variant="outline" onClick={() => onCopy(suggestionCopyText(item))}>
                    <Copy aria-hidden data-icon="inline-start" />
                    Copier
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Résultat de l'analyse : lien vers l'éditeur, notes de la page et corrections. */
export function OptimizeResult({
  result,
  context,
  computeScores,
}: {
  result: PageOptimizationResult;
  context: WritingScreenContext;
  computeScores: ComputeScores;
}) {
  const [showTopics, setShowTopics] = useState(false);
  const [feedback, setFeedback] = useState("");
  const { document, suggestions } = result;
  const scores = useMemo(() => computeScores(buildScoreInput(document, context.siteDomain)), [computeScores, document, context.siteDomain]);

  async function copy(text: string) {
    setFeedback(copyFeedback(await copyTextToClipboard(text), "Texte"));
  }

  return (
    <div className="space-y-6">
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <Link
          href={editorHref(context.siteId, document.id)}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 font-medium hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ExternalLink className="size-4" aria-hidden />
          Ouvrir le document dans l&apos;éditeur
        </Link>
        <span className="text-muted-foreground">Le texte de la page y est enregistré comme page optimisée.</span>
      </p>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <section aria-label="Corrections proposées" className="min-w-0 space-y-3">
          <h2 className="text-lg font-semibold tracking-tight">Corrections proposées ({suggestions.length})</h2>
          <p role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
            {feedback}
          </p>
          <SuggestionsList suggestions={suggestions} onCopy={(text) => void copy(text)} />
        </section>
        <div className="min-w-0 space-y-2">
          <h2 className="text-lg font-semibold tracking-tight">Notes de la page</h2>
          <ScoresPanel scores={scores} brief={document.brief} showTopics={showTopics} onShowTopicsChange={setShowTopics} />
        </div>
      </div>
    </div>
  );
}

export interface OptimizeScreenProps {
  context: WritingScreenContext;
  api?: WritingApi;
  computeScores?: ComputeScores;
  /** Valeurs initiales (lien « Optimiser cette page », déjà validées par `optimizePrefill`) : rien n'est lancé automatiquement. */
  initialUrl?: string;
  initialKeyword?: string;
}

/** Écran « Optimiser une page » : lit une page publiée du site puis propose des corrections. */
export function OptimizeScreen({ context, api: apiProp, computeScores: scoresProp, initialUrl = "", initialKeyword = "" }: OptimizeScreenProps) {
  const defaultApi = useMemo(() => createWritingApi(context.siteId), [context.siteId]);
  const api = apiProp ?? defaultApi;
  const computeScores = scoresProp ?? defaultComputeScores;

  const ids = useId();
  const [url, setUrl] = useState(initialUrl);
  const [keyword, setKeyword] = useState(initialKeyword);
  const [errors, setErrors] = useState<OptimizeFormErrors>({});
  const [state, dispatch] = useReducer(optimizeReducer, { phase: "idle" });
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const running = state.phase === "running";
  const warning = useMemo(() => domainWarning(url, context.siteDomain), [url, context.siteDomain]);

  async function analyze(event: React.FormEvent) {
    event.preventDefault();
    if (running) return;
    const checked = validateOptimizeForm({ url, keyword });
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setErrors({});
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    dispatch({ type: "start" });
    try {
      const result = await api.optimizePage(checked.request, controller.signal);
      if (controller.signal.aborted) return;
      dispatch({ type: "success", result });
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted) {
        dispatch({ type: "cancel" });
        return;
      }
      dispatch({ type: "failure", error });
    }
  }

  function cancel() {
    controllerRef.current?.abort();
    dispatch({ type: "cancel" });
  }

  return (
    <div className="min-w-0 max-w-full space-y-6">
      <SectionHeader
        title="Optimiser une page"
        description="Lecture d'une page déjà publiée de votre site, puis corrections proposées pour mieux la positionner dans Google."
      />
      {api.demo && <DemoBanner what="L'analyse ci-dessous est simulée : aucune page n'est lue et aucun coût n'est appliqué." />}

      <form onSubmit={(event) => void analyze(event)} noValidate aria-busy={running || undefined} className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-url`}>Adresse de la page</Label>
          <Input
            id={`${ids}-url`}
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder={context.siteDomain ? `https://${context.siteDomain}/ma-page` : "https://"}
            value={url}
            disabled={running}
            aria-required
            aria-invalid={errors.url ? true : undefined}
            aria-describedby={`${ids}-url-help${errors.url ? ` ${ids}-url-error` : ""}`}
            onChange={(event) => setUrl(event.target.value)}
            className="pointer-coarse:h-10"
          />
          <p id={`${ids}-url-help`} className="text-xs text-muted-foreground">
            {expectedDomainNote(context.siteDomain)}
          </p>
          {errors.url && (
            <p id={`${ids}-url-error`} role="alert" className="text-sm text-destructive">
              {errors.url}
            </p>
          )}
          {warning && (
            <p role="status" className="text-sm text-amber-500">
              <span aria-hidden>! </span>
              {warning}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-keyword`}>Mot-clé visé (facultatif)</Label>
          <Input
            id={`${ids}-keyword`}
            autoComplete="off"
            placeholder="Par exemple : audit SEO"
            value={keyword}
            disabled={running}
            aria-invalid={errors.keyword ? true : undefined}
            aria-describedby={`${ids}-keyword-help${errors.keyword ? ` ${ids}-keyword-error` : ""}`}
            onChange={(event) => setKeyword(event.target.value)}
            className="pointer-coarse:h-10"
          />
          <p id={`${ids}-keyword-help`} className="text-xs text-muted-foreground">
            Conseillé : les corrections sont plus précises quand on sait quelle recherche la page vise.
          </p>
          {errors.keyword && (
            <p id={`${ids}-keyword-error`} role="alert" className="text-sm text-destructive">
              {errors.keyword}
            </p>
          )}
        </div>

        <p className="text-sm text-muted-foreground">
          L&apos;analyse lit la page puis utilise l&apos;IA : un coût s&apos;applique et il est compté dans votre plafond mensuel.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" aria-disabled={running || undefined} className={cn("pointer-coarse:h-10 aria-disabled:cursor-not-allowed aria-disabled:opacity-50")}>
            {running ? <Loader2 aria-hidden className="animate-spin" data-icon="inline-start" /> : <Search aria-hidden data-icon="inline-start" />}
            Analyser la page
          </Button>
          {running && (
            <Button type="button" variant="outline" className="pointer-coarse:h-10" onClick={cancel}>
              Annuler
            </Button>
          )}
        </div>
      </form>

      <div role="status" aria-live="polite" className="min-h-4 text-sm text-muted-foreground">
        {running ? "Lecture de la page et analyse en cours… Cela peut prendre une minute." : null}
      </div>

      {state.phase === "error" && <ServiceNotice error={state.error} service="ai" siteId={context.siteId} />}

      {state.phase === "done" && <OptimizeResult result={state.result} context={context} computeScores={computeScores} />}
    </div>
  );
}
