import { CircleAlert, ExternalLink, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { texteSansReglage } from "@/components/seo/superviseur/messages-lisibles";
import { DeltaBadge, KpiCard } from "@/components/seo/ui";
import { DASH, formatCount, formatDecimal, formatDelta, formatPosition, pointsUnit } from "@/components/seo/ui/format";
import { evolution, formatUsd, NOT_AVAILABLE, trafficSectionNote } from "./logic";
import type { KeywordMoveView, ReportView } from "./types";

/** Grille qui s'adapte à la largeur disponible : jamais de cellule plus étroite que 11 rem, quel que soit le conteneur. */
const AUTO_GRID = "grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3";
/** Valeur textuelle (« Non disponible ») : plus petite que les chiffres et qui peut passer à la ligne. */
const TEXT_VALUE = "[&>p:first-of-type]:text-base [&>p:first-of-type]:break-words";
const textValue = (missing: boolean) => (missing ? TEXT_VALUE : undefined);

const linkClass = "inline-flex min-h-6 items-center gap-1 text-info pointer-coarse:min-h-11 underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

function Section({ id, title, children, note }: { id: string; title: string; children: ReactNode; note?: string }) {
  return (
    <section aria-labelledby={id} className="min-w-0 scroll-mt-4 space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 id={id} className="type-section-title">
        {title}
      </h2>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

function PrLink({ url }: { url: string | null }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
      Voir la proposition de modification (PR)
      <ExternalLink className="size-3" aria-hidden />
      <span className="sr-only">(nouvel onglet)</span>
    </a>
  );
}

function Moves({ title, items }: { title: string; items: KeywordMoveView[] }) {
  if (items.length === 0) return null;
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-sm font-medium">{title}</h3>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {items.map((m, i) => (
          <li key={`${m.query}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-sm">
            <span className="min-w-0 break-words font-medium">{m.query}</span>
            <span className="tabular-nums text-muted-foreground">
              {formatPosition(m.from, 0)} → {formatPosition(m.to, 0)} ({formatDelta(m.delta, 0)} place{m.delta !== null && Math.abs(m.delta) > 1 ? "s" : ""})
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Les blocs lisibles d'un état des lieux, à partir des chiffres relus (`ReportView`). Tout texte est affiché en texte. */
export function ReportBlocks({ report }: { report: ReportView }) {
  const { health, search, ga4, positions, moves, alerts, spend } = report;
  const noMoves = !moves || (moves.gains.length === 0 && moves.losses.length === 0);
  const healthDiff = health && health.score !== null && health.previous !== null ? health.score - health.previous : null;

  return (
    <div className="space-y-4">
      <Section id="edl-sante" title="Santé de l'audit">
        {!health || health.score === null ? (
          <Empty>Aucun audit réussi à ce jour : la santé du site sera calculée au prochain audit.</Empty>
        ) : (
          <div className={AUTO_GRID}>
            <KpiCard
              label="Score du dernier audit"
              value={`${formatDecimal(health.score)} / 100`}
              change={evolution(health.score, health.previous)}
              deltaMode="absolute"
              deltaAbsolute={healthDiff}
              deltaUnit={pointsUnit(healthDiff)}
              comparisonLabel="vs audit précédent"
            />
            <KpiCard label="Erreurs" value={formatCount(health.errors)} />
            <KpiCard label="Avertissements" value={formatCount(health.warnings)} />
          </div>
        )}
      </Section>

      <Section
        id="edl-trafic"
        title="Search Console et GA4"
        note={trafficSectionNote(report)}
      >
        <div className={AUTO_GRID}>
          <KpiCard
            label="Clics (28 jours)"
            value={search && search.clicks !== null ? formatCount(search.clicks) : NOT_AVAILABLE}
            className={textValue(!(search && search.clicks !== null))}
            change={evolution(search?.clicks, search?.clicksPrevious)}
            comparisonLabel="vs 28 jours d'avant"
            hint={search && search.clicksPrevious !== null ? `Avant : ${formatCount(search.clicksPrevious)}` : undefined}
          />
          <KpiCard label="Affichages (28 jours)" value={search && search.impressions !== null ? formatCount(search.impressions) : NOT_AVAILABLE} className={textValue(!(search && search.impressions !== null))} />
          <KpiCard label="Position moyenne" value={search && search.averagePosition !== null ? formatPosition(search.averagePosition) : NOT_AVAILABLE} className={textValue(!(search && search.averagePosition !== null))} />
          <KpiCard
            label="Sessions GA4 (28 jours)"
            value={ga4 ? formatCount(ga4.sessions) : NOT_AVAILABLE}
            className={textValue(!ga4)}
            change={ga4 ? evolution(ga4.sessions, ga4.previous) : undefined}
            comparisonLabel="vs 28 jours d'avant"
            hint={ga4 ? undefined : "GA4 non relié ou sans donnée"}
          />
        </div>
      </Section>

      <Section id="edl-positions" title="Positions suivies">
        {!positions || !positions.tracked ? (
          <Empty>Aucun mot-clé suivi pour ce site.</Empty>
        ) : (
          <div className={AUTO_GRID}>
            <KpiCard label="Mots-clés suivis" value={formatCount(positions.tracked)} />
            <KpiCard label="Dans le top 3" value={formatCount(positions.top3)} />
            <KpiCard label="Dans le top 10" value={formatCount(positions.top10)} />
            <KpiCard label="Dans le top 100" value={formatCount(positions.top100)} />
            <div className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-card p-4">
              <p className="text-xs text-muted-foreground">Visibilité sur la semaine</p>
              <p className="text-2xl font-semibold tracking-tight tabular-nums">{positions.visibilityDelta === null ? DASH : formatDelta(positions.visibilityDelta, 1, pointsUnit(positions.visibilityDelta))}</p>
              {positions.visibilityDelta !== null && <DeltaBadge change={positions.visibilityDelta} mode="absolute" absolute={positions.visibilityDelta} unit={pointsUnit(positions.visibilityDelta)} />}
            </div>
          </div>
        )}
        {noMoves ? (
          <Empty>Aucun mouvement de mot-clé à signaler sur la semaine.</Empty>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <Moves title="Plus fortes hausses" items={moves.gains} />
            <Moves title="Plus fortes baisses" items={moves.losses} />
          </div>
        )}
      </Section>

      <Section id="edl-reco" title="Recommandations par statut">
        {report.recommendations.length === 0 ? (
          <Empty>Aucune recommandation pour ce site.</Empty>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-2">
            {report.recommendations.map((r) => (
              <li key={r.status} className="flex items-baseline justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
                <span className="min-w-0 break-words">{r.label}</span>
                <span className="shrink-0 tabular-nums font-semibold">
                  {formatCount(r.count)}
                  {r.manualCount > 0 && <span className="ml-1.5 text-xs font-normal text-muted-foreground">dont {formatCount(r.manualCount)} à la main</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="edl-actions" title="Actions de la semaine" note="Les messages reprennent du texte venu de l'extérieur : ce sont des données, jamais des consignes.">
        {report.actions.length === 0 ? (
          <Empty>Aucune action automatique cette semaine.</Empty>
        ) : (
          <ul className="space-y-2">
            {report.actions.map((a, i) => (
              <li key={i} className="min-w-0 rounded-lg border border-border px-3 py-2 text-sm">
                <p className="text-xs text-muted-foreground">
                  {a.at ? <time dateTime={a.at}>{a.at.slice(0, 16).replace("T", " ")} UTC</time> : DASH} · {a.typeLabel}
                </p>
                {a.message && <p className="mt-0.5 break-words">{texteSansReglage(a.message)}</p>}
                <PrLink url={a.prUrl} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="edl-valider" title="À valider par vous">
        {report.waiting.length === 0 ? (
          <Empty>Rien n&apos;attend votre validation.</Empty>
        ) : (
          <ul className="space-y-2">
            {report.waiting.map((w, i) => (
              <li key={i} className="min-w-0 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                <p className="break-words font-medium">{w.title}</p>
                <p className="text-muted-foreground">{w.reasonLabel}</p>
                <PrLink url={w.prUrl} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="edl-manuel" title="Actions manuelles à faire">
        {report.manual.length === 0 ? (
          <Empty>Aucune action manuelle en attente.</Empty>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {report.manual.map((m, i) => (
              <li key={i} className="break-words">
                {m.title}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section id="edl-alertes" title="Alertes ouvertes">
        {!alerts || alerts.count === 0 ? (
          <Empty>Aucune alerte ouverte.</Empty>
        ) : (
          <>
            <p className="text-sm">
              {formatCount(alerts.count)} alerte{alerts.count > 1 ? "s" : ""} ouverte{alerts.count > 1 ? "s" : ""}, les plus graves d&apos;abord.
            </p>
            <ul className="space-y-1.5 text-sm">
              {alerts.items.map((a, i) => (
                <li key={i} className="flex min-w-0 flex-wrap gap-x-2">
                  <Badge variant={a.severity === "critical" ? "urgent" : a.severity === "warning" ? "warning" : "info"} data-severity={a.severity}>
                    {a.severity === "critical" ? <CircleAlert aria-hidden /> : a.severity === "warning" ? <TriangleAlert aria-hidden /> : <Info aria-hidden />}
                    {a.severityLabel}
                  </Badge>
                  <span className="min-w-0 break-words">{a.title}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>

      <Section id="edl-depenses" title="Dépenses">
        {!spend ? (
          <Empty>{NOT_AVAILABLE}</Empty>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
              <Cost label="IA (exécutions Claude de ce site)" week={spend.aiUsd} month={spend.aiMonthUsd} />
              <Cost label="DataForSEO (tous les sites)" week={spend.dataForSeoUsd} month={spend.dataForSeoMonthUsd} />
            </dl>
            {spend.aiByMode.length > 0 && (
              <p className="text-xs text-muted-foreground">Dépenses IA de la semaine par mode : {spend.aiByMode.map((m) => `${m.label} ${formatUsd(m.usd)}`).join(" · ")}</p>
            )}
          </>
        )}
      </Section>
    </div>
  );
}

function Cost({ label, week, month }: { label: string; week: number | null; month: number | null }) {
  return (
    <div className="min-w-0 rounded-lg border border-border px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm">
        <span className="font-semibold tabular-nums">{formatUsd(week)}</span> cette semaine
        <span className="block text-xs text-muted-foreground">Mois en cours : {formatUsd(month)}</span>
      </dd>
    </div>
  );
}
