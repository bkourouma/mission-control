"use client";

import { Download, ListPlus, Loader2, PenLine, Sparkles, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { HANDOFF_TARGET_LABELS, type HandoffTarget, type KeywordIdea } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { AddToListDialog, type AddToListDone } from "./add-to-list-dialog";
import type { KeywordsApi, KeywordsScreenContext } from "./api-types";
import { ExportDialog } from "./export-dialog";
import {
  MAX_HANDOFF_KEYWORDS,
  ideasToListItems,
  planHandoff,
  selectionHint,
  selectionLabel,
  sendHandoffs,
  summarizeHandoffs,
  type HandoffSummary,
  type IdeasActionSource,
} from "./ideas-actions-logic";
import type { AddListItemInput } from "@/lib/seo/keywords-research/types";

/** Retour affiché sous la barre : bilan d'un ajout à une liste ou d'un envoi. */
export type Feedback =
  | { kind: "added"; message: string }
  | { kind: "handoff"; to: HandoffTarget; summary: HandoffSummary }
  | { kind: "refused"; message: string };

/** Zone de retour de la barre (sans état) : bilan en `role="status"`, refus et échecs en `role="alert"`. */
export function ActionFeedback({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) return null;
  if (feedback.kind === "refused") {
    return (
      <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
        {feedback.message}
      </p>
    );
  }
  if (feedback.kind === "added") {
    return (
      <p role="status" className="rounded-lg border border-ok/40 bg-ok/10 px-3 py-2 text-sm">
        <span aria-hidden>✓ </span>
        {feedback.message}
      </p>
    );
  }
  const { summary } = feedback;
  return (
    <div className="min-w-0 space-y-2">
      <div role="status" className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
        <p>{summary.text}</p>
        {summary.links.length > 0 && (
          <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
            {summary.links.map((link) => (
              <li key={link.href} className="min-w-0">
                <Link href={link.href} className="inline-flex min-h-6 items-center break-words underline underline-offset-2 hover:text-foreground pointer-coarse:min-h-10">
                  {summary.links.length > 1
                    ? `Ouvrir « ${link.keyword} »`
                    : `Ouvrir ${feedback.to === "tracking" ? "le suivi des positions" : feedback.to === "supervisor_blog" ? "le superviseur SEO" : "la rédaction"}`}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {summary.failed.length > 0 && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          <p className="font-medium">{summary.failed.length > 1 ? "Certains envois ont échoué :" : "Un envoi a échoué :"}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {summary.failed.map((failure) => (
              <li key={failure.keyword} className="break-words">
                « {failure.keyword} » : {failure.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * Barre d'actions sous le tableau des idées : ajouter à une liste, suivre les positions, rédiger un contenu, exporter.
 * Les actions qui dépendent de la sélection sont désactivées sans sélection, avec une explication écrite.
 */
export function IdeasActionBar({
  api,
  context,
  selected,
  source,
  filteredCount,
  className,
}: {
  api: KeywordsApi;
  context: KeywordsScreenContext;
  selected: KeywordIdea[];
  source: IdeasActionSource;
  filteredCount: number;
  className?: string;
}) {
  const hintId = useId();
  const [addOpen, setAddOpen] = useState(false);
  const [listItems, setListItems] = useState<AddListItemInput[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [sending, setSending] = useState<HandoffTarget | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const count = selected.length;
  const hint = selectionHint(count);
  const noSelection = count === 0;
  const tooMany = count > MAX_HANDOFF_KEYWORDS;
  const busy = sending !== null;

  function openAdd() {
    setFeedback(null);
    setListItems(ideasToListItems(selected, source, new Date().toISOString()));
    setAddOpen(true);
  }

  async function handoff(to: HandoffTarget) {
    const plan = planHandoff(to, selected, source);
    if (!plan.ok) {
      setFeedback({ kind: "refused", message: plan.message });
      return;
    }
    setFeedback(null);
    setSending(to);
    try {
      const outcomes = await sendHandoffs((request) => api.sendHandoff(request), plan.requests);
      setFeedback({ kind: "handoff", to, summary: summarizeHandoffs(to, outcomes) });
    } finally {
      setSending(null);
    }
  }

  function done(result: AddToListDone) {
    setFeedback({ kind: "added", message: `${result.message} — liste « ${result.listName} ».` });
  }

  return (
    <section aria-label="Actions sur les mots-clés" className={cn("min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4", className)}>
      <p role="status" aria-live="polite" className="text-sm font-medium tabular-nums">
        {selectionLabel(count)}
      </p>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={noSelection || busy} aria-describedby={hint ? hintId : undefined} onClick={openAdd}>
          <ListPlus aria-hidden />
          Ajouter à une liste
        </Button>
        <Button type="button" variant="outline" disabled={noSelection || tooMany || busy} aria-describedby={hint ? hintId : undefined} onClick={() => void handoff("tracking")}>
          {sending === "tracking" ? <Loader2 className="animate-spin" aria-hidden /> : <TrendingUp aria-hidden />}
          {sending === "tracking" ? "Envoi en cours…" : HANDOFF_TARGET_LABELS.tracking}
        </Button>
        <Button type="button" variant="outline" disabled={noSelection || tooMany || busy} aria-describedby={hint ? hintId : undefined} onClick={() => void handoff("writing")}>
          {sending === "writing" ? <Loader2 className="animate-spin" aria-hidden /> : <PenLine aria-hidden />}
          {sending === "writing" ? "Envoi en cours…" : HANDOFF_TARGET_LABELS.writing}
        </Button>
        <Button type="button" variant="outline" disabled={noSelection || tooMany || busy} aria-describedby={hint ? hintId : undefined} onClick={() => void handoff("supervisor_blog")}>
          {sending === "supervisor_blog" ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
          {sending === "supervisor_blog" ? "Envoi en cours…" : HANDOFF_TARGET_LABELS.supervisor_blog}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || filteredCount === 0}
          onClick={() => {
            setFeedback(null);
            setExportOpen(true);
          }}
        >
          <Download aria-hidden />
          Exporter
        </Button>
      </div>

      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {filteredCount === 0 && <p className="text-xs text-muted-foreground">Aucun résultat à exporter avec les filtres actuels.</p>}

      <ActionFeedback feedback={feedback} />

      <AddToListDialog api={api} items={listItems} open={addOpen} onClose={() => setAddOpen(false)} onDone={done} siteId={context.siteId} />
      <ExportDialog
        api={api}
        source={{ type: "ideas", mode: source.mode, seed: source.seed, locationCode: source.locationCode, languageCode: source.languageCode, limit: source.limit, filter: source.filter }}
        selectedKeywords={selected.map((idea) => idea.keyword)}
        filteredCount={filteredCount}
        open={exportOpen}
        onClose={() => setExportOpen(false)}
      />
    </section>
  );
}
