"use client";

import { ArrowDownLeft, ArrowUpRight, Check, Copy, Link2, Loader2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { IncomingLinkSuggestion, OutgoingLinkSuggestion } from "@/lib/seo/writing/internal-links";
import { cn } from "@/lib/utils";
import type { InternalLinksResponse, WritingApi } from "./api-types";
import {
  INCOMING_NOTE,
  NO_AUDIT_MESSAGE,
  analyzeLabel,
  auditSummary,
  buildInternalLinksRequest,
  displayUrl,
  hasNoSuggestions,
  incomingAnchors,
  insertSuggestion,
  knownUrlsOf,
  knownUrlsTruncatedOf,
  scoreLabel,
  splitPassage,
  suggestionKey,
  type LinksState,
} from "./internal-links-logic";
import { isAbortError } from "./service-error";
import { copyFeedback, copyTextToClipboard } from "./titles-logic";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";
import { errorStatus } from "./service-error";

export interface InternalLinksPanelProps {
  api: WritingApi;
  documentId: string;
  siteId: string;
  /** Titre courant du document. */
  title: string;
  /** HTML courant de l'éditeur, lu au moment de l'analyse et de l'insertion. */
  getHtml: () => string;
  /** Remplace le contenu de l'éditeur par ce HTML (annulable avec « Annuler » de l'éditeur). */
  onApplyHtml: (html: string) => void;
  /** Sélectionne et fait défiler le passage dans l'éditeur. */
  onShowPassage: (passage: { blockIndex: number; text: string }) => void;
  /** Adresses connues du dernier audit, ou `undefined` tant qu'il n'y a pas de réponse « ok ». */
  onKnownUrlsChange?: (urls: readonly string[] | undefined) => void;
  /** Vrai quand la liste des adresses connues est tronquée (index borné). */
  onKnownUrlsTruncatedChange?: (truncated: boolean) => void;
  disabled?: boolean;
  /** État de départ (tests de rendu). */
  initialState?: LinksState;
  className?: string;
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim() && !/^Erreur \d{3}$/.test(error.message.trim())) return readableMessage("redaction", errorStatus(error), error.message.trim());
  return "Impossible de calculer les liens internes. Réessayez dans un instant.";
}

/** Panneau « Liens internes » : liens à ajouter dans le texte (insertion en un clic) et pages qui devraient pointer vers l'article. */
export function InternalLinksPanel({ api, documentId, siteId, title, getHtml, onApplyHtml, onShowPassage, onKnownUrlsChange, onKnownUrlsTruncatedChange, disabled, initialState, className }: InternalLinksPanelProps) {
  const [state, setState] = useState<LinksState>(initialState ?? { phase: "idle" });
  const [inserted, setInserted] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<Record<string, string>>({});
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  const onKnownRef = useRef(onKnownUrlsChange);
  useEffect(() => {
    onKnownRef.current = onKnownUrlsChange;
  });
  const onTruncRef = useRef(onKnownUrlsTruncatedChange);
  useEffect(() => {
    onTruncRef.current = onKnownUrlsTruncatedChange;
  });
  const known = knownUrlsOf(state);
  const knownTruncated = knownUrlsTruncatedOf(state);
  useEffect(() => {
    onTruncRef.current?.(knownTruncated);
  }, [knownTruncated]);
  useEffect(() => {
    onKnownRef.current?.(known);
  }, [known]);

  async function analyze() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState({ phase: "loading" });
    setInserted(new Set());
    setFailed({});
    try {
      const result = await api.getInternalLinks(documentId, buildInternalLinksRequest(getHtml(), title), controller.signal);
      if (controller.signal.aborted) return;
      setState({ phase: "done", result });
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) return;
      setState({ phase: "error", error });
    }
  }

  function insert(suggestion: OutgoingLinkSuggestion) {
    const key = suggestionKey(suggestion);
    const outcome = insertSuggestion(getHtml(), suggestion);
    if (!outcome.ok) {
      setFailed((previous) => ({ ...previous, [key]: outcome.message }));
      return;
    }
    onApplyHtml(outcome.html);
    setFailed((previous) => Object.fromEntries(Object.entries(previous).filter(([k]) => k !== key)));
    setInserted((previous) => new Set(previous).add(key));
  }

  const loading = state.phase === "loading";
  return (
    <section aria-label="Liens internes" className={cn("min-w-0 space-y-4 rounded-xl border border-border bg-card p-3", className)}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold">
          <Link2 className="size-4 text-muted-foreground" aria-hidden />
          Liens internes
        </h2>
        <Button type="button" size="sm" variant={state.phase === "done" ? "outline" : "default"} onClick={() => void analyze()} disabled={loading || disabled}>
          {loading ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
          {analyzeLabel(state)}
        </Button>
      </div>

      {state.phase === "idle" && (
        <p className="text-sm text-muted-foreground">
          Repérez les pages de votre site à citer dans ce texte, et celles qui devraient pointer vers cet article. Le calcul se fait sur le texte actuellement affiché, sans IA et sans rien modifier.
        </p>
      )}

      {loading && (
        <div role="status" aria-busy="true" className="space-y-2">
          <span className="sr-only">Analyse des liens internes en cours…</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      )}

      {state.phase === "error" && (
        <div role="alert" className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-sm">
          <p>{errorText(state.error)}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void analyze()} disabled={disabled}>
            <RefreshCw aria-hidden />
            Réessayer
          </Button>
        </div>
      )}

      {state.phase === "done" && state.result.status === "no_audit" && (
        <div role="status" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm">
          <p>{NO_AUDIT_MESSAGE}</p>
          <p>
            <Link href={`/seo/${encodeURIComponent(siteId)}/audit`} className="underline underline-offset-2 hover:text-foreground">
              Ouvrir l&apos;audit du site
            </Link>
          </p>
        </div>
      )}

      {state.phase === "done" && state.result.status === "ok" && (
        <Results result={state.result} inserted={inserted} failed={failed} onInsert={insert} onShowPassage={onShowPassage} busy={disabled === true} />
      )}
    </section>
  );
}

function Results({
  result,
  inserted,
  failed,
  onInsert,
  onShowPassage,
  busy,
}: {
  result: InternalLinksResponse;
  inserted: ReadonlySet<string>;
  failed: Record<string, string>;
  onInsert: (suggestion: OutgoingLinkSuggestion) => void;
  onShowPassage: (passage: { blockIndex: number; text: string }) => void;
  busy: boolean;
}) {
  return (
    <div className="min-w-0 space-y-5">
      <p className="text-xs text-muted-foreground">{auditSummary(result)}</p>

      {hasNoSuggestions(result) && (
        <p className="text-sm text-muted-foreground">Aucune proposition pour le moment : le texte ne recoupe pas encore assez les pages du site. Étoffez-le puis actualisez.</p>
      )}

      <div className="space-y-2">
        <h3 className="flex items-center gap-1.5 text-sm font-medium">
          <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden />
          Liens à ajouter dans ce texte
        </h3>
        {result.outgoing.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun lien à ajouter pour le moment.</p>
        ) : (
          <ul className="space-y-2">
            {result.outgoing.map((suggestion) => {
              const key = suggestionKey(suggestion);
              return (
                <OutgoingItem key={key} suggestion={suggestion} done={inserted.has(key)} message={failed[key]} onInsert={onInsert} onShowPassage={onShowPassage} busy={busy} />
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="flex items-center gap-1.5 text-sm font-medium">
          <ArrowDownLeft className="size-4 text-muted-foreground" aria-hidden />
          Pages qui devraient pointer vers cet article
        </h3>
        <p className="text-xs text-muted-foreground">{INCOMING_NOTE}</p>
        {result.incoming.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune page à signaler pour le moment.</p>
        ) : (
          <ul className="space-y-2">
            {result.incoming.map((suggestion) => (
              <IncomingItem key={suggestion.url} suggestion={suggestion} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function PageHeading({ title, url, score }: { title: string; url: string; score: number }) {
  return (
    <div className="min-w-0">
      <p className="text-sm font-medium break-words">{title}</p>
      <p className="text-xs break-all text-muted-foreground">{displayUrl(url)}</p>
      <p className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">{scoreLabel(score)}</p>
    </div>
  );
}

function OutgoingItem({
  suggestion,
  done,
  message,
  onInsert,
  onShowPassage,
  busy,
}: {
  suggestion: OutgoingLinkSuggestion;
  done: boolean;
  message: string | undefined;
  onInsert: (suggestion: OutgoingLinkSuggestion) => void;
  onShowPassage: (passage: { blockIndex: number; text: string }) => void;
  busy: boolean;
}) {
  const parts = splitPassage(suggestion);
  return (
    <li className="min-w-0 space-y-2 rounded-lg border border-border bg-background/40 p-2.5">
      <PageHeading title={suggestion.title} url={suggestion.url} score={suggestion.score} />
      <p className="text-sm leading-6 break-words text-muted-foreground">
        <span className="sr-only">Passage : </span>
        {parts.before}
        {parts.anchor && <mark className="rounded-sm bg-primary/20 px-0.5 font-medium text-foreground">{parts.anchor}</mark>}
        {parts.after}
      </p>
      <p className="text-xs text-muted-foreground">
        Ancre proposée : <span className="font-medium text-foreground">{suggestion.anchor}</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {done ? (
          <p role="status" className="inline-flex items-center gap-1.5 text-sm font-medium text-ok">
            <Check className="size-4" aria-hidden />
            Lien inséré
          </p>
        ) : (
          <Button type="button" size="sm" onClick={() => onInsert(suggestion)} disabled={busy}>
            <Link2 aria-hidden />
            Insérer le lien
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={() => onShowPassage({ blockIndex: suggestion.blockIndex, text: suggestion.passage })}>
          Voir le passage
        </Button>
      </div>
      {message && (
        <p role="alert" className="text-xs text-destructive">
          {message}
        </p>
      )}
    </li>
  );
}

function IncomingItem({ suggestion }: { suggestion: IncomingLinkSuggestion }) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const anchors = incomingAnchors(suggestion);

  async function copy(anchor: string) {
    const ok = await copyTextToClipboard(anchor);
    setFeedback(copyFeedback(ok, "Ancre"));
  }

  return (
    <li className="min-w-0 space-y-2 rounded-lg border border-border bg-background/40 p-2.5">
      <PageHeading title={suggestion.title} url={suggestion.url} score={suggestion.score} />
      <p className="text-sm text-muted-foreground">{suggestion.reason}</p>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">
          Ancre proposée : <span className="font-medium text-foreground">{suggestion.anchor}</span>
        </p>
        <Button type="button" size="xs" variant="outline" onClick={() => void copy(suggestion.anchor)} aria-label={`Copier l'ancre « ${suggestion.anchor} »`}>
          <Copy aria-hidden />
          Copier
        </Button>
      </div>
      {anchors.length > 1 && <p className="text-xs break-words text-muted-foreground">Autres ancres possibles : {anchors.slice(1).join(" ; ")}</p>}
      {feedback && (
        <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
          {feedback}
        </p>
      )}
    </li>
  );
}
