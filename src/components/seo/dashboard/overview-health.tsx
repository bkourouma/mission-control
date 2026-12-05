import { formatScore } from "@/components/seo/audit/health-gauge-logic";
import { HEALTH_BAND_TEXT, SEVERITY_TEXT } from "@/components/seo/audit/tones";
import { KpiCard } from "@/components/seo/ui/kpi-card";
import { formatCount, pointsUnit } from "@/components/seo/ui/format";
import { HEALTH_BAND_LABELS } from "@/lib/seo/audit/types";
import type { OverviewLinks } from "@/lib/seo/dashboard-overview";
import type { HealthBlock as HealthBlockData } from "@/lib/seo/dashboard-types";
import { cn } from "@/lib/utils";
import { HEALTH_NO_SCORE_TEXT, HealthBlock, bandLabelWithWarnings, healthNotes, optimizationLabel } from "./health-block";
import { OverviewPanel } from "./overview-panel";

/**
 * Panneau « Santé du site » de la vue d'ensemble : score du dernier audit réussi et compteurs de problèmes.
 * Composant de présentation (le contenu est lu par `HealthSection`) ; sans audit réussi, il affiche le bloc compact et son état.
 */
export function OverviewHealth({ block, links }: { block: HealthBlockData | null; links: OverviewLinks }) {
  const optimisation = block?.state === "OK" ? optimizationLabel(block.optimizationScore) : null;
  return (
    <OverviewPanel title="Santé du site" description="Le score du dernier audit technique de votre site." href={links.audit} linkLabel="Voir l'audit">
      {block === null ? (
        <p role="status" className="rounded-lg border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
          Le score de santé n&apos;a pas pu être lu. Le reste de la page n&apos;est pas concerné ; rechargez la page dans un instant.
        </p>
      ) : block.state === "OK" ? (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{healthNotes(block)}</p>
          {optimisation && <p className="text-sm font-medium tabular-nums">{optimisation}</p>}
          <div className="grid grid-cols-2 gap-3">
            <KpiCard
              label="Score de santé"
              value={formatScore(block.score)}
              change={block.change}
              deltaMode="absolute"
              deltaAbsolute={block.change}
              deltaUnit={pointsUnit(block.change)}
              deltaDecimals={block.change !== null && Number.isInteger(block.change) ? 0 : 1}
              comparisonLabel="vs audit préc."
              hint={block.band ? bandLabelWithWarnings(HEALTH_BAND_LABELS[block.band], block.warnings) : HEALTH_NO_SCORE_TEXT}
              className={cn(block.band && HEALTH_BAND_TEXT[block.band])}
            />
            <KpiCard label="Erreurs" value={formatCount(block.errors)} hint="occurrences" className={SEVERITY_TEXT.ERROR} />
            <KpiCard label="Avertissements" value={formatCount(block.warnings)} hint="occurrences" className={SEVERITY_TEXT.WARNING} />
            <KpiCard label="Remarques" value={formatCount(block.notices)} hint="occurrences" className={SEVERITY_TEXT.NOTICE} />
          </div>
          {block.running && (
            <p role="status" className="text-sm font-medium">
              Un nouvel audit est en cours…
            </p>
          )}
        </div>
      ) : (
        <HealthBlock block={block} href={links.audit} />
      )}
    </OverviewPanel>
  );
}
