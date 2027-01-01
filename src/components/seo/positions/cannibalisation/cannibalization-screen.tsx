import { CheckCircle2, CircleDashed } from "lucide-react";
import { PositionValue } from "@/components/seo/rank/cells";
import { IMPRESSIONS_MENTION, impressionDemandTitle } from "@/components/seo/rank/estimation";
import { Panel, PageUrl } from "@/components/seo/rank/panel";
import { weekLabel } from "@/components/seo/rank/logic";
import { urlMatchesTarget } from "@/lib/seo/rank-metrics-core";
import { formatCount } from "@/components/seo/ui/format";
import { InfoTip } from "@/components/seo/ui/info-tip";
import type { CannibalizationView } from "@/lib/seo/rank-metrics-types";
import { cn } from "@/lib/utils";
import { adviceFor, currentIsTarget, emptyStateText, HEALTH_LABELS, healthLevel, healthSentence, healthText, sortCannibalized, weeksText, type HealthLevel } from "./logic";

const LEVEL_TEXT: Record<HealthLevel, string> = { good: "text-ok", warn: "text-high", bad: "text-urgent", unknown: "text-muted-foreground" };
const LEVEL_BAR: Record<HealthLevel, string> = { good: "bg-ok", warn: "bg-high", bad: "bg-urgent", unknown: "bg-muted-foreground/40" };
const LEVEL_SYMBOL: Record<HealthLevel, string> = { good: "✓", warn: "!", bad: "✕", unknown: "–" };

/** Écran Cannibalisation : score de santé, puis une carte dépliable par mot-clé dont plusieurs pages se disputent la place. */
export function CannibalizationScreen({ view }: { view: CannibalizationView }) {
  const level = healthLevel(view.healthPct);
  const count = view.cannibalized.length;
  const list = sortCannibalized(view.cannibalized);
  const empty = emptyStateText(view.healthPct, view.rankedKeywords);

  return (
    <div className="space-y-6">
      <section aria-label="Score de santé" className="relative grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-8 sm:p-6">
        <div className="min-w-0">
          <div className="flex items-start gap-1">
            <h2 className="text-xs text-muted-foreground">Score de santé</h2>
            <InfoTip
              label="Score de santé"
              text="Pourcentage de vos mots-clés classés sur la période pour lesquels une seule page de votre site a été classée dans Google. Un mot-clé est cannibalisé quand plusieurs pages différentes de votre site ont été classées tour à tour sur la période. 100 % : aucune cannibalisation."
            />
          </div>
          <p className={cn("text-5xl font-semibold tracking-tight tabular-nums", LEVEL_TEXT[level])}>{healthText(view.healthPct)}</p>
          <p className={cn("mt-1 text-sm font-medium", LEVEL_TEXT[level])}>
            <span aria-hidden>{LEVEL_SYMBOL[level]} </span>
            {HEALTH_LABELS[level]}
          </p>
        </div>
        <div className="min-w-0 space-y-3">
          {view.healthPct !== null && (
            <div
              role="progressbar"
              aria-label="Score de santé"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(view.healthPct)}
              aria-valuetext={healthText(view.healthPct)}
              className="h-3 overflow-hidden rounded-full bg-muted"
            >
              <div className={cn("h-full rounded-full", LEVEL_BAR[level])} style={{ width: `${Math.max(0, Math.min(100, view.healthPct))}%` }} />
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            <strong className="font-medium text-foreground">% de mots-clés classés sans cannibalisation</strong> (plusieurs pages de votre site en concurrence sur le même mot-clé). {healthSentence(view.healthPct, view.rankedKeywords, count)}
          </p>
          <p className="text-sm">
            <span className="text-2xl font-semibold tabular-nums">{formatCount(count)}</span> <span className="text-muted-foreground">mot{count > 1 ? "s" : ""}-clé{count > 1 ? "s" : ""} cannibalisé{count > 1 ? "s" : ""}</span>
          </p>
        </div>
      </section>

      {count === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-10 text-center">
          <span className={cn("flex size-10 items-center justify-center rounded-full", empty.celebrate ? "bg-ok/15 text-ok" : "bg-muted text-muted-foreground")}>
            {empty.celebrate ? <CheckCircle2 className="size-5" aria-hidden /> : <CircleDashed className="size-5" aria-hidden />}
          </span>
          <h2 className="max-w-md text-sm font-medium">{empty.title}</h2>
          {empty.body && <p className="max-w-md text-sm text-muted-foreground">{empty.body}</p>}
        </div>
      ) : (
        <Panel
          title="Mots-clés à traiter"
          description="Cannibalisation : plusieurs pages de votre site se disputent le même mot-clé, et Google hésite entre elles. Elles se sont classées tour à tour sur ces mots-clés. Les plus gros enjeux de trafic sont en premier. Dépliez un mot-clé pour voir les pages en concurrence."
        >
          <ul className="space-y-2">
            {list.map((k) => {
              const target = currentIsTarget(k);
              return (
                <li key={k.keywordId}>
                  <details className="group rounded-lg border border-border bg-muted/20">
                    <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/60 [&::-webkit-details-marker]:hidden">
                      <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">
                        ▸
                      </span>
                      <span className="min-w-0 flex-1 basis-48 font-medium break-words">{k.query}</span>
                      <span className="text-xs text-muted-foreground">
                        {k.urls.length} pages en concurrence · position <PositionValue position={k.position} note={k.positionNote} className="text-foreground" />
                      </span>
                      <span className="text-xs text-muted-foreground" title={impressionDemandTitle(k.impressionDemand) ?? undefined}>
                        Volume {k.volume === null ? "—" : formatCount(k.volume)} · trafic en jeu {k.estimatedTraffic === null ? "—" : `${formatCount(k.estimatedTraffic)}/mois`}
                        {k.estimatedTraffic !== null && impressionDemandTitle(k.impressionDemand) ? ` (${IMPRESSIONS_MENTION})` : ""}
                      </span>
                    </summary>
                    <div className="space-y-3 border-t border-border px-3 py-3 text-sm">
                      <p className="text-xs text-muted-foreground">
                        Page cible prévue : {k.targetPage ? <PageUrl url={k.targetPage} className="text-foreground" /> : "aucune"}
                        {target === true && " (c'est la page classée aujourd'hui)"}
                        {target === false && " (ce n'est pas la page classée aujourd'hui)"}
                      </p>
                      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
                        {k.urls.map((u) => (
                          <li key={u.url} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                            <span className="min-w-0 flex-1 basis-56">
                              <PageUrl url={u.url} className="font-medium" />
                              {u.current && <span className="ml-2 rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-foreground">classée actuellement</span>}
                              {urlMatchesTarget(u.url, k.targetPage) && <span className="ml-2 rounded bg-ok/15 px-1.5 py-0.5 text-[11px] font-medium text-ok">page cible</span>}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              Meilleure position <PositionValue position={u.bestPosition} className="text-foreground" />
                            </span>
                            <span className="text-xs text-muted-foreground">
                              Dernière fois : {weekLabel(u.lastWeek)} · classée {weeksText(u.weeks)}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                        <strong className="font-medium text-foreground">Conseil. </strong>
                        {adviceFor(k)}
                      </p>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
    </div>
  );
}
