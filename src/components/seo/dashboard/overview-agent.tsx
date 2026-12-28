import Link from "next/link";
import { Bot, Link2, Loader2 } from "lucide-react";
import { formatDateTimeFr } from "@/components/seo/search-console/logic";
import { formatCount } from "@/components/seo/ui/format";
import { buttonVariants } from "@/components/ui/button";
import type { ActiveRunRow, AgentBlock, OverviewLinks } from "@/lib/seo/dashboard-overview";
import { cn } from "@/lib/utils";
import { OVERVIEW_LINK, OverviewNotice, OverviewPanel } from "./overview-panel";

function RunningLine({ run }: { run: ActiveRunRow }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
      {run.status === "QUEUED" ? "Une nouvelle analyse est en attente de démarrage." : "Une nouvelle analyse est en cours."}{" "}
      <Link href={`/runs/${run.id}`} className="inline-flex min-h-8 pointer-coarse:min-h-11 items-center px-1 font-medium text-primary underline-offset-4 hover:underline">
        Suivre
      </Link>
    </p>
  );
}

/** Bloc « Agent SEO » : début de la synthèse du dernier rapport, analyse en cours, invitation à en lancer une. */
export function OverviewAgent({ block, links }: { block: AgentBlock | null; links: OverviewLinks }) {
  const panel = { title: "Agent SEO", description: "Le dernier rapport rédigé par Claude pour ce site.", href: links.agent, linkLabel: "Ouvrir l'agent" };

  if (!block) {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice title="Le dernier rapport n'a pas pu être lu">
          <p>Le reste de la page n&apos;est pas concerné. Rechargez la page dans un instant.</p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }
  if (block.state === "NO_UMAMI") {
    return (
      <OverviewPanel {...panel}>
        <OverviewNotice
          icon={Link2}
          title="Reliez Umami pour lancer des analyses"
          action={
            <Link href={links.settings} className={cn(buttonVariants({ variant: "outline" }))}>
              Ouvrir les paramètres
            </Link>
          }
        >
          <p>Les analyses de l&apos;agent sont rattachées au site par son site Umami.</p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }
  if (block.state === "NONE") {
    return (
      <OverviewPanel {...panel}>
        {block.running && <RunningLine run={block.running} />}
        <OverviewNotice
          icon={Bot}
          title="Aucune analyse pour l'instant"
          action={
            <Link href={links.agent} className={cn(buttonVariants({ variant: "outline" }))}>
              Lancer une analyse
            </Link>
          }
        >
          <p>Claude lit les données du site et propose des actions concrètes et priorisées.</p>
        </OverviewNotice>
      </OverviewPanel>
    );
  }
  return (
    <OverviewPanel {...panel}>
      {block.running && <RunningLine run={block.running} />}
      <article className="min-w-0 space-y-2">
        <p className="text-xs text-muted-foreground">
          Rapport du {formatDateTimeFr(block.date)}
          {block.recommendations > 0 ? ` · ${formatCount(block.recommendations)} recommandation${block.recommendations > 1 ? "s" : ""}` : ""}
        </p>
        <p className="line-clamp-5 text-sm text-pretty">{block.excerpt}</p>
        <Link href={`/runs/${block.runId}`} className={OVERVIEW_LINK}>
          Voir le rapport
        </Link>
      </article>
    </OverviewPanel>
  );
}
