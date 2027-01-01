import { ExternalLink } from "lucide-react";
import { EmptyState } from "@/components/seo/ui/empty-state";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { CORRELATION_NOTICE } from "@/lib/seo/annotations/types";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import { RELEASE_HORIZONS, type GscWindow, type ReleaseCheckupView, type ReleaseHorizon, type ReleasePoint, type ReleaseRowView } from "@/lib/seo/releases/types";
import { emptyAfterLabel, horizonStatusLabel, isPartialWindow, pointDate, positionLabel, releaseDateLabel, RELEASES_OPEN, variationLabel, windowDays } from "./logic";
import { RefreshKeywords } from "./refresh-keywords";

const NUMBER = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

function PointCell({ point }: { point: ReleasePoint }) {
  const date = pointDate(point);
  return (
    <>
      <span className="tabular-nums">{positionLabel(point)}</span>
      {point.suspect ? <span className="text-xs text-muted-foreground"> (à confirmer)</span> : null}
      <time dateTime={point.checkedAt} title={date.full} className="block text-xs whitespace-nowrap text-muted-foreground">
        relevé le {date.short}
      </time>
    </>
  );
}

function AfterCell({ release, row, days }: { release: ReleaseCheckupView; row: ReleaseRowView; days: ReleaseHorizon }) {
  const point = row.after[days];
  if (!point) return <span className="text-xs text-muted-foreground">{emptyAfterLabel(release.horizons[days].status)}</span>;
  const variation = variationLabel(row.before, point);
  return (
    <>
      <PointCell point={point} />
      {variation ? <span className="block text-xs whitespace-nowrap">{variation}</span> : null}
    </>
  );
}

function GscLine({ label, window }: { label: string; window: GscWindow }) {
  return (
    <li>
      {label} (du {releaseDateLabel(window.from)} au {releaseDateLabel(window.to)}) : {NUMBER.format(window.clicks)} clics, {NUMBER.format(window.impressions)} impressions, position
      moyenne {window.position === null ? "inconnue" : NUMBER.format(window.position)}, {window.daysWithData} jours avec données sur {windowDays(window)}
      {isPartialWindow(window) ? " (données partielles)" : ""}
    </li>
  );
}

function Release({ siteId, release, readOnly }: { siteId: string; release: ReleaseCheckupView; readOnly: boolean }) {
  return (
    <article className="min-w-0 space-y-3 rounded-lg border border-border p-3">
      <div className="min-w-0">
        <h3 className="text-sm font-medium break-words">
          {release.prUrl ? (
            <a href={release.prUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:underline focus-visible:underline">
              {release.title}
              <ExternalLink className="size-3 shrink-0" aria-hidden />
              <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
            </a>
          ) : (
            release.title
          )}
        </h3>
        <p className="mt-0.5 text-xs break-all text-muted-foreground">
          Mise en ligne le <time dateTime={release.releasedAt}>{releaseDateLabel(release.releasedAt)}</time>
          {release.pages.length > 0 ? ` · ${release.pages.length > 1 ? "Pages" : "Page"} : ${release.pages.join(", ")}` : ""}
        </p>
        <ul className="mt-1 text-xs text-muted-foreground">
          {RELEASE_HORIZONS.map((days) => (
            <li key={days}>
              J+{days} : {horizonStatusLabel(release.horizons[days])}
            </li>
          ))}
        </ul>
      </div>

      {release.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucun mot-clé suivi n&apos;est rattaché à cette mise en ligne.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <caption className="sr-only">Positions avant et après : {release.title}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">Mot-clé</th>
                <th scope="col" className="px-3 py-2 font-medium">Appareil</th>
                <th scope="col" className="px-3 py-2 font-medium">Avant</th>
                {RELEASE_HORIZONS.map((days) => (
                  <th key={days} scope="col" className="px-3 py-2 font-medium">J+{days}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border border-t border-border">
              {release.rows.map((row, index) => (
                <tr key={`${row.keywordId}:${row.device}:${index}`} className="align-top">
                  <th scope="row" className="px-3 py-2 font-normal break-words">
                    {row.query}
                    {row.removed ? <span className="block text-xs text-muted-foreground">retiré du suivi</span> : null}
                  </th>
                  <td className="px-3 py-2">{RANK_DEVICE_LABELS[row.device]}</td>
                  <td className="px-3 py-2">{row.before ? <PointCell point={row.before} /> : <span className="text-xs text-muted-foreground">pas de relevé</span>}</td>
                  {RELEASE_HORIZONS.map((days) => (
                    <td key={days} className="px-3 py-2">
                      <AfterCell release={release} row={row} days={days} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {RELEASE_HORIZONS.map((days) => {
        const gsc = release.horizons[days].gsc;
        return gsc ? (
          <div key={days} className="text-xs text-muted-foreground">
            <p className="font-medium">Search Console, pages concernées (J+{days})</p>
            {windowDays(gsc.after) < days ? (
              <p>
                Chiffres Search Console pas encore complets : {windowDays(gsc.after)} jours sur {days}, comparés à la même durée avant.
              </p>
            ) : null}
            <ul>
              <GscLine label="Avant" window={gsc.before} />
              <GscLine label="Après" window={gsc.after} />
            </ul>
          </div>
        ) : null;
      })}

      {!readOnly && release.refreshableKeywordIds.length > 0 ? <RefreshKeywords siteId={siteId} keywordIds={release.refreshableKeywordIds} title={release.title} /> : null}
    </article>
  );
}

/** Suivi des mises en ligne : positions avant, à J+7 et J+28, relues dans les relevés déjà en base. */
export function ReleasesPanel({ siteId, releases, readOnly = false }: { siteId: string; releases: ReleaseCheckupView[]; readOnly?: boolean }) {
  const sorted = [...releases].sort((a, b) => b.releasedAt.localeCompare(a.releasedAt));
  const older = sorted.slice(RELEASES_OPEN);
  const render = (release: ReleaseCheckupView) => <Release key={release.id} siteId={siteId} release={release} readOnly={readOnly} />;
  return (
    <section aria-label="Mises en ligne" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <SectionHeader as="h2" title="Mises en ligne" description="Positions relevées à la mise en ligne puis à J+7 et J+28, sans dépense. « +3 places » signifie 3 places plus haut dans Google." />
      <p className="text-xs text-muted-foreground">{CORRELATION_NOTICE}</p>
      {sorted.length === 0 ? (
        <EmptyState
          title="Aucune mise en ligne suivie pour l'instant"
          description="À la prochaine mise en ligne d'une pull request de ce site, les positions des mots-clés concernés seront figées ici, puis comparées à J+7 et J+28."
        />
      ) : (
        <>
          {sorted.slice(0, RELEASES_OPEN).map(render)}
          {older.length > 0 ? (
            <details>
              <summary className="cursor-pointer py-1 text-sm text-muted-foreground pointer-coarse:py-2.5">Mises en ligne plus anciennes ({older.length})</summary>
              <div className="mt-2 space-y-3">{older.map(render)}</div>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}
