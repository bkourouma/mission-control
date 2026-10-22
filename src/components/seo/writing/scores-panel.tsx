"use client";

import { cn } from "@/lib/utils";
import type { ContentBrief, ContentScores } from "@/lib/seo/writing/types";
import type { TextStats } from "./scores-logic";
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
