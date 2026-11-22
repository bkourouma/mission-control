import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { SeverityBadge } from "./badges";
import { actorLabel, detailText, formatCostUsd, formatDateTime, ruleLabel, safeExternalUrl, siteLink, supervisorLink, typeLabel } from "./logic";
import type { JournalEventDto } from "./types";

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-sm">{children}</dd>
    </div>
  );
}

const linkClass = "inline-flex min-h-6 items-center pointer-coarse:min-h-10 text-info underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

/** Une action du journal : date, type, acteur, gravité, message, puis site, règle, coût et liens. Le détail reste replié, en texte simple. */
export function EventCard({ event }: { event: JournalEventDto }) {
  const rule = ruleLabel(event.rule);
  const pr = safeExternalUrl(event.prUrl);
  const detail = detailText(event.detail);
  return (
    <li className="min-w-0 rounded-xl border border-border bg-card p-4" data-event-id={event.id}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <time dateTime={event.createdAt} className="text-xs text-muted-foreground tabular-nums">
          {formatDateTime(event.createdAt)}
        </time>
        <SeverityBadge severity={event.severity} />
        <span className="text-xs text-muted-foreground">{actorLabel(event.actor)}</span>
      </div>
      <h3 className="mt-2 text-sm font-semibold break-words">{typeLabel(event.type)}</h3>
      <p className="mt-1 text-sm break-words whitespace-pre-line">{event.message}</p>

      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
        <Meta label="Site">
          {event.siteId ? (
            <Link href={siteLink(event.siteId)} className={linkClass}>
              {event.siteName ?? "Site"}
            </Link>
          ) : (
            "Tous les sites"
          )}
        </Meta>
        <Meta label="Règle appliquée">{rule ?? "—"}</Meta>
        <Meta label="Coût">
          <span className="tabular-nums">{formatCostUsd(event.costUsd)}</span>
        </Meta>
        <Meta label="Liens">
          {pr || (event.recommendationId && event.siteId) ? (
            <span className="flex flex-col gap-1">
              {pr && (
                <a href={pr} target="_blank" rel="noopener noreferrer" className={`${linkClass} inline-flex items-center gap-1`}>
                  Proposition de modification (PR)
                  <ExternalLink className="size-3" aria-hidden />
                  <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
                </a>
              )}
              {event.recommendationId && event.siteId && (
                <Link href={supervisorLink(event.siteId)} className={linkClass}>
                  Voir dans le superviseur
                </Link>
              )}
            </span>
          ) : (
            "—"
          )}
        </Meta>
      </dl>

      {detail && (
        <details className="mt-3 rounded-lg border border-border bg-muted/30">
          <summary className="cursor-pointer px-3 py-2 pointer-coarse:py-3 text-xs font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">Détail</summary>
          <pre className="max-h-64 overflow-auto px-3 pb-3 font-mono text-xs break-words whitespace-pre-wrap">{detail}</pre>
        </details>
      )}
    </li>
  );
}
