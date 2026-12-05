"use client";

import { Loader2, PenLine, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { describeServiceError } from "@/components/seo/writing/service-error";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { HANDOFF_TARGET_LABELS, type HandoffTarget } from "@/lib/seo/keywords-research/types";
import type { PaaQuestionDto } from "@/lib/seo/rank-paa-types";
import type { KeywordsApi, KeywordsScreenContext } from "./api-types";
import { ActionFeedback, type Feedback } from "./ideas-actions";
import { MAX_HANDOFF_KEYWORDS, sendHandoffs, summarizeHandoffs } from "./ideas-actions-logic";
import {
  groupByKeyword,
  groupSelectionState,
  planQuestionHandoff,
  questionCountLabel,
  questionSelectionHint,
  restrictQuestionSelection,
  seenLabel,
  selectedQuestions,
  selectedQuestionsLabel,
  toggleGroup,
  toggleQuestion,
} from "./paa-logic";

export const PAA_EMPTY_MESSAGE = "Aucune question relevée pour l’instant. Elles apparaîtront après le prochain relevé de positions.";
export const PAA_FREE_NOTE = "Gratuit, issu de vos relevés de positions";

type Load = { phase: "loading" } | { phase: "error"; message: string } | { phase: "done"; questions: PaaQuestionDto[]; truncated: boolean };

/**
 * Panneau « Questions vues dans Google » : les questions « Autres questions posées » relevées avec les positions du site,
 * groupées par mot-clé d'origine. Lecture gratuite (aucun appel DataForSEO) ; actions : suivre les positions, rédiger un contenu.
 */
export function PaaPanel({ api, context }: { api: KeywordsApi; context: KeywordsScreenContext }) {
  const hintId = useId();
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set<number>());
  const [sending, setSending] = useState<HandoffTarget | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [attempt, setAttempt] = useState(0);

  const supported = typeof api.listQuestions === "function";

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    api
      .listQuestions!()
      .then((res) => {
        if (!cancelled) setLoad({ phase: "done", questions: res.questions, truncated: res.truncated });
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoad({ phase: "error", message: describeServiceError(error, "labs").message });
      });
    return () => {
      cancelled = true;
    };
  }, [api, supported, attempt]);

  const retry = useCallback(() => {
    setLoad({ phase: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  const questions = useMemo(() => (load.phase === "done" ? load.questions : []), [load]);
  const groups = useMemo(() => groupByKeyword(questions), [questions]);
  const effective = useMemo(() => restrictQuestionSelection(selected, questions), [selected, questions]);
  const chosen = useMemo(() => selectedQuestions(questions, effective), [questions, effective]);

  if (!supported) return null;

  const count = chosen.length;
  const hint = questionSelectionHint(count);
  const busy = sending !== null;

  async function handoff(to: HandoffTarget) {
    const plan = planQuestionHandoff(to, chosen, context);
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

  return (
    <Panel title="Questions vues dans Google" description={`${PAA_FREE_NOTE}. Les questions « Autres questions posées » repérées à côté de vos mots-clés suivis.`}>
      {load.phase === "loading" && (
        <div role="status" aria-busy="true" className="space-y-2">
          <p className="text-sm text-muted-foreground">Chargement des questions…</p>
          <Skeleton className="h-24 rounded-xl" />
        </div>
      )}

      {load.phase === "error" && (
        <div className="space-y-2">
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
            Impossible de charger les questions : {load.message}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            Réessayer
          </Button>
        </div>
      )}

      {load.phase === "done" && questions.length === 0 && <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{PAA_EMPTY_MESSAGE}</p>}

      {load.phase === "done" && questions.length > 0 && (
        <div className="min-w-0 space-y-3">
          <p className="text-sm font-medium tabular-nums">
            {questionCountLabel(questions.length)}
            {load.truncated ? " (les plus récentes)" : ""}
          </p>

          <div className="min-w-0 space-y-3">
            {groups.map((group) => {
              const state = groupSelectionState(effective, group);
              return (
                <section key={group.keyword} aria-label={`Questions pour « ${group.keyword} »`} className="min-w-0 rounded-lg border border-border">
                  <div className="flex min-w-0 items-center gap-2 border-b border-border bg-muted/40 px-3 py-2">
                    <Checkbox
                      aria-label={`Sélectionner toutes les questions de « ${group.keyword} »`}
                      checked={state === "checked"}
                      indeterminate={state === "indeterminate"}
                      onCheckedChange={() => setSelected(toggleGroup(effective, group))}
                    />
                    <h3 className="min-w-0 break-words text-sm font-medium">{group.keyword}</h3>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{questionCountLabel(group.questions.length)}</span>
                  </div>
                  <ul className="divide-y divide-border/60">
                    {group.questions.map((q) => (
                      <li key={q.id} className="flex min-w-0 items-start gap-2 px-3 py-2">
                        <Checkbox className="mt-0.5" aria-label={`Sélectionner « ${q.question} »`} checked={effective.has(q.id)} onCheckedChange={() => setSelected(toggleQuestion(effective, q.id))} />
                        <span className="min-w-0 flex-1 break-words text-sm">{q.question}</span>
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{seenLabel(q.seenCount)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>

          <div className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3">
            <p role="status" aria-live="polite" className="text-sm font-medium tabular-nums">
              {selectedQuestionsLabel(count)}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={count === 0 || count > MAX_HANDOFF_KEYWORDS || busy} aria-describedby={hint ? hintId : undefined} onClick={() => void handoff("tracking")}>
                {sending === "tracking" ? <Loader2 className="animate-spin" aria-hidden /> : <TrendingUp aria-hidden />}
                {sending === "tracking" ? "Envoi en cours…" : HANDOFF_TARGET_LABELS.tracking}
              </Button>
              <Button type="button" variant="outline" disabled={count === 0 || count > MAX_HANDOFF_KEYWORDS || busy} aria-describedby={hint ? hintId : undefined} onClick={() => void handoff("writing")}>
                {sending === "writing" ? <Loader2 className="animate-spin" aria-hidden /> : <PenLine aria-hidden />}
                {sending === "writing" ? "Envoi en cours…" : HANDOFF_TARGET_LABELS.writing}
              </Button>
            </div>
            {hint && (
              <p id={hintId} className="text-xs text-muted-foreground">
                {hint}
              </p>
            )}
            <ActionFeedback feedback={feedback} />
          </div>
        </div>
      )}
    </Panel>
  );
}
