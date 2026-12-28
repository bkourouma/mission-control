import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { texteSansReglage } from "@/components/seo/superviseur/messages-lisibles";
import { SeverityBadge } from "./badges";
import { actorLabel, detailText, formatCostUsd, formatDateTime, ruleLabel, safeExternalUrl, siteLink, supervisorLink, typeLabel } from "./logic";
import type { JournalEventDto } from "./types";

const linkClass =
  "inline-flex min-h-6 items-center gap-1 rounded-sm text-info underline-offset-4 pointer-coarse:min-h-11 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

/** Une action du journal : quoi et résultat d'abord, puis quand et où, le message, la règle, le coût et les liens. Le détail reste replié. */
export function EventCard({ event }: { event: JournalEventDto }) {
  const rule = ruleLabel(event.rule);
  const pr = safeExternalUrl(event.prUrl);
  const detail = detailText(event.detail);
  const cost = formatCostUsd(event.costUsd);
  const hasCost = event.costUsd !== null && event.costUsd > 0;
  const supervisor = event.recommendationId && event.siteId ? supervisorLink(event.siteId) : null;
  return (
    <li className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-4" data-event-id={event.id}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <h4 className="type-card-title min-w-0 break-words">{typeLabel(event.type)}</h4>
        <SeverityBadge severity={event.severity} />
      </div>
      <p className="type-caption flex flex-wrap items-center gap-x-2 text-muted-foreground">
        {event.siteId ? (
          <Link href={siteLink(event.siteId)} className={linkClass}>
            {event.siteName ?? "Site"}
          </Link>
        ) : (
          <span>Tous les sites</span>
        )}
        <span aria-hidden>·</span>
        <time dateTime={event.createdAt} className="tabular-nums">
          {formatDateTime(event.createdAt)}
        </time>
        <span aria-hidden>·</span>
        <span>{actorLabel(event.actor)}</span>
      </p>
      <p className="type-body break-words whitespace-pre-line">{texteSansReglage(event.message)}</p>

      {(rule || hasCost) && (
        <dl className="type-caption flex flex-wrap gap-x-6 gap-y-1">
          {rule && (
            <div className="min-w-0">
              <dt className="inline text-muted-foreground">Règle appliquée : </dt>
              <dd className="inline break-words">{rule}</dd>
            </div>
          )}
          {hasCost && (
            <div>
              <dt className="inline text-muted-foreground">Coût : </dt>
              <dd className="inline tabular-nums">{cost}</dd>
            </div>
          )}
        </dl>
      )}

      {(pr || supervisor) && (
        <p className="type-caption flex flex-wrap gap-x-4 gap-y-1">
          {pr && (
            <a href={pr} target="_blank" rel="noopener noreferrer" className={linkClass}>
              Proposition de modification (PR)
              <ExternalLink className="size-3" aria-hidden />
              <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
            </a>
          )}
          {supervisor && (
            <Link href={supervisor} className={linkClass}>
              Voir dans le superviseur
            </Link>
          )}
        </p>
      )}

      {detail && (
        <details className="rounded-lg border border-border bg-muted/30">
          <summary className="cursor-pointer rounded-lg px-3 py-2 text-xs font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none pointer-coarse:py-3.5">Détail</summary>
          <pre className="max-h-64 overflow-auto px-3 pb-3 font-mono text-xs break-words whitespace-pre-wrap">{detail}</pre>
        </details>
      )}
    </li>
  );
}
