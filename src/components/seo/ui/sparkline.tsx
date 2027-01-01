import { useId } from "react";
import { cn } from "@/lib/utils";
import { areaPath, linePath, seriesExtent, type XY } from "./chart-math";
import { SEO_CHART_VARS, seoChartColor } from "./palette";

/**
 * Mini-courbe SVG sans axes. Responsive : largeur 100 % par défaut (le viewBox fixe les proportions, le trait
 * garde une épaisseur constante). `previous` = courbe de comparaison pointillée, discrète.
 * Couleur par défaut : palette du kit (lisible en clair comme en sombre) ; le SVG porte lui-même les variables --seo-chart-N.
 * `label` rend la courbe accessible ; sans lui elle est masquée aux lecteurs d'écran.
 */
export function Sparkline({
  values,
  previous,
  width,
  height = 36,
  color = seoChartColor(0),
  fill = true,
  className,
  label,
}: {
  values: (number | null)[];
  previous?: (number | null)[];
  width?: number;
  height?: number;
  color?: string;
  fill?: boolean;
  className?: string;
  label?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const W = width ?? 120;
  const pad = 2;
  const a11y = label ? { role: "img" as const, "aria-label": label } : { "aria-hidden": true as const };
  const style = { width: width ?? "100%", height };

  if (values.length < 2) {
    return (
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className={cn("block", SEO_CHART_VARS, className)} style={style} {...a11y}>
        <line x1={0} x2={W} y1={height / 2} y2={height / 2} stroke="var(--border-strong)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      </svg>
    );
  }

  const ext = seriesExtent([values, previous ?? []]);
  const min = ext?.min ?? 0;
  const span = (ext?.max ?? 1) - min || 1;
  const toXY = (arr: (number | null)[]): XY[] =>
    arr.map((v, i) => ({
      x: pad + (i * (W - 2 * pad)) / Math.max(1, arr.length - 1),
      y: v !== null && Number.isFinite(v) ? height - pad - ((v - min) / span) * (height - 2 * pad) : null,
    }));
  const cur = toXY(values);
  const prev = previous && previous.length > 1 ? toXY(previous) : null;

  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className={cn("block overflow-visible", SEO_CHART_VARS, className)} style={style} {...a11y}>
      <defs>
        <linearGradient id={`${uid}-g`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.25} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      {prev && <path d={linePath(prev)} fill="none" stroke={color} strokeOpacity={0.6} strokeWidth={1.25} strokeDasharray="3 3" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
      {fill && <path d={areaPath(cur, height)} fill={`url(#${uid}-g)`} />}
      <path d={linePath(cur)} fill="none" stroke={color} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
