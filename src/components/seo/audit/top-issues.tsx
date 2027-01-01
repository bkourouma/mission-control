import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { CreateTaskButton } from "./create-task-button";
import { newCountText, pagesText, resolveExplainer, topIssues } from "./issues-logic";
import { SeverityBadge } from "./severity-badge";
import type { IssueRowView } from "./types";

/**
 * Liste « Principaux problèmes » : niveau, libellé du contrôle, pages concernées (ou « Site entier »), nouveaux depuis
 * l'audit précédent (« — » sans audit précédent) et un bouton « Créer une tâche » (plan d'actions) : il demande `siteId` ;
 * sans lui, ou sans occurrence représentative, il reste désactivé avec son explication.
 * Tri : Erreurs, Avertissements, Remarques, puis plus de pages d'abord. `hrefFor` (lien) ou `onSelect` (parent client)
 * ouvre l'explication du contrôle. Utilisable côté serveur et côté client.
 */
export function TopIssues({
  issues,
  limit = 10,
  hrefFor,
  onSelect,
  siteId,
  title = "Principaux problèmes",
  className,
}: {
  issues: IssueRowView[];
  limit?: number;
  hrefFor?: (checkId: string) => string;
  onSelect?: (checkId: string) => void;
  /** Site des tâches à créer (facultatif : sans lui, « Créer une tâche » reste désactivé). */
  siteId?: string;
  title?: string;
  className?: string;
}) {
  const rows = topIssues(issues, limit);

  return (
    <section className={cn("@container flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4", className)} aria-label={title}>
      <div>
        <h3 className="type-card-title">{title}</h3>
        {rows.length > 0 && <p className="type-caption text-muted-foreground">Les plus graves d&apos;abord : commencez par le haut de la liste.</p>}
      </div>
      {rows.length === 0 ? (
        <p className="flex items-center gap-2 rounded-lg bg-ok/10 px-3 py-4 text-sm text-ok">
          <CircleCheck className="size-4 shrink-0" aria-hidden />
          Aucun problème détecté
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {rows.map((row) => {
            const stretch = "outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring/60";
            const label = <span className="text-sm font-semibold">{row.label}</span>;
            const help = resolveExplainer(row.checkId);
            return (
              <li
                key={row.checkId}
                className={cn(
                  "relative flex flex-col gap-2 py-3 first:pt-0 last:pb-0 @3xl:flex-row @3xl:items-start @3xl:gap-4",
                  (hrefFor || onSelect) && "transition-colors hover:bg-muted/40",
                )}
              >
                <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:gap-3">
                  <SeverityBadge severity={row.severity} />
                  <div className="min-w-0 text-left">
                    {hrefFor ? (
                      <Link href={hrefFor(row.checkId)} className={stretch}>
                        {label}
                      </Link>
                    ) : onSelect ? (
                      <button type="button" onClick={() => onSelect(row.checkId)} className={cn("text-left", stretch)}>
                        {label}
                      </button>
                    ) : (
                      label
                    )}
                    {row.isCustom && <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">Personnalisé</span>}
                    {help.kind === "catalog" && (
                      <>
                        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{help.explanation}</p>
                        <details className="group relative z-10 mt-1 max-w-prose text-sm">
                          <summary className="inline-flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-md font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
                            <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
                            Comment corriger
                          </summary>
                          <p className="mt-1">{help.howToFix}</p>
                        </details>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 @3xl:shrink-0 @3xl:justify-end">
                  <span className="text-sm text-muted-foreground tabular-nums">{pagesText(row)}</span>
                  <span
                    className="text-xs text-muted-foreground tabular-nums"
                    title="Problèmes apparus depuis l'audit précédent"
                  >
                    {row.newCount === null ? newCountText(row) : `${newCountText(row)} ${row.newCount > 1 ? "nouveaux" : "nouveau"}`}
                  </span>
                  <CreateTaskButton label={row.label} siteId={siteId} issueId={row.sampleIssueId} variant="ghost" />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
