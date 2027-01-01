import { formatScore } from "@/components/seo/audit/health-gauge-logic";
import { HEALTH_BAND_TEXT, SEVERITY_TEXT } from "@/components/seo/audit/tones";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount, pointsUnit } from "@/components/seo/ui/format";
import { HEALTH_BAND_LABELS } from "@/lib/seo/audit/types";
import type { OverviewLinks } from "@/lib/seo/dashboard-overview";
import type { HealthBlock as HealthBlockData } from "@/lib/seo/dashboard-types";
import { HEALTH_NO_SCORE_TEXT, HealthBlock, bandLabelWithWarnings, healthNotes, optimizationLabel } from "./health-block";
import { OverviewMetric, OverviewPanel } from "./overview-panel";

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
            <OverviewMetric
              label="Score de santé"
              help="Note sur 100 de l'état technique du site au dernier audit. Plus haut = mieux."
              value={formatScore(block.score)}
              valueClassName={block.band ? HEALTH_BAND_TEXT[block.band] : undefined}
            >
              <p className="type-caption flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-muted-foreground">
                <DeltaBadge change={block.change} mode="absolute" absolute={block.change} unit={pointsUnit(block.change)} decimals={block.change !== null && Number.isInteger(block.change) ? 0 : 1} />
                <span>vs audit préc.</span>
              </p>
              <p className="type-caption text-muted-foreground">{block.band ? bandLabelWithWarnings(HEALTH_BAND_LABELS[block.band], block.warnings) : HEALTH_NO_SCORE_TEXT}</p>
            </OverviewMetric>
            <OverviewMetric label="Erreurs" help="Problèmes graves, à corriger en premier." value={formatCount(block.errors)} valueClassName={SEVERITY_TEXT.ERROR}>
              <p className="type-caption text-muted-foreground">occurrences</p>
            </OverviewMetric>
            <OverviewMetric label="Avertissements" help="Points à améliorer, moins urgents que les erreurs." value={formatCount(block.warnings)} valueClassName={SEVERITY_TEXT.WARNING}>
              <p className="type-caption text-muted-foreground">occurrences</p>
            </OverviewMetric>
            <OverviewMetric label="Remarques" help="Conseils facultatifs pour peaufiner le site." value={formatCount(block.notices)} valueClassName={SEVERITY_TEXT.NOTICE}>
              <p className="type-caption text-muted-foreground">occurrences</p>
            </OverviewMetric>
          </div>
          {block.errors > 0 && <p className="type-caption text-muted-foreground">À faire : ouvrez « Voir l&apos;audit » et corrigez d&apos;abord les erreurs.</p>}
          {block.running && (
            <p role="status" className="text-sm font-medium">
              Un nouvel audit est en cours…
            </p>
          )}
        </div>
      ) : (
        <HealthBlock block={block} />
      )}
    </OverviewPanel>
  );
}
