import { AlertTriangle, Clock, TriangleAlert } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { AttenteDto } from "@/lib/seo/superviseur/attente";
import { authLine, oldestLine, plainMessage, queueLine } from "./attente-logic";

const n = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

const BOX = "min-w-0 space-y-2 rounded-xl border border-border bg-card p-4 type-body";

/** Phrase principale : « 38 recommandations approuvées attendent, la plus ancienne depuis 3 jours. » */
export function waitingSentence(attente: AttenteDto, now?: Date): string {
  const count = attente.approvedWaiting;
  const head = `${count} ${count > 1 ? "recommandations approuvées attendent" : "recommandation approuvée attend"}`;
  const oldest = oldestLine(attente.oldestApprovedAt, now);
  return oldest ? `${head}, ${oldest}.` : `${head}.`;
}

/**
 * Panneau « Pourquoi ça n'avance pas ? » en tête de l'écran Superviseur. Présentationnel et sans état :
 * `attente` null sans erreur = chargement ; une erreur est signalée sans masquer la dernière valeur connue.
 */
export function AttentePanel({ attente, error, now }: { attente: AttenteDto | null; error: string | null; now?: Date }) {
  if (!attente && !error) {
    return (
      <section aria-label="Attente des recommandations approuvées" className={BOX}>
        <div role="status" aria-busy="true" aria-label="Chargement de l'état de l'attente" className="space-y-2">
          <Skeleton className="h-4 w-56 max-w-full" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
      </section>
    );
  }

  const errorLine = error ? (
    <p role="alert" className="type-caption flex items-start gap-2 break-words text-muted-foreground">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>L&apos;état de l&apos;attente n&apos;a pas pu être lu ({error}) : les chiffres ci-dessous peuvent être incomplets.</span>
    </p>
  ) : null;

  if (!attente) {
    return (
      <section aria-label="Attente des recommandations approuvées" className={BOX}>
        {errorLine}
      </section>
    );
  }

  const waiting = attente.approvedWaiting > 0;
  const main = attente.main;
  const unknown = main?.reason.code === "UNKNOWN";
  const otherReasons = attente.reasons.length > 1 ? attente.reasons : [];
  const sites = attente.sites.filter((s) => s.approved > 0);

  return (
    <section aria-label="Attente des recommandations approuvées" className={BOX}>
      {errorLine}

      {attente.auth?.blocked && (
        <p role="alert" className="flex items-start gap-2 break-words font-medium">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-urgent" aria-hidden />
          <span className="min-w-0">{plainMessage(attente.auth.message ?? authLine(attente.auth))}</span>
        </p>
      )}

      {waiting ? (
        <>
          <h2 className="type-card-title flex items-center gap-2">
            <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            Pourquoi ça n&apos;avance pas ?
          </h2>
          <p className="break-words font-medium">{waitingSentence(attente, now)}</p>
          {main &&
            (unknown ? (
              <p className="break-words">La raison n&apos;a pas pu être déterminée.</p>
            ) : (
              <p className="break-words">
                Raison principale : {plainMessage(main.reason.detail)} (concerne {main.count} sur {attente.approvedWaiting})
              </p>
            ))}
        </>
      ) : (
        <p className="text-muted-foreground">Aucune recommandation approuvée n&apos;attend.</p>
      )}

      <details>
        <summary className="type-caption min-h-6 cursor-pointer rounded-md text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11 pointer-coarse:py-3">
          Voir le détail de l&apos;attente
        </summary>
        <div className="type-caption mt-1 space-y-2 break-words">
          {waiting && otherReasons.length > 0 && (
            <div>
              <p className="font-medium text-muted-foreground">Autres raisons</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {otherReasons.map((r) => (
                  <li key={`${r.reason.code}|${r.reason.label}`}>
                    {r.reason.label} : {n(r.count, "recommandation", "recommandations")}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {waiting && sites.length > 0 && (
            <div>
              <p className="font-medium text-muted-foreground">Détail par site ({sites.length})</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {sites.map((s) => (
                  <li key={s.siteId}>
                    {s.siteName} : {n(s.approved, "approuvée", "approuvées")}, {s.reason.label}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <ul className="space-y-0.5 text-muted-foreground">
            <li>{authLine(attente.auth)}</li>
            <li>{queueLine(attente.queue, now)}</li>
            {attente.skippedLast24h > 0 && (
              <li>{n(attente.skippedLast24h, "approbation différée signalée", "approbations différées signalées")} en 24 h</li>
            )}
            {attente.mergeBlockedLast24h > 0 && <li>{n(attente.mergeBlockedLast24h, "fusion bloquée", "fusions bloquées")} en 24 h</li>}
            <li>
              {n(attente.prOpen, "PR ouverte", "PR ouvertes")}, {attente.readyToMerge} {attente.readyToMerge > 1 ? "prêtes" : "prête"} à fusionner
            </li>
          </ul>
        </div>
      </details>
    </section>
  );
}
