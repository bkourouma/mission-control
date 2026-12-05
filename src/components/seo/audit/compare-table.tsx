import { DeltaBadge, formatCount, pointsUnit } from "@/components/seo/ui";
import { AUDIT_SEVERITY_LABELS, healthBand, HEALTH_BAND_LABELS } from "@/lib/seo/audit/types";
import { cn } from "@/lib/utils";
import { auditDateLabel, countsDelta, optimizationScoreDelta, periodLabel, scoreDelta, scoreText } from "./compare-logic";
import { HEALTH_BAND_TEXT, SEVERITY_BADGE } from "./tones";
import type { AuditChoiceView } from "./types";

/** En-tête d'une comparaison : les deux audits (score, compteurs, pages explorées) et leur variation. Utilisable côté serveur. */
export function CompareHeader({ from, to, className }: { from: AuditChoiceView; to: AuditChoiceView; className?: string }) {
  const delta = scoreDelta(from, to);
  const optimizationDelta = optimizationScoreDelta(from, to);
  const deltas = countsDelta(from, to);
  return (
    <section className={cn("rounded-xl border border-border bg-card p-4", className)} aria-label="Audits comparés">
      <p className="text-sm text-muted-foreground">Comparaison {periodLabel(from.date, to.date)}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <AuditSummary title="Audit de départ" audit={from} />
        <AuditSummary title="Audit comparé" audit={to} />
      </div>
      <dl className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3 text-sm">
        <div className="flex items-center gap-1.5">
          <dt className="text-muted-foreground">Score de santé</dt>
          <dd>
            <DeltaBadge change={null} mode="absolute" absolute={delta} unit={pointsUnit(delta)} />
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt className="text-muted-foreground">Score d&apos;optimisation</dt>
          <dd>
            <DeltaBadge change={null} mode="absolute" absolute={optimizationDelta} unit={pointsUnit(optimizationDelta)} />
          </dd>
        </div>
        {(["ERROR", "WARNING", "NOTICE"] as const).map((sev) => (
          <div key={sev} className="flex items-center gap-1.5">
            <dt className="text-muted-foreground">{AUDIT_SEVERITY_LABELS[sev]}s</dt>
            <dd>
              {/* Une baisse du nombre de problèmes est une amélioration. */}
              <DeltaBadge change={null} mode="absolute" absolute={deltas[sev]} decimals={0} invert />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function AuditSummary({ title, audit }: { title: string; audit: AuditChoiceView }) {
  const band = audit.score === null ? null : healthBand(audit.score);
  return (
    <div className="min-w-0 rounded-lg border border-border p-3">
      <p className="text-xs text-muted-foreground">{title}</p>
      <p className="mt-0.5 text-sm font-medium">{auditDateLabel(audit.date)}</p>
      <p className="mt-1 flex items-baseline gap-2">
        <span className={cn("text-2xl font-semibold tabular-nums", band && HEALTH_BAND_TEXT[band])}>
          {scoreText(audit.score)}
        </span>
        <span className="text-xs text-muted-foreground">{band ? `Score de santé : ${HEALTH_BAND_LABELS[band]}` : "Score indisponible"}</span>
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Score d&apos;optimisation : <span className="font-medium text-foreground tabular-nums">{scoreText(audit.optimizationScore)}</span>
      </p>
      <p className="mt-2 flex flex-wrap gap-1.5 text-xs">
        <span className={cn("rounded-md px-1.5 py-0.5 font-medium tabular-nums", SEVERITY_BADGE.ERROR)}>{formatCount(audit.errors)} {audit.errors > 1 ? "erreurs" : "erreur"}</span>
        <span className={cn("rounded-md px-1.5 py-0.5 font-medium tabular-nums", SEVERITY_BADGE.WARNING)}>{formatCount(audit.warnings)} {audit.warnings > 1 ? "avertissements" : "avertissement"}</span>
        <span className={cn("rounded-md px-1.5 py-0.5 font-medium tabular-nums", SEVERITY_BADGE.NOTICE)}>{formatCount(audit.notices)} {audit.notices > 1 ? "remarques" : "remarque"}</span>
      </p>
      <p className="mt-2 text-xs text-muted-foreground">{formatCount(audit.pagesCrawled)} {audit.pagesCrawled > 1 ? "pages explorées" : "page explorée"}</p>
    </div>
  );
}
