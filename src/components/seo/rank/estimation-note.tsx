import { InfoTip } from "@/components/seo/ui/info-tip";
import type { CtrCurveInfo, DemandCoverage } from "@/lib/seo/rank-metrics-types";
import { cn } from "@/lib/utils";
import { CTR_CURVE_HELP, IMPRESSIONS_MENTION, ctrCurveLabel, impressionDemandTitle, impressionsSentence, missingDemandSentence } from "./estimation";

/**
 * Ligne sous les indicateurs : courbe de taux de clic utilisée (avec infobulle), part du trafic estimé venue des impressions Google,
 * mots-clés sans aucune donnée de demande. Utilisable côté serveur et client.
 */
export function EstimationNote({ curve, coverage, className }: { curve?: CtrCurveInfo; coverage?: DemandCoverage; className?: string }) {
  const sentences = [impressionsSentence(coverage), missingDemandSentence(coverage)].filter((s): s is string => s !== null);
  return (
    <div className={cn("relative space-y-0.5 text-xs text-muted-foreground", className)}>
      <p className="flex flex-wrap items-center gap-x-1">
        <span>{ctrCurveLabel(curve)}</span>
        <InfoTip label="courbe de taux de clic" text={CTR_CURVE_HELP} />
      </p>
      {sentences.map((s) => (
        <p key={s}>{s}</p>
      ))}
    </div>
  );
}

/** Mention « d'après vos impressions Google » sous un trafic estimé de mot-clé ; rien si la demande vient du volume. */
export function ImpressionsMention({ impressionDemand, className }: { impressionDemand?: number | null; className?: string }) {
  const title = impressionDemandTitle(impressionDemand);
  if (!title) return null;
  return (
    <span className={cn("block text-[11px] leading-tight font-normal text-muted-foreground", className)} title={title}>
      {IMPRESSIONS_MENTION}
      <span className="sr-only"> : {title}</span>
    </span>
  );
}
