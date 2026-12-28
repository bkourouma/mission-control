import { Globe } from "lucide-react";
import { SEO_CHART_VARS } from "@/components/seo/ui/palette";
import { InfoTip } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { VITAL_THRESHOLDS, rateVital, type CruxData } from "@/lib/seo/audit/types-speed";
import { RatingBadge } from "./rating-badge";
import { VITAL_PLAIN_NAMES, formatVital, scalePosition, scaleSegments, scopeLabel } from "./speed-logic";

type CruxMetric = "lcp" | "inp" | "cls";

const ROWS: { metric: CruxMetric; short: string; name: string; help: string; pick: (c: CruxData) => number | null }[] = [
  {
    metric: "lcp",
    short: "LCP",
    name: VITAL_PLAIN_NAMES.lcp,
    help: "Temps que met le plus gros élément de la page (image ou titre) à s'afficher : plus c'est court, mieux c'est.",
    pick: (c) => c.lcpMs,
  },
  {
    metric: "inp",
    short: "INP",
    name: VITAL_PLAIN_NAMES.inp,
    help: "Délai entre un clic ou une touche et la réaction visible de la page : plus c'est court, mieux c'est.",
    pick: (c) => c.inpMs,
  },
  {
    metric: "cls",
    short: "CLS",
    name: VITAL_PLAIN_NAMES.cls,
    help: "Mesure les sauts de mise en page pendant le chargement : un chiffre proche de 0 signifie que rien ne bouge.",
    pick: (c) => c.cls,
  },
];

const SCOPE_HELP = "Google n'a pas assez de visiteurs sur cette page : les chiffres sont ceux de l'ensemble du site.";

/** Échelle segmentée bon / à améliorer / mauvais, avec repère de la valeur. */
function Scale({ metric, value }: { metric: CruxMetric; value: number | null }) {
  const seg = scaleSegments(metric);
  const { good, poor } = VITAL_THRESHOLDS[metric];
  const description =
    `Échelle : bon jusqu'à ${formatVital(metric, good)}, à améliorer jusqu'à ${formatVital(metric, poor)}, mauvais au-delà.` +
    (value !== null ? ` Valeur mesurée : ${formatVital(metric, value)}.` : "");
  return (
    <div role="img" aria-label={description} className="relative mt-1 h-2.5">
      <div className="flex h-full overflow-hidden rounded-full">
        <div className="bg-ok/70" style={{ width: `${seg.good}%` }} />
        <div className="bg-high/70" style={{ width: `${seg.mid}%` }} />
        <div className="bg-urgent/70" style={{ width: `${seg.poor}%` }} />
      </div>
      {value !== null && (
        <span
          aria-hidden
          className="absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-card"
          style={{ left: `${scalePosition(metric, value)}%` }}
        />
      )}
    </div>
  );
}

/** Carte Core Web Vitals (données de vrais visiteurs de Chrome, CrUX). Sans donnée : message explicite. */
export function VitalsCard({ crux, title = "Vos vrais visiteurs", className }: { crux: CruxData | null; title?: string; className?: string }) {
  return (
    <section className={cn(SEO_CHART_VARS, "relative flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4", className)}>
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        <InfoTip label={title} text="Trois mesures de Google (les « Core Web Vitals ») prises chez les vrais visiteurs : affichage, réactivité, stabilité. Elles comptent dans le classement." />
      </div>

      {crux === null ? (
        <p role="status" className="text-sm text-muted-foreground">
          Pas assez de visiteurs de Chrome pour que Google publie des données sur cette page.
        </p>
      ) : (
        <>
          <p
            className={cn(
              "flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg px-2.5 py-1.5 text-xs font-medium",
              crux.scope === "ORIGINE" ? "bg-high/10 text-high" : "bg-muted/60 text-foreground",
            )}
          >
            <Globe className="size-3.5 shrink-0" aria-hidden />
            <span>Portée : {scopeLabel(crux.scope)}</span>
            {crux.scope === "ORIGINE" && <InfoTip label="Portée des données" text={SCOPE_HELP} />}
          </p>
          <ul className="flex flex-col gap-4">
            {ROWS.map(({ metric, short, name, help, pick }) => {
              const value = pick(crux);
              return (
                <li key={metric} className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                      <span className="text-sm font-medium text-foreground">{name}</span>
                      <span>({short})</span>
                      <InfoTip label={short} text={help} />
                    </span>
                    <span className="ml-auto flex items-center gap-2">
                      <span className="text-lg font-semibold tabular-nums">{formatVital(metric, value)}</span>
                      {value !== null && <RatingBadge rating={rateVital(metric, value)} />}
                    </span>
                  </div>
                  <Scale metric={metric} value={value} />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
