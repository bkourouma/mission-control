import { ExternalLink, GitPullRequest, MonitorPlay } from "lucide-react";
import { CI_STATE_LABELS, INTEGRATION_STATE_LABELS, PR_STATE_LABELS } from "@/lib/seo/superviseur/types";
import { integrationBranchUrl } from "./detail-logic";
import { cn } from "@/lib/utils";
import type { RecommendationDto } from "./types";

/** Seules les adresses web sont rendues comme liens (jamais de « javascript: » ni d'autre protocole). */
export const safeHttpUrl = (url: string | null | undefined): string | null => (url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null);

const LINK =
  "inline-flex min-h-8 items-center gap-1.5 rounded-md text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10";

/**
 * Liens de suivi d'une recommandation : pull request (avec son état et celui des contrôles), état de la branche d'intégration
 * et site de prévisualisation. Ne rend rien quand il n'y a rien à montrer.
 */
export function TrackingLinks({ rec, className }: { rec: Pick<RecommendationDto, "prUrl" | "prNumber" | "prState" | "ciState" | "integrationState" | "previewUrl" | "integrationBranch">; className?: string }) {
  const pr = safeHttpUrl(rec.prUrl);
  const preview = safeHttpUrl(rec.previewUrl);
  const branch = rec.integrationBranch?.trim() || null;
  if (!pr && !preview && !rec.integrationState && !branch) return null;
  const branchUrl = pr ? integrationBranchUrl(pr, branch) : null;
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", className)}>
      {pr && (
        <li className="flex flex-wrap items-center gap-x-2">
          <a href={pr} target="_blank" rel="noopener noreferrer" className={LINK}>
            <GitPullRequest className="size-4" aria-hidden />
            {rec.prNumber ? `PR n° ${rec.prNumber}` : "Proposition de modification (PR)"}
            <ExternalLink className="size-3" aria-hidden />
            <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
          </a>
          {(rec.prState || rec.ciState) && (
            <span className="text-xs text-muted-foreground">
              {[rec.prState ? PR_STATE_LABELS[rec.prState] : null, rec.ciState ? CI_STATE_LABELS[rec.ciState] : null].filter(Boolean).join(" · ")}
            </span>
          )}
        </li>
      )}
      {(rec.integrationState || branch) && (
        <li className="min-w-0 break-words text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Branche d&apos;intégration :</span>
          {branch && (
            <>
              {" "}
              {branchUrl ? (
                <a href={branchUrl} target="_blank" rel="noopener noreferrer" className="break-all font-mono text-xs text-primary underline-offset-4 hover:underline">
                  {branch}
                  <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
                </a>
              ) : (
                <span className="break-all font-mono text-xs text-foreground">{branch}</span>
              )}
            </>
          )}
          {rec.integrationState && ` ${branch ? "· " : ""}${INTEGRATION_STATE_LABELS[rec.integrationState]}`}
        </li>
      )}
      {preview && (
        <li>
          <a href={preview} target="_blank" rel="noopener noreferrer" className={LINK}>
            <MonitorPlay className="size-4" aria-hidden />
            Prévisualisation
            <ExternalLink className="size-3" aria-hidden />
            <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
          </a>
        </li>
      )}
    </ul>
  );
}
