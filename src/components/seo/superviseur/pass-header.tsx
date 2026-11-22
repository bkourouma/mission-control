import { Loader2, Plus, RefreshCw } from "lucide-react";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PASS_TRIGGER_LABELS } from "@/lib/seo/superviseur/types";
import { ageLabel, dateTimeLabel, passErrorLines, passSummary } from "./logic";
import type { PassStatusDto } from "./types";

/**
 * En-tête de l'écran Superviseur : titre, bouton « + Ajouter un blog (mot-clé) », bouton « Tout relancer » et état du dernier passage.
 * Présentationnel : `status` null = chargement ; le sondage et l'appel de relance sont gérés par le parent.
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
    <div className="space-y-3">
      <SectionHeader
        title="Superviseur SEO"
        description="Toutes les recommandations de tous vos sites au même endroit."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={onAddBlog}>
              <Plus aria-hidden />
              + Ajouter un blog (mot-clé)
            </Button>
            <Button type="button" onClick={onRelaunch} disabled={busy} aria-busy={busy}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
              {busy ? "Passage en cours…" : "Tout relancer"}
            </Button>
          </div>
        }
      />

      {relaunchError && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {relaunchError}
        </p>
      )}

      <div className="space-y-1.5 rounded-xl border border-border bg-card p-3 text-sm">
        {status === null && !statusError ? (
          <div role="status" aria-busy="true" aria-label="Chargement de l'état du dernier passage" className="space-y-2">
            <Skeleton className="h-4 w-64 max-w-full" />
            <Skeleton className="h-4 w-48 max-w-full" />
          </div>
        ) : (
          <>
            {status?.running && (
              <p role="status" className="flex items-center gap-2 font-medium">
                <Loader2 className="size-4 shrink-0 animate-spin text-info" aria-hidden />
                <span>Passage en cours depuis {ageLabel(status.running.startedAt, now).replace(/^il y a /, "")}.</span>
              </p>
            )}
            {last ? (
              <p>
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
              <details className="rounded-md text-destructive">
                <summary className="min-h-6 cursor-pointer rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10">
                  {errors.length} {errors.length > 1 ? "erreurs" : "erreur"} du dernier passage
                </summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs break-words">
                  {errors.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
        {statusError && (
          <p role="alert" className="text-xs text-muted-foreground">
            {statusError}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          Un passage relance les audits puis rassemble les nouvelles recommandations de tous les sites. Selon votre politique d&apos;autonomie,
          certaines peuvent ensuite être approuvées et lancées automatiquement, dans la limite des plafonds affichés ci-dessus.{" "}
          {status?.hourlyEnabled === false
            ? "Le passage automatique toutes les heures est désactivé sur ce serveur : lancez-le à la main avec « Tout relancer »."
            : "Le superviseur passe aussi tout seul toutes les heures."}
        </p>
      </div>
    </div>
  );
}
