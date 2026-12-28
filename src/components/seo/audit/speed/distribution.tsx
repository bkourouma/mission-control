import { SEO_CHART_VARS } from "@/components/seo/ui/palette";
import { cn } from "@/lib/utils";
import type { PageSpeedReading } from "@/lib/seo/audit/types-speed";
import { distributionOf } from "./speed-logic";

/** Répartition des pages mesurées : bonnes, à améliorer, mauvaises, sans donnée (barre empilée, légende et texte équivalent). */
export function Distribution({ readings, title = "Bonnes, à améliorer ou mauvaises", className }: { readings: PageSpeedReading[]; title?: string; className?: string }) {
  const d = distributionOf(readings);
  const items = [
    { key: "good", label: "Bonnes", count: d.good, bar: "bg-ok" },
    { key: "mid", label: "À améliorer", count: d.needsImprovement, bar: "bg-high" },
    { key: "poor", label: "Mauvaises", count: d.poor, bar: "bg-urgent" },
    { key: "none", label: "Sans donnée", count: d.none, bar: "bg-muted-foreground/40" },
  ];
  const summary = `${d.total} page${d.total > 1 ? "s" : ""} mesurée${d.total > 1 ? "s" : ""} : ${d.good} bonne${d.good > 1 ? "s" : ""}, ${d.needsImprovement} à améliorer, ${d.poor} mauvaise${d.poor > 1 ? "s" : ""}, ${d.none} sans donnée.`;

  return (
    <section className={cn(SEO_CHART_VARS, "relative flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4", className)}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {d.total === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          Aucune page mesurée.
        </p>
      ) : (
        <>
          <div role="img" aria-label={summary} className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
            {items
              .filter((i) => i.count > 0)
              .map((i) => (
                <div key={i.key} className={i.bar} style={{ width: `${(i.count / d.total) * 100}%` }} />
              ))}
          </div>
          <p className="text-xs text-muted-foreground">Chaque page est classée selon son point le plus faible (affichage, réactivité, stabilité) chez vos vrais visiteurs ; sans ces données, selon sa note labo (note sur 100 donnée par le test automatique de Google). « Sans donnée » : ni données de visiteurs, ni mesure de laboratoire.</p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
            {items.map((i) => (
              <li key={i.key} className="flex items-center gap-2 text-sm">
                <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", i.bar)} />
                <span className="text-muted-foreground">{i.label}</span>
                <span className="ml-auto font-semibold tabular-nums">{i.count}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
