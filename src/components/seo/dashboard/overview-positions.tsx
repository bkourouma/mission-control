import type { ReactNode } from "react";
import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import Link from "next/link";
import { KeyRound, Hourglass } from "lucide-react";
import { formatRelativeFr } from "@/components/seo/search-console/logic";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount, formatDecimal, pointsUnit } from "@/components/seo/ui/format";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { SEO_CHART_VARS } from "@/components/seo/ui/palette";
import { Sparkline } from "@/components/seo/ui/sparkline";
import { buttonVariants } from "@/components/ui/button";
import type { VisibilityBlock } from "@/lib/seo/dashboard-types";
import { visibilityView, type OverviewLinks } from "@/lib/seo/dashboard-overview";
import { cn } from "@/lib/utils";
import { OverviewNotice, OverviewPanel } from "./overview-panel";

/** Une statistique du bloc : libellé discret (avec aide) au-dessus d'une valeur. */
function Stat({ label, help, children }: { label: string; help: string; children: ReactNode }) {
  return (
    <div className="relative min-w-0">
      <div className="flex min-w-0 items-start gap-1">
        <p className="text-xs text-muted-foreground">{label}</p>
        <InfoTip label={label} text={help} />
      </div>
      <p className="text-lg font-semibold tabular-nums">{children}</p>
    </div>
  );
}

/** Bloc « Positions » : résumé des relevés hebdomadaires (visibilité, position moyenne, trafic estimé, top 3 / top 10), états vides comme invitations. */
export function OverviewPositions({ block, links, nowIso }: { block: VisibilityBlock | null; links: OverviewLinks; nowIso: string }) {
  const panel = { title: "Positions", description: "Où le site apparaît dans Google sur vos mots-clés objectifs.", href: links.positions, linkLabel: "Voir les positions" };

  if (!block) {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice title="Les positions n'ont pas pu être lues">
          <p>Le reste de la page n&apos;est pas concerné. Rechargez la page dans un instant.</p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }

  const view = visibilityView(block);
  if (view === "choose-keywords") {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice
          icon={KeyRound}
          title="Aucun mot-clé suivi"
          action={
            <Link href={`${links.positions}/vue-ensemble`} className={cn(buttonVariants({ variant: "outline" }))}>
              Ajouter des mots-clés
            </Link>
          }
        >
          <p>Ajoutez les mots-clés à suivre : un premier relevé sera ensuite fait.</p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }
  if (block.state === "NO_CHECK") {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice icon={Hourglass} title="Premier relevé à venir">
          <p>
            {formatCount(block.tracked)} {block.tracked > 1 ? "mots-clés sont suivis" : "mot-clé est suivi"} ; les positions apparaîtront après le premier relevé.
          </p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }
  if (block.state === "NOT_MEASURED") {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice icon={Hourglass} title="Dernier relevé non mesuré">
          <p>
            {excludedLabel(block.excludedCount)}. Les résultats de Google n&apos;ont pas été lus assez loin ; les chiffres reviendront au prochain relevé.
          </p>
        </OverviewNotice>
        <Sparkline values={block.sparkline} height={44} label="Visibilité, semaines mesurées" />
      </OverviewPanel>
    );
  }
  if (block.state !== "OK") return null;

  return (
    <OverviewPanel {...panel}>
      <div className={cn(SEO_CHART_VARS, "grid min-w-0 grid-cols-2 gap-3")}>
        <Stat label="Visibilité" help="Part des clics que votre site capterait selon ses positions sur les mots-clés suivis. Plus grand = mieux.">
          {formatDecimal(block.visibility, 1)}&nbsp;%
          {block.change !== null && (
            <span className="mt-0.5 block text-xs font-normal">
              <DeltaBadge change={block.change} mode="absolute" absolute={block.change} unit={pointsUnit(block.change)} decimals={1} />
            </span>
          )}
        </Stat>
        <Stat label={block.observedAveragePosition !== null && block.observedAveragePosition !== undefined ? "Pos. observée (moy.)" : block.unrankedCount && block.unrankedCount > 0 ? "Pos. observée (moy.)" : "Position moyenne (pénalisée)"} help="Place moyenne du site sur les mots-clés suivis. Plus petit = mieux, 1 = tout en haut.">
          {block.observedAveragePosition !== null && block.observedAveragePosition !== undefined ? (
            <>
              {formatDecimal(block.observedAveragePosition, 1)}
              {block.unrankedCount && block.unrankedCount > 0 ? (
                <span className="block text-xs font-normal text-muted-foreground">
                  {block.unrankedCount} hors top 100
                </span>
              ) : null}
            </>
          ) : block.unrankedCount && block.unrankedCount > 0 ? (
            <>
              <span className="text-sm font-normal text-muted-foreground">Aucune position observée</span>
              <span className="block text-xs font-normal text-muted-foreground">
                {block.unrankedCount} hors top 100
              </span>
            </>
          ) : block.averagePosition !== null ? (
            formatDecimal(block.averagePosition, 1)
          ) : (
            "—"
          )}
          {block.excludedCount ? <span className="block text-xs font-normal text-muted-foreground">{excludedLabel(block.excludedCount)}</span> : null}
        </Stat>
        <Stat label="Trafic estimé" help="Visites par mois que ces positions devraient apporter. C'est une estimation, pas une mesure.">
          {block.estimatedTraffic === null ? (
            "—"
          ) : (
            <>
              {formatCount(block.estimatedTraffic)}
              <span className="text-xs font-normal text-muted-foreground"> visites / mois</span>
            </>
          )}
        </Stat>
        <Stat label="Top 3 / Top 10" help="Nombre de mots-clés classés dans les 3 et dans les 10 premières places.">
          {formatCount(block.top3)} / {formatCount(block.top10)}
          <span className="block text-xs font-normal text-muted-foreground">
            sur {formatCount(block.checked)} {block.checked > 1 ? "mots-clés relevés" : "mot-clé relevé"}
          </span>
        </Stat>
      </div>
      <Sparkline values={block.sparkline} height={44} label="Visibilité, semaine par semaine" />
      <p className="text-xs text-muted-foreground">Courbe : visibilité semaine par semaine. Dernier relevé {formatRelativeFr(block.lastCheckAt, nowIso)}.</p>
    </OverviewPanel>
  );
}
