import type { ReactNode } from "react";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { DASH } from "@/components/seo/ui/format";
import type { KeywordOverview } from "@/lib/seo/keywords-research/types";
import { difficultyLabel, difficultyLevel } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { DifficultyBadge } from "./difficulty-badge";
import { difficultyBar, INDICATOR_HELP, textOrDash, type IndicatorHelpKey } from "./explorer-logic";
import { IntentBadge } from "./intent-badge";
import { DIFFICULTY_TONE_CLASSES, competitionLabel, dataDateLabel, formatCompetition, formatCpcUsd, formatKd, formatVolume } from "./keyword-format";
import { SerpFeatureList } from "./serp-feature-list";
import { TrendMini } from "./trend-mini";

const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/** Légende des mois de la tendance : du plus ancien au plus récent, d'après la date de collecte. Vide si impossible à déduire. */
export function trendMonthRange(collectedAt: string, count: number): string {
  const date = new Date(collectedAt);
  if (Number.isNaN(date.getTime()) || count < 2) return "";
  const last = date.getUTCFullYear() * 12 + date.getUTCMonth();
  const first = last - (count - 1);
  const label = (index: number) => `${MONTHS_SHORT[((index % 12) + 12) % 12]} ${Math.floor(index / 12)}`;
  return `${label(first)} à ${label(last)}`;
}

function IndicatorCard({
  title,
  help,
  wide,
  children,
  caption,
}: {
  title: string;
  help: IndicatorHelpKey;
  wide?: boolean;
  children: ReactNode;
  caption?: ReactNode;
}) {
  return (
    <div className={cn("relative min-w-0 space-y-1.5 rounded-xl border border-border bg-card p-3 sm:p-4", wide && "col-span-2")}>
      <div className="flex min-w-0 items-center justify-between gap-1">
        <h3 className="min-w-0 text-xs font-medium text-muted-foreground">{title}</h3>
        <InfoTip label={title} text={INDICATOR_HELP[help]} />
      </div>
      <div className="min-w-0 text-xl font-semibold tabular-nums">{children}</div>
      {caption && <div className="min-w-0 text-xs text-muted-foreground">{caption}</div>}
    </div>
  );
}

function Unknown() {
  return (
    <span role="img" aria-label="Donnée inconnue" className="text-muted-foreground">
      <span aria-hidden="true">{DASH}</span>
    </span>
  );
}

/** Barre de difficulté de 0 à 100 coupée en six niveaux ; le niveau est toujours écrit en toutes lettres à côté. */
function DifficultyBar({ value }: { value: number | null }) {
  const bar = difficultyBar(value);
  const id = difficultyLevel(value);
  const label = id ? `Difficulté ${formatKd(value)} sur 100 : ${difficultyLabel(id).toLowerCase()}` : "Difficulté inconnue";
  return (
    <div className="space-y-1">
      <div role="img" aria-label={label} className="relative">
        <div className="flex h-2 gap-px overflow-hidden rounded-full">
          {bar.segments.map((s) => (
            <div key={s.id} className="h-full overflow-hidden bg-muted" style={{ width: `${s.widthPercent}%` }}>
              <div className={cn("h-full", DIFFICULTY_TONE_CLASSES[s.tone].bar)} style={{ width: `${s.fillPercent}%` }} />
            </div>
          ))}
        </div>
        {bar.markerPercent !== null && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 h-3 w-0.5 -translate-x-1/2 rounded bg-foreground"
            style={{ left: `${bar.markerPercent}%` }}
          />
        )}
      </div>
      <p aria-hidden="true" className="flex justify-between text-[10px] text-muted-foreground">
        <span>0 · facile</span>
        <span>100 · extrême</span>
      </p>
    </div>
  );
}

/**
 * Fiche d'un mot-clé : volume, difficulté, intention, CPC, concurrence, tendance, éléments de la page de résultats,
 * potentiel de trafic et sujet parent. Une donnée inconnue s'affiche « — » (jamais 0) avec une aide courte.
 */
export function KeywordOverviewCards({ overview, fromCache, className }: { overview: KeywordOverview; fromCache: boolean; className?: string }) {
  const range = trendMonthRange(overview.collectedAt, overview.trend.length);
  const competitionKnown = competitionLabel(overview.competition) !== DASH;
  return (
    <section aria-label={`Fiche du mot-clé « ${overview.query} »`} className={cn("min-w-0 space-y-3", className)}>
      <p className="text-xs text-muted-foreground">
        {fromCache ? `Résultat en mémoire, ${dataDateLabel(overview.collectedAt)}.` : `Recherche à jour, ${dataDateLabel(overview.collectedAt)}.`}
      </p>
      <div className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <IndicatorCard
          title="Volume mensuel"
          help="volume"
          caption={
            <span className="inline-flex items-center gap-1">
              Mondial : {formatVolume(overview.globalVolume)}
            </span>
          }
        >
          {overview.volume === null ? <Unknown /> : formatVolume(overview.volume)}
        </IndicatorCard>

        <IndicatorCard
          title="Difficulté (KD)"
          help="difficulty"
          caption={<DifficultyBar value={overview.difficulty} />}
        >
          {overview.difficulty === null ? <Unknown /> : <DifficultyBadge value={overview.difficulty} className="text-sm" />}
        </IndicatorCard>

        <IndicatorCard title="Intention de recherche" help="intent">
          <IntentBadge intent={overview.intent} className="text-sm" />
        </IndicatorCard>

        <IndicatorCard title="Coût par clic (CPC)" help="cpc">
          {overview.cpc === null ? <Unknown /> : formatCpcUsd(overview.cpc)}
        </IndicatorCard>

        <IndicatorCard
          title="Densité concurrentielle"
          help="competition"
          caption={competitionKnown ? competitionLabel(overview.competition) : undefined}
        >
          {overview.competition === null ? <Unknown /> : formatCompetition(overview.competition)}
        </IndicatorCard>

        <IndicatorCard
          title="Potentiel de trafic"
          help="traffic"
          caption="Visites estimées de la page classée première"
        >
          {overview.trafficPotential === null ? <Unknown /> : formatVolume(overview.trafficPotential)}
        </IndicatorCard>

        <IndicatorCard title="Sujet parent" help="parent" wide>
          <span className="block break-words text-base font-medium">{overview.parentTopic ? textOrDash(overview.parentTopic) : <Unknown />}</span>
        </IndicatorCard>

        <IndicatorCard
          title="Tendance sur 12 mois"
          help="trend"
          wide
          caption={range ? <span>{range}</span> : undefined}
        >
          <TrendMini values={overview.trend} className="h-12 w-full" />
        </IndicatorCard>

        <IndicatorCard title="Éléments de la page de résultats" help="features" wide>
          <div className="text-sm font-normal">
            {overview.serpFeatures.length === 0 ? (
              <span className="text-muted-foreground">Aucun élément particulier connu</span>
            ) : (
              <SerpFeatureList features={overview.serpFeatures} max={Number.MAX_SAFE_INTEGER} />
            )}
          </div>
        </IndicatorCard>
      </div>
    </section>
  );
}
