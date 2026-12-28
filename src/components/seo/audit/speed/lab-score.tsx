import { SEO_CHART_VARS } from "@/components/seo/ui/palette";
import { InfoTip } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { VITAL_LABELS, rateVital, type LabData } from "@/lib/seo/audit/types-speed";
import { RatingBadge } from "./rating-badge";
import { VITAL_PLAIN_NAMES, formatVital, labScoreColor, labScoreRating } from "./speed-logic";

const R = 42;
const CIRC = 2 * Math.PI * R;

const DETAILS = [
  { metric: "lcp", short: "LCP", name: VITAL_PLAIN_NAMES.lcp, pick: (l: LabData) => l.lcpMs },
  { metric: "cls", short: "CLS", name: VITAL_PLAIN_NAMES.cls, pick: (l: LabData) => l.cls },
  { metric: "tbt", short: "TBT", name: VITAL_PLAIN_NAMES.tbt, pick: (l: LabData) => l.tbtMs },
] as const;

const finite = (v: number | null): v is number => typeof v === "number" && Number.isFinite(v);

/** Note de laboratoire (Lighthouse, 0-100) en anneau, avec LCP, CLS et TBT mesurés en laboratoire. */
export function LabScore({ lab, title = "Note labo", className }: { lab: LabData | null; title?: string; className?: string }) {
  const score = lab !== null && finite(lab.score) ? Math.round(Math.max(0, Math.min(100, lab.score))) : null;
  return (
    <section className={cn(SEO_CHART_VARS, "relative flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4", className)}>
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        <InfoTip label={title} text="Note sur 100 donnée par le test automatique de Google (Lighthouse), dit « de laboratoire » : mêmes conditions à chaque fois. Il sert à repérer ce qui ralentit la page. Affichage (LCP) : apparition du contenu principal ; Stabilité (CLS) : sauts de mise en page ; Blocage (TBT) : durée pendant laquelle la page ne répond pas au chargement." />
      </div>

      {lab === null || score === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          Mesure en échec
        </p>
      ) : (
        <>
          <div className="flex items-center gap-4">
            <div className="relative size-24 shrink-0">
              <svg viewBox="0 0 100 100" className="size-full -rotate-90" role="img" aria-label={`${VITAL_LABELS.labScore} : ${score} sur 100`}>
                <circle cx="50" cy="50" r={R} fill="none" strokeWidth="8" stroke={labScoreColor(score)} opacity="0.2" />
                <circle
                  cx="50"
                  cy="50"
                  r={R}
                  fill="none"
                  strokeWidth="8"
                  strokeLinecap="round"
                  stroke={labScoreColor(score)}
                  strokeDasharray={`${(score / 100) * CIRC} ${CIRC}`}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center text-2xl font-semibold tabular-nums" style={{ color: labScoreColor(score) }}>
                {formatVital("labScore", score)}
              </span>
            </div>
            <div className="flex min-w-0 flex-col items-start gap-1">
              <p className="text-xs text-muted-foreground">{VITAL_LABELS.labScore}</p>
              <RatingBadge rating={labScoreRating(score)} />
              <p className="text-xs text-muted-foreground">0-49 mauvais, 50-89 à améliorer, 90-100 bon</p>
            </div>
          </div>
          <dl className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-3">
            {DETAILS.map(({ metric, short, name, pick }) => {
              const value = pick(lab);
              return (
                <div key={metric} className="flex min-w-0 flex-col gap-1 rounded-lg bg-muted/40 p-2">
                  <dt className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{name}</span> <span>({short})</span>
                  </dt>
                  <dd className="text-sm font-semibold tabular-nums">{formatVital(metric, value)}</dd>
                  {finite(value) && <RatingBadge rating={rateVital(metric, value)} className="self-start" />}
                </div>
              );
            })}
          </dl>
        </>
      )}
    </section>
  );
}
