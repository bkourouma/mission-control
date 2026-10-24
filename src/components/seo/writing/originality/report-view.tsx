import type { CopiedPassage, OriginalityRun, RepeatedPassage } from "@/lib/seo/originality/types";
import { FailuresList, PassagesList, RepeatsList } from "./passages-list";
import { HistoryList } from "./history-list";
import type { OriginalityHistoryItem } from "./overview";
import { formatCostUsd, formatRunDate, scoreHeadline, sortPassages } from "./logic";
import { ScoreGauge } from "./score-gauge";
import { SourcesList } from "./sources-list";
import { StaleNotice } from "./stale-notice";

/** Relevé complet : note, passages, répétitions, sources, pages non lues et historique. Sans état ni accès réseau. */
export function ReportView({
  run,
  siteId,
  stale,
  plainText,
  activePassage,
  onSelectPassage,
  onSelectRepeat,
  history,
  onRerun,
  rerunDisabled,
}: {
  run: OriginalityRun;
  siteId: string;
  stale: boolean;
  plainText: string | null;
  activePassage: CopiedPassage | null;
  onSelectPassage: (passage: CopiedPassage) => void;
  onSelectRepeat: (repeat: RepeatedPassage) => void;
  history: OriginalityHistoryItem[];
  onRerun: () => void;
  rerunDisabled?: boolean;
}) {
  const { report } = run;
  const sorted = sortPassages(report.passages);
  const found = activePassage
    ? sorted.findIndex((p) => p === activePassage || (p.start === activePassage.start && p.end === activePassage.end && p.sourceId === activePassage.sourceId))
    : -1;
  const activeIndex = found >= 0 ? found : null;
  return (
    <div className="min-w-0 space-y-5">
      <ScoreGauge score={report.score} level={report.level} headline={scoreHeadline(report)} stale={stale} />
      {stale && <StaleNotice onRerun={onRerun} disabled={rerunDisabled} />}
      <PassagesList report={report} plainText={plainText} onSelect={onSelectPassage} activeIndex={activeIndex} />
      <RepeatsList repeats={report.repeats} plainText={plainText} onSelect={onSelectRepeat} />
      <SourcesList report={report} siteId={siteId} />
      <FailuresList failures={report.failures} />
      {history.length > 0 && (
        <details className="min-w-0 rounded-lg border border-border bg-card">
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-10">
            Historique des relevés
          </summary>
          <div className="px-3 pb-3">
            <HistoryList history={history} currentId={run.id} />
          </div>
        </details>
      )}
      <p className="break-words text-xs text-muted-foreground">
        Analysé le {formatRunDate(run.createdAt)} · {run.fromCache ? "depuis le cache" : `coût ${formatCostUsd(run.costUsd)}`}
      </p>
    </div>
  );
}
