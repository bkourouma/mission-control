import { Loader2, RefreshCw } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PASS_TRIGGER_LABELS } from "@/lib/seo/superviseur/types";
import { ageLabel, dateTimeLabel, passErrorLines, passSummary } from "./logic";
import type { PassStatusDto } from "./types";
import { messageLisible } from "./messages-lisibles";

const RELAUNCH_HELP =
  "« Tout relancer » refait les audits puis rassemble les nouvelles recommandations de tous les sites. Selon votre politique d'autonomie, certaines peuvent ensuite être approuvées et lancées automatiquement, dans la limite de vos plafonds. Le superviseur passe aussi tout seul toutes les heures.";

/**
 * Tête de l'onglet Recommandations : état compact du dernier passage, « + Ajouter un blog (mot-clé) » et « Tout relancer ».
 * Le titre de la page (h1) est rendu par la coquille. Présentationnel : `status` null = chargement ; le sondage et l'appel de
 * relance sont gérés par le parent.
 */
export function PassHeader({
  status,
  statusError,
  relaunching,
  relaunchError,
  onRelaunch,
  onAddBlog,
  now,
}: {
  status: PassStatusDto | null;
  statusError: string | null;
  relaunching: boolean;
  relaunchError: string | null;
  onRelaunch: () => void;
  onAddBlog?: () => void;
  now?: Date;
}) {
  const running = Boolean(status?.running);
  const busy = relaunching || running;
  const last = status?.last ?? null;
  const errors = last ? passErrorLines(last.errors) : [];

  return (
    <section aria-labelledby="pass-title" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-[min(100%,20rem)] space-y-1">
          <h2 id="pass-title" className="type-section-title">
            Analyse de vos sites
          </h2>
          {status === null && !statusError ? (
            <div role="status" aria-busy="true" aria-label="Chargement de l'état du dernier passage" className="space-y-2">
              <Skeleton className="h-4 w-64 max-w-full" />
              <Skeleton className="h-4 w-48 max-w-full" />
            </div>
          ) : (
            <div className="type-body space-y-1">
              {status?.running && (
                <p role="status" className="flex items-center gap-2 font-medium">
                  <Loader2 className="size-4 shrink-0 animate-spin text-info motion-reduce:animate-none" aria-hidden />
                  <span>Passage en cours depuis {ageLabel(status.running.startedAt, now).replace(/^il y a /, "")}.</span>
                </p>
              )}
              {last ? (
                <p className="break-words">
                  <span className="font-medium">Dernier passage :</span> {ageLabel(last.finishedAt ?? last.startedAt, now)}{" "}
                  <span className="text-muted-foreground">({dateTimeLabel(last.finishedAt ?? last.startedAt)})</span>
                  {" · "}
                  {PASS_TRIGGER_LABELS[last.trigger]}
                  {" · "}
                  <span className="text-muted-foreground">{passSummary(last)}</span>
                </p>
              ) : (
                status && !running && <p className="text-muted-foreground">Aucun passage n&apos;a encore eu lieu : cliquez sur « Tout relancer ».</p>
              )}
              {errors.length > 0 && (
                <details className="text-destructive">
                  <summary className="min-h-6 cursor-pointer rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11 pointer-coarse:py-2.5">
                    {errors.length} {errors.length > 1 ? "erreurs" : "erreur"} du dernier passage
                  </summary>
                  <ul className="type-caption mt-1 list-disc space-y-0.5 pl-5 break-words">
                    {errors.map((line, i) => (
                      <li key={i}>{messageLisible(line)}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          {statusError && (
            <p role="alert" className="type-caption text-muted-foreground">
              {statusError}
            </p>
          )}
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={onAddBlog}>
            + Ajouter un blog (mot-clé)
          </Button>
          <Button type="button" onClick={onRelaunch} disabled={busy} aria-busy={busy}>
            {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <RefreshCw aria-hidden />}
            {busy ? "Passage en cours…" : "Tout relancer"}
          </Button>
        </div>
      </div>

      {relaunchError && <Alert variant="error">{relaunchError}</Alert>}

      <p className="type-caption hidden max-w-prose text-muted-foreground sm:block">{RELAUNCH_HELP}</p>
      <details className="type-caption sm:hidden">
        <summary className="min-h-11 cursor-pointer rounded-md py-3 text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          Que fait « Tout relancer » ?
        </summary>
        <p className="text-muted-foreground">{RELAUNCH_HELP}</p>
      </details>
    </section>
  );
}
