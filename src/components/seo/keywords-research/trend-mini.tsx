import { cn } from "@/lib/utils";
import { formatCount } from "@/components/seo/ui/format";

const W = 120;
const H = 28;
const PAD = 2;

export interface TrendGeometry {
  /** Tracés pleins : suites de mois connus consécutifs (au moins 2 points). */
  segments: string[];
  /** Mois connus isolés (entourés de mois inconnus), dessinés en points. */
  dots: { x: number; y: number }[];
  /** Raccords en pointillé au-dessus des mois inconnus. */
  gaps: string[];
  known: number;
  unknown: number;
  first: number;
  last: number;
}

const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Géométrie de la mini-courbe (pure, testable) : null s'il y a moins de 2 valeurs connues. */
export function trendGeometry(values: readonly (number | null)[]): TrendGeometry | null {
  const known = values.filter(isNum);
  if (known.length < 2) return null;
  const min = Math.min(...known);
  const span = Math.max(...known) - min || 1;
  const x = (i: number) => PAD + (i * (W - 2 * PAD)) / Math.max(1, values.length - 1);
  const y = (v: number) => H - PAD - ((v - min) / span) * (H - 2 * PAD);
  const pt = (i: number) => `${x(i).toFixed(1)},${y(values[i] as number).toFixed(1)}`;

  const runs: number[][] = [];
  let current: number[] = [];
  values.forEach((v, i) => {
    if (isNum(v)) current.push(i);
    else if (current.length) {
      runs.push(current);
      current = [];
    }
  });
  if (current.length) runs.push(current);

  const segments = runs.filter((r) => r.length > 1).map((r) => `M${r.map(pt).join("L")}`);
  const dots = runs.filter((r) => r.length === 1).map((r) => ({ x: x(r[0]), y: y(values[r[0]] as number) }));
  const gaps: string[] = [];
  for (let k = 0; k + 1 < runs.length; k++) {
    gaps.push(`M${pt(runs[k][runs[k].length - 1])}L${pt(runs[k + 1][0])}`);
  }
  return {
    segments,
    dots,
    gaps,
    known: known.length,
    unknown: values.length - known.length,
    first: known[0],
    last: known[known.length - 1],
  };
}

/** Libellé d'accessibilité de la courbe (du premier au dernier mois connu). */
export function trendLabel(values: readonly (number | null)[], geometry: TrendGeometry, prefix?: string): string {
  const head = prefix ?? `Tendance sur ${values.length} mois`;
  const range = `de ${formatCount(geometry.first)} à ${formatCount(geometry.last)} recherches par mois`;
  const missing = geometry.unknown > 0 ? ` (${geometry.unknown} ${geometry.unknown > 1 ? "mois inconnus" : "mois inconnu"})` : "";
  return `${head} : ${range}${missing}`;
}

/** Mini-courbe SVG de tendance (12 mois). Mois inconnus : trou relié en pointillé. Moins de 2 valeurs : « Tendance indisponible ». */
export function TrendMini({ values, label, className }: { values: (number | null)[]; label?: string; className?: string }) {
  const geometry = trendGeometry(values ?? []);
  if (!geometry) return <span className={cn("text-xs text-muted-foreground", className)}>Tendance indisponible</span>;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={trendLabel(values, geometry, label)}
      className={cn("block h-7 w-24 max-w-full text-info", className)}
    >
      {geometry.gaps.map((d, i) => (
        <path key={`g${i}`} d={d} fill="none" stroke="currentColor" strokeOpacity={0.45} strokeWidth={1.25} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      ))}
      {geometry.segments.map((d, i) => (
        <path key={`s${i}`} d={d} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      ))}
      {geometry.dots.map((p, i) => (
        <circle key={`d${i}`} cx={p.x} cy={p.y} r={2} fill="currentColor" />
      ))}
    </svg>
  );
}
