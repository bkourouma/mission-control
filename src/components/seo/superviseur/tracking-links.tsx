import { ExternalLink, GitPullRequest, MonitorPlay } from "lucide-react";
import { CI_STATE_LABELS, INTEGRATION_STATE_LABELS, PR_STATE_LABELS } from "@/lib/seo/superviseur/types";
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
export function TrackingLinks({ rec, className }: { rec: Pick<RecommendationDto, "prUrl" | "prNumber" | "prState" | "ciState" | "integrationState" | "previewUrl">; className?: string }) {
  const pr = safeHttpUrl(rec.prUrl);
  const preview = safeHttpUrl(rec.previewUrl);
  if (!pr && !preview && !rec.integrationState) return null;
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", className)}>
      {pr && (
        <li className="flex flex-wrap items-center gap-x-2">
          <a href={pr} target="_blank" rel="noopener noreferrer" className={LINK}>
            <GitPullRequest className="size-4" aria-hidden />
            {rec.prNumber ? `Pull request n° ${rec.prNumber}` : "Pull request"}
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
      {rec.integrationState && (
        <li className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Branche d&apos;intégration :</span> {INTEGRATION_STATE_LABELS[rec.integrationState]}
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
