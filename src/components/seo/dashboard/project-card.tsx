import Link from "next/link";
import { AlertTriangle, Archive, ChevronRight } from "lucide-react";
import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import type { ReactNode } from "react";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount, formatDecimal, formatPercent, formatShortDate, pointsUnit } from "@/components/seo/ui/format";
import { formatDayFr } from "@/lib/seo/period";
import { Sparkline } from "@/components/seo/ui/sparkline";
import { SEO_CHART_VARS } from "@/components/seo/ui/palette";
import { HealthBlock } from "./health-block";
import { SpeedBlock } from "./speed-block";
import type { ProjectCard as ProjectCardData, ProjectCardIndexation, TrafficBlock, VisibilityBlock } from "@/lib/seo/dashboard-types";
import { cn } from "@/lib/utils";

/** Lien d'un bloc : posé AU-DESSUS du lien étiré de la carte (z-10), cible tactile d'au moins 40 px. */
const BLOCK_LINK = "relative z-10 inline-flex min-h-10 pointer-coarse:min-h-11 items-center rounded-md text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";
const LABEL_LINK = "relative z-10 -my-2 inline-flex min-h-10 pointer-coarse:min-h-11 items-center rounded-md outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

/** Un bloc de la carte : libellé (éventuellement lien vers l'onglet utile) puis contenu. */
function Block({ label, href, children }: { label: string; href?: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="min-w-0 border-t border-border px-4 pb-3 pt-2.5">
      <h4 className="text-xs font-medium text-muted-foreground">{href ? <Link href={href} className={LABEL_LINK}>{label}</Link> : label}</h4>
      {children}
    </section>
  );
}

/** Valeur en grand à gauche, mini-courbe à droite. */
function Metric({ children, spark, sparkLabel }: { children: ReactNode; spark?: (number | null)[]; sparkLabel?: string }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0 space-y-0.5">{children}</div>
      {spark && spark.length > 0 && (
        <div className="w-24 shrink-0 pb-0.5 sm:w-28" role="img" aria-label={sparkLabel}>
          <Sparkline values={spark} height={32} />
        </div>
      )}
    </div>
  );
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Infobulle de la période : « Période du 20 sept. au 17 oct. 2026 » (année du début seulement si elle diffère). */
export function trafficPeriodTitle(start: string | undefined, end: string | undefined): string | undefined {
  if (!start || !end) return undefined;
  if (!ISO_DAY.test(start) || !ISO_DAY.test(end)) return `Période du ${start} au ${end}`;
  return `Période du ${formatDayFr(start, start.slice(0, 4) === end.slice(0, 4) ? "short" : "full")} au ${formatDayFr(end)}`;
}

/**
 * Fin visible de la période quand elle a reculé au dernier jour livré par Google (`end` antérieure à la fin théorique `nominalEnd`) :
 * « jusqu'au 17 oct. ». Undefined sinon (données à jour, fin théorique inconnue) : le libellé reste celui d'avant.
 */
export function trafficEndLabel(end: string | undefined, nominalEnd: string | undefined): string | undefined {
  if (!end || !nominalEnd || !ISO_DAY.test(end) || !ISO_DAY.test(nominalEnd) || end >= nominalEnd) return undefined;
  return `jusqu'au ${formatShortDate(end)}`;
}

function TrafficContent({ traffic, siteId, nominalEnd }: { traffic: TrafficBlock; siteId: string; nominalEnd?: string }) {
  if (traffic.state === "NO_PROPERTY") {
    return (
      <div className="space-y-0.5">
        <p className="text-sm text-muted-foreground">Aucune propriété Search Console</p>
        <Link href={`/seo/${siteId}/parametres`} className={BLOCK_LINK}>
          Ajouter la propriété
        </Link>
      </div>
    );
  }
  if (traffic.state === "NO_DATA") {
    return (
      <div className="space-y-0.5">
        <p className="text-sm font-medium">Collecte en attente</p>
        <p className="text-xs text-muted-foreground">Les premiers clics apparaîtront après la prochaine collecte.</p>
      </div>
    );
  }
  const coverage = traffic.coverageDays ?? 0;
  const isZeroCoverage = coverage === 0;
  const dateRangeText = trafficPeriodTitle(traffic.startDate, traffic.endDate);
  const endLabel = trafficEndLabel(traffic.endDate, nominalEnd);

  return (
    <Metric spark={traffic.sparkline} sparkLabel="Clics par jour sur 28 jours">
      <p className="text-2xl font-semibold leading-none tracking-tight tabular-nums">{formatCount(traffic.clicks, { compact: true })}</p>
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-1 text-xs text-muted-foreground" title={dateRangeText}>
        <span>clics, {traffic.isPartial ? `${coverage} j` : "28 j"}{endLabel ? ` ${endLabel}` : null}</span>
        {traffic.isPartial && (
          <span className="rounded bg-warning/15 px-1.5 py-0.5 text-xs font-medium text-warning">
            {isZeroCoverage ? "aucun jour disponible" : "partiel"}
          </span>
        )}
        <DeltaBadge change={traffic.change} />
      </p>
    </Metric>
  );
}

function VisibilityContent({ visibility, siteId }: { visibility: VisibilityBlock; siteId: string }) {
  switch (visibility.state) {
    case "NO_KEYWORDS":
      return (
        <div className="space-y-0.5">
          <p className="text-sm text-muted-foreground">Aucun mot-clé suivi</p>
          <Link href={`/seo/${siteId}/positions`} className={BLOCK_LINK}>
            Choisir des mots-clés
          </Link>
        </div>
      );
    case "NO_CHECK":
      return (
        <div className="space-y-0.5">
          <p className="text-sm font-medium">Premier relevé à venir</p>
          <p className="text-xs text-muted-foreground">
            {visibility.tracked} {visibility.tracked > 1 ? "mots-clés suivis" : "mot-clé suivi"}.
          </p>
        </div>
      );
    case "NOT_MEASURED":
      return (
        <div className="space-y-0.5">
          <p className="text-sm font-medium">Dernier relevé non mesuré</p>
          <p className="text-xs text-muted-foreground">{excludedLabel(visibility.excludedCount)}.</p>
        </div>
      );
    case "OK":
      return (
        <Metric spark={visibility.sparkline} sparkLabel="Part de visibilité par semaine">
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-2xl font-semibold leading-none tracking-tight tabular-nums">{formatPercent(visibility.visibility / 100, 1)}</span>
            <DeltaBadge change={visibility.change} mode="absolute" absolute={visibility.change} unit={pointsUnit(visibility.change)} />
          </p>
          <p className="pt-1 text-xs tabular-nums text-muted-foreground">
            {visibility.tracked} {visibility.tracked > 1 ? "mots-clés" : "mot-clé"}
            {visibility.observedAveragePosition !== null && visibility.observedAveragePosition !== undefined ? (
              <> · pos. obs. {formatDecimal(visibility.observedAveragePosition, 1)}{visibility.unrankedCount ? ` (${visibility.unrankedCount} Hors top 100)` : ""}</>
            ) : visibility.unrankedCount && visibility.unrankedCount > 0 ? (
              <> · aucune position observée ({visibility.unrankedCount} Hors top 100)</>
            ) : visibility.averagePosition !== null ? (
              ` · position moyenne (pénalisée) ${formatDecimal(visibility.averagePosition, 1)}`
            ) : null}
            {visibility.excludedCount ? ` · ${excludedLabel(visibility.excludedCount)}` : ""} · top 3 : {visibility.top3} · top 10 : {visibility.top10}
          </p>
        </Metric>
      );
  }
}

/**
 * Bandeau d'indexation de la carte : page d'accueil exclue de l'index Google (constat récent en rouge, périmé en orange),
 * avec la raison donnée par Google et un lien vers l'explication complète de la vue d'ensemble.
 */
export function CardIndexationNotice({ siteId, data }: { siteId: string; data: ProjectCardIndexation }) {
  const critical = data.tone === "critical";
  return (
    <section
      aria-label="Indexation dans Google"
      className={cn("min-w-0 space-y-1 border-t px-4 pb-2 pt-2.5", critical ? "border-urgent/40 bg-urgent/5" : "border-warning/40 bg-warning/10")}
    >
      <p className={cn("flex items-center gap-1.5 text-sm font-semibold", critical ? "text-urgent" : "text-warning")}>
        <AlertTriangle className="size-4 shrink-0" aria-hidden />
        {data.title}
      </p>
      <p className="text-xs">{data.detail}</p>
      <p className="text-xs text-muted-foreground">{data.checks}</p>
      <Link href={`/seo/${siteId}#indexation`} className={BLOCK_LINK}>
        Voir pourquoi et que faire
      </Link>
    </section>
  );
}

/**
 * Carte d'un site (page « Projets »). Toute la carte mène à la vue d'ensemble par un lien étiré posé sur le NOM
 * (pas de lien imbriqué : les liens des blocs sont superposés avec z-10, jamais à l'intérieur du lien étiré).
 */
export function ProjectCard({ card, trafficEnd }: { card: ProjectCardData; trafficEnd?: string }) {
  return (
    <article
      className={cn(
        SEO_CHART_VARS,
        "@container relative flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs transition-colors hover:border-border-strong has-[a[data-stretch]:focus-visible]:ring-3 has-[a[data-stretch]:focus-visible]:ring-ring/50",
        card.archived ? "border-dashed border-border-strong" : "border-border",
      )}
    >
      <header className="flex items-start justify-between gap-2 px-4 pb-3 pt-3">
        <div className="min-w-0">
          <h3 className="type-section-title">
            <Link href={`/seo/${card.id}`} data-stretch className="group/nom flex min-w-0 items-center gap-1 outline-none after:absolute after:inset-0 after:rounded-xl" title={card.name}>
              <span className="truncate underline-offset-4 group-hover/nom:underline">{card.name}</span>
              <ChevronRight className="size-4 shrink-0 text-primary" aria-hidden />
            </Link>
          </h3>
          <p className="truncate text-sm text-muted-foreground">{card.domain}</p>
          {card.openAlerts > 0 && (
            <Link href={`/seo/${card.id}/alertes`} className={cn(BLOCK_LINK, "-mb-1.5 gap-1.5 text-urgent")}>
              <AlertTriangle className="size-4 shrink-0" aria-hidden />
              {card.openAlerts} {card.openAlerts > 1 ? "alertes ouvertes" : "alerte ouverte"}
            </Link>
          )}
        </div>
        {card.archived && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
            <Archive className="size-3" aria-hidden />
            Archivé
          </span>
        )}
      </header>

      {card.indexation && !card.archived ? <CardIndexationNotice siteId={card.id} data={card.indexation} /> : null}

      {/* Carte large : les quatre blocs passent sur deux colonnes. */}
      <div className="grid grid-cols-1 @xl:grid-cols-2">
        <Block label="Santé du site" href={`/seo/${card.id}/audit`}>
          <HealthBlock block={card.health} href={`/seo/${card.id}/audit`} />
        </Block>
        <Block label="Trafic organique" href={`/seo/${card.id}/search-console`}>
          <TrafficContent traffic={card.traffic} siteId={card.id} nominalEnd={trafficEnd} />
        </Block>
        <Block label="Visibilité et positions" href={`/seo/${card.id}/positions`}>
          <VisibilityContent visibility={card.visibility} siteId={card.id} />
        </Block>
        <Block label="Vitesse" href={`/seo/${card.id}/audit/vitesse`}>
          <SpeedBlock block={card.speed} href={`/seo/${card.id}/audit/vitesse`} />
        </Block>
      </div>
    </article>
  );
}
