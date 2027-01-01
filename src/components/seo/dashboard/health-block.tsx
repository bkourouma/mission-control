import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { formatScore } from "@/components/seo/audit/health-gauge-logic";
import { HEALTH_BAND_TEXT } from "@/components/seo/audit/tones";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount, formatShortDate, pointsUnit } from "@/components/seo/ui/format";
import { HEALTH_BAND_LABELS } from "@/lib/seo/audit/types";
import type { HealthBlock as HealthBlockData } from "@/lib/seo/dashboard-types";
import { cn } from "@/lib/utils";

/** Lien d'un bloc : posé AU-DESSUS du lien étiré d'une carte (z-10), cible tactile de 44 px au doigt. */
const HEALTH_LINK =
  "relative z-10 inline-flex min-h-10 pointer-coarse:min-h-11 items-center rounded-md text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50";

export type OkHealth = Extract<HealthBlockData, { state: "OK" }>;

/** Explication affichée quand le score est absent (jamais 0). */
export const HEALTH_NO_SCORE_TEXT = "Aucune page n'a pu être explorée : le score n'est pas calculable.";

const plural = (n: number, one: string, many: string) => `${formatCount(n)} ${n > 1 ? many : one}`;

/** « 3 erreurs · 12 avertissements · 40 remarques » (accord au singulier dès 1). */
export function healthCountsLine(block: OkHealth): string {
  return [plural(block.errors, "erreur", "erreurs"), plural(block.warnings, "avertissement", "avertissements"), plural(block.notices, "remarque", "remarques")].join(" · ");
}

/**
 * Libellé de tranche suivi du nombre d'avertissements à traiter, s'il y en a : « Excellent · 237 avertissements à traiter ».
 * Sans avertissement, le libellé est rendu tel quel. Le score de santé n'est pas modifié par ce libellé.
 */
export function bandLabelWithWarnings(bandLabel: string, warningCount: number): string {
  if (!(warningCount > 0)) return bandLabel;
  return `${bandLabel} · ${plural(warningCount, "avertissement", "avertissements")} à traiter`;
}

/** « Optimisation : 58 / 100 » ; null si le score d'optimisation est absent (audit antérieur) : rien n'est affiché. */
export function optimizationLabel(optimizationScore: number | null): string | null {
  if (optimizationScore === null) return null;
  return `Optimisation : ${formatScore(optimizationScore)} / 100`;
}

/** « 120 pages explorées · audit du 12 oct. ». */
export function healthNotes(block: OkHealth): string {
  const pages = `${plural(block.pagesCrawled, "page explorée", "pages explorées")}`;
  const day = block.finishedAt.slice(0, 10);
  return `${pages} · audit du ${formatShortDate(day)}`;
}

/** Pastille de la tranche : le libellé accompagne toujours la couleur. */
export function BandPill({ block }: { block: OkHealth }) {
  if (!block.band) return null;
  return (
    <span className={cn("inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium", HEALTH_BAND_TEXT[block.band])}>
      {bandLabelWithWarnings(HEALTH_BAND_LABELS[block.band], block.warnings)}
    </span>
  );
}

function AuditLink({ href, children }: { href?: string; children: string }) {
  return href ? (
    <Link href={href} className={HEALTH_LINK}>
      {children}
    </Link>
  ) : null;
}

/**
 * Bloc « Santé du site » compact (carte de la page Projets, panneau de la vue d'ensemble sans chiffres).
 * `href` mène à l'onglet Audit ; sans lui, aucun lien n'est rendu. Lisible à 320 px : tout passe à la ligne.
 */
export function HealthBlock({ block, href }: { block: HealthBlockData; href?: string }) {
  switch (block.state) {
    case "NO_AUDIT":
      return (
        <div className="space-y-0.5">
          <p className="text-sm text-muted-foreground">Aucun audit pour l&apos;instant. Lancez-en un depuis l&apos;onglet Audit.</p>
          <AuditLink href={href}>Ouvrir l&apos;audit</AuditLink>
        </div>
      );
    case "RUNNING":
      return (
        <div className="space-y-0.5">
          <p role="status" className="text-sm font-medium">
            Audit en cours…
          </p>
          {block.queued && <p className="text-xs text-muted-foreground">Il est en file d&apos;attente et démarrera sous peu.</p>}
          <AuditLink href={href}>Suivre l&apos;audit</AuditLink>
        </div>
      );
    case "FAILED":
      return (
        <div className="space-y-0.5">
          <p className="text-sm font-medium">Dernier audit en échec</p>
          <p className="break-words text-xs text-muted-foreground">{block.message}</p>
          <AuditLink href={href}>Voir l&apos;audit</AuditLink>
        </div>
      );
    case "OK": {
      const optimisation = optimizationLabel(block.optimizationScore);
      return (
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-2xl font-semibold leading-none tracking-tight tabular-nums">
              {formatScore(block.score)}
              {block.score !== null && <span className="text-sm font-normal text-muted-foreground"> / 100</span>}
            </span>
            {optimisation && <span className="text-sm tabular-nums text-muted-foreground">{optimisation}</span>}
            <BandPill block={block} />
            {block.change !== null && (
              <span className="inline-flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                <DeltaBadge change={block.change} mode="absolute" absolute={block.change} unit={pointsUnit(block.change)} decimals={Number.isInteger(block.change) ? 0 : 1} />
                <span>vs audit précédent</span>
              </span>
            )}
          </p>
          {block.score === null && <p className="text-xs text-muted-foreground">{HEALTH_NO_SCORE_TEXT}</p>}
          <p className="text-xs tabular-nums text-muted-foreground">{healthCountsLine(block)}</p>
          <p className="text-xs text-muted-foreground">{healthNotes(block)}</p>
          {block.recentFailureMessage && (
            <p role="status" className="flex items-start gap-1 text-xs font-medium text-warning">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Dernière tentative en échec : {block.recentFailureMessage}
            </p>
          )}
          {block.running && (
            <p role="status" className="text-xs font-medium">
              Un nouvel audit est en cours…
            </p>
          )}
        </div>
      );
    }
  }
}

