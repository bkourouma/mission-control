import { CircleCheck, ListPlus } from "lucide-react";
import Link from "next/link";
import { InfoTip } from "@/components/seo/ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { newCountText, pagesText, topIssues } from "./issues-logic";
import { SeverityBadge } from "./severity-badge";
import type { IssueRowView } from "./types";

/** Texte de l'infobulle du bouton « Créer une tâche » (fonction à venir). */
export const CREATE_TASK_TIP = "Bientôt : plan d'actions";

/**
 * Liste « Principaux problèmes » : niveau, libellé du contrôle, pages concernées (ou « Site entier »), nouveaux depuis
 * l'audit précédent (« — » sans audit précédent) et un bouton « Créer une tâche » désactivé en attendant le plan d'actions.
 * Tri : Erreurs, Avertissements, Remarques, puis plus de pages d'abord. `hrefFor` (lien) ou `onSelect` (parent client)
 * ouvre l'explication du contrôle. Utilisable côté serveur et côté client.
 */
export function TopIssues({
  issues,
  limit = 10,
  hrefFor,
  onSelect,
  title = "Principaux problèmes",
  className,
}: {
  issues: IssueRowView[];
  limit?: number;
  hrefFor?: (checkId: string) => string;
  onSelect?: (checkId: string) => void;
  title?: string;
  className?: string;
}) {
  const rows = topIssues(issues, limit);

  return (
    <section className={cn("flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4", className)} aria-label={title}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="flex items-center gap-2 rounded-lg bg-ok/10 px-3 py-4 text-sm text-ok">
          <CircleCheck className="size-4 shrink-0" aria-hidden />
          Aucun problème détecté
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {rows.map((row) => {
            const stretch = "outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring/60";
            const label = <span className="text-sm font-medium">{row.label}</span>;
            return (
              <li
                key={row.checkId}
                className={cn(
                  "relative flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:gap-3",
                  (hrefFor || onSelect) && "transition-colors hover:bg-muted/40",
                )}
              >
                <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-center sm:gap-3">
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
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:justify-end">
                  <span className="text-sm text-muted-foreground tabular-nums">{pagesText(row)}</span>
                  <span
                    className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground tabular-nums"
                    title="Problèmes apparus depuis l'audit précédent"
                  >
                    {row.newCount === null ? newCountText(row) : `${newCountText(row)} ${row.newCount > 1 ? "nouveaux" : "nouveau"}`}
                  </span>
                  <span className="relative z-10 inline-flex items-center gap-0.5">
                    <Button type="button" variant="outline" size="sm" disabled aria-disabled="true" aria-label={`Créer une tâche : ${row.label}`}>
                      <ListPlus aria-hidden /> Créer une tâche
                    </Button>
                    <InfoTip label="Créer une tâche" text={CREATE_TASK_TIP} />
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
