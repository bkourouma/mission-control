import type { ReactNode } from "react";
import Link from "next/link";
import { KeyRound, Link2, Hourglass } from "lucide-react";
import { formatRelativeFr } from "@/components/seo/search-console/logic";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount, formatDecimal, pointsUnit } from "@/components/seo/ui/format";
import { SEO_CHART_VARS } from "@/components/seo/ui/palette";
import { Sparkline } from "@/components/seo/ui/sparkline";
import { buttonVariants } from "@/components/ui/button";
import type { VisibilityBlock } from "@/lib/seo/dashboard-types";
import { visibilityView, type OverviewLinks } from "@/lib/seo/dashboard-overview";
import { cn } from "@/lib/utils";
import { OverviewNotice, OverviewPanel } from "./overview-panel";

/** Une statistique du bloc : libellé discret au-dessus d'une valeur. */
function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{children}</p>
    </div>
  );
}

/** Bloc « Positions » : résumé SerpCheck (part de visibilité, mots-clés suivis, top 3 / top 10), états vides comme invitations. */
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
  if (view === "link-umami") {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice
          icon={Link2}
          title="Reliez Umami pour suivre les positions"
          action={
            <Link href={links.settings} className={cn(buttonVariants({ variant: "outline" }))}>
              Ouvrir les paramètres
            </Link>
          }
        >
          <p>Les mots-clés suivis sont rattachés au site par son site Umami.</p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }
  if (view === "choose-keywords") {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice
          icon={KeyRound}
          title="Aucun mot-clé objectif suivi"
          action={
            <Link href={links.positions} className={cn(buttonVariants({ variant: "outline" }))}>
              Choisir des mots-clés
            </Link>
          }
        >
          <p>Choisissez les mots-clés à suivre : un premier relevé de la 1re page Google sera ensuite fait.</p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }
  if (block.state === "NO_CHECK") {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice icon={Hourglass} title="Premier relevé en attente">
          <p>
            {formatCount(block.tracked)} {block.tracked > 1 ? "mots-clés sont suivis" : "mot-clé est suivi"} ; les positions apparaîtront après le premier relevé.
          </p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }
  if (block.state !== "OK") return null;

  return (
    <OverviewPanel {...panel}>
      <div className={cn(SEO_CHART_VARS, "grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4")}>
        <Stat label="Part de visibilité">
          {formatDecimal(block.visibility, 1)}&nbsp;%
          {block.change !== null && (
            <span className="mt-0.5 block text-xs font-normal">
              <DeltaBadge change={block.change} mode="absolute" absolute={block.change} unit={pointsUnit(block.change)} decimals={1} />
            </span>
          )}
        </Stat>
        <Stat label="Mots-clés suivis">
          {formatCount(block.checked)}
          <span className="text-xs font-normal text-muted-foreground"> / {formatCount(block.tracked)} relevés</span>
        </Stat>
        <Stat label="Top 3">{formatCount(block.top3)}</Stat>
        <Stat label="Top 10">{formatCount(block.top10)}</Stat>
      </div>
      <Sparkline values={block.sparkline} height={44} label="Part de visibilité, semaine par semaine" />
      <p className="text-xs text-muted-foreground">Part de visibilité semaine par semaine. Dernier relevé {formatRelativeFr(block.lastCheckAt, nowIso)}.</p>
    </OverviewPanel>
  );
}
