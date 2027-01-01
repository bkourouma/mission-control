"use client";

import { cn } from "@/lib/utils";
import type { ContentBrief, ContentScores } from "@/lib/seo/writing/types";
import { gaugeLevel, clampScore, nextSteps, type TextStats } from "./scores-logic";
import {
  ContentScoreSection,
  HighlightSection,
  MissingTopicsSection,
  ReadabilitySection,
  SeoSection,
  ToneSection,
} from "./scores-sections";

export interface ScoresPanelProps {
  scores: ContentScores | null;
  /** Statistiques du texte (moteur de notes) : elles décident si la lisibilité et le ton sont mesurables. */
  stats?: TextStats | null;
  brief: ContentBrief;
  showTopics: boolean;
  onShowTopicsChange: (show: boolean) => void;
  onFocusText?: (text: string) => void;
  /** Vrai pendant le recalcul : les valeurs restent affichées. */
  pending?: boolean;
  className?: string;
}

/** Explique la note principale en français et dit par où commencer. */
function ScoreGuide({ scores, brief }: { scores: ContentScores; brief: ContentBrief }) {
  const value = clampScore(scores.content.score);
  const steps = nextSteps(scores, brief);
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
      <p>
        Votre texte obtient <strong className="tabular-nums">{value} sur 100</strong> ({gaugeLevel(value).label.toLowerCase()}) pour la couverture du
        sujet. Visez 70 ou plus.
      </p>
      {steps.length > 0 ? (
        <>
          <p className="font-medium">Par quoi commencer</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            {steps.map((step) => (
              <li key={step} className="break-words">
                {step}
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </div>
  );
}

/** Panneau des notes en direct de l'éditeur : contenu, SEO, lisibilité, ton, sujets surlignés et manquants. */
export function ScoresPanel({ scores, stats, brief, showTopics, onShowTopicsChange, onFocusText, pending, className }: ScoresPanelProps) {
  return (
    <aside aria-label="Notes en direct" className={cn("min-w-0 max-w-full space-y-2", className)}>
      <div role="status" aria-live="polite" className="min-h-4 text-xs text-muted-foreground">
        {pending ? "Mise à jour…" : null}
      </div>
      {scores === null ? (
        <>
          <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            Les notes apparaissent dès que vous écrivez
          </p>
          <HighlightSection scores={null} brief={brief} showTopics={showTopics} onShowTopicsChange={onShowTopicsChange} />
        </>
      ) : (
        <>
          <ScoreGuide scores={scores} brief={brief} />
          <ContentScoreSection scores={scores} brief={brief} />
          <SeoSection scores={scores} />
          <ReadabilitySection scores={scores} stats={stats} />
          <ToneSection scores={scores} stats={stats} onFocusText={onFocusText} />
          <HighlightSection scores={scores} brief={brief} showTopics={showTopics} onShowTopicsChange={onShowTopicsChange} />
          <MissingTopicsSection scores={scores} brief={brief} />
        </>
      )}
    </aside>
  );
}
