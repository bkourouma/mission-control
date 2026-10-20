"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { SEO_CHART_VARS, seoChartColor } from "@/components/seo/ui/palette";
import type { VisibilityPoint } from "@/lib/serp";
import { cn } from "@/lib/utils";
import { percentLabel, seriesStyle, toggleHidden, visibilityScale, visibilityTableRows } from "./logic";

const HEIGHT = 220;
const M = { top: 12, right: 12, bottom: 26, left: 40 };

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...opts });
const AXIS = fmt({ day: "numeric", month: "short" });
const TIP = fmt({ day: "numeric", month: "long" });

/**
 * Part de visibilité semaine par semaine du site et de ses principaux concurrents (0 à 100 %, une seule échelle).
 * Couleurs de la palette du kit, fixées par l'ordre de `domains` (le site d'abord ; au-delà de 4 couleurs, trait pointillé).
 * Légende cliquable (masquer/afficher une courbe), infobulle (souris, toucher, flèches), tableau pour lecteurs d'écran.
 */
export function VisibilityChart({ series, domains, self }: { series: VisibilityPoint[]; domains: string[]; self: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [hover, setHover] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const n = series.length;
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;
  const { top, ticks } = visibilityScale(series, domains, hidden);
  const xAt = (i: number) => M.left + (n < 2 ? innerW / 2 : (i * innerW) / (n - 1));
  const yAt = (v: number) => M.top + innerH - (v / top) * innerH;
  const shown = domains.filter((d) => !hidden.has(d));

  const labelCount = Math.min(n, width < 420 ? 3 : 6);
  const labelAt = [...new Set(Array.from({ length: labelCount }, (_, i) => (labelCount === 1 ? 0 : Math.round((i * (n - 1)) / (labelCount - 1)))))];
  const nearest = (clientX: number, rect: DOMRect) => Math.min(n - 1, Math.max(0, Math.round(((clientX - rect.left - M.left) / innerW) * (n - 1))));
  const tipX = hover === null ? 0 : xAt(hover);
  const point = hover === null ? null : series[hover];

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "Escape") return setHover(null);
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    setHover((h) => (e.key === "Home" ? 0 : e.key === "End" ? n - 1 : Math.min(n - 1, Math.max(0, (h ?? n - 1) + (e.key === "ArrowRight" ? 1 : -1)))));
  };

  return (
    <div ref={wrapRef} className={cn(SEO_CHART_VARS, "relative min-w-0 max-w-full space-y-2")}>
      <ul className="flex flex-wrap gap-x-2 gap-y-1 text-xs" aria-label="Légende : activer ou masquer une courbe">
        {domains.map((d, i) => {
          const off = hidden.has(d);
          const st = seriesStyle(i);
          return (
            <li key={d} className="min-w-0 max-w-full">
              <button
                type="button"
                aria-pressed={!off}
                onClick={() => setHidden((h) => toggleHidden(h, d, domains))}
                className={cn(
                  "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md px-2 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10",
                  off && "opacity-50",
                )}
              >
                <svg width="18" height="6" aria-hidden className="shrink-0">
                  <line x1="0" x2="18" y1="3" y2="3" stroke={seoChartColor(st.colorIndex)} strokeWidth={d === self ? 3 : 2} strokeDasharray={st.dash} strokeLinecap="round" />
                </svg>
                <span className={cn("truncate", d === self ? "font-medium text-foreground" : "text-muted-foreground", off && "line-through")}>{d === self ? `${d} (ce site)` : d}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        tabIndex={0}
        aria-label="Part de visibilité par semaine, du site et de ses principaux concurrents. Flèches gauche et droite pour parcourir les semaines ; le tableau qui suit donne les mêmes valeurs."
        className="block max-w-full touch-pan-y rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onPointerMove={(e: PointerEvent<SVGSVGElement>) => setHover(nearest(e.clientX, e.currentTarget.getBoundingClientRect()))}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover((h) => h ?? n - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={onKey}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={width - M.right} y1={yAt(t)} y2={yAt(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={M.left - 8} y={yAt(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
              {t} %
            </text>
          </g>
        ))}
        {labelAt.map((i, k) => (
          <text key={i} x={xAt(i)} y={HEIGHT - 7} textAnchor={labelAt.length === 1 ? "middle" : k === 0 ? "start" : k === labelAt.length - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
            {AXIS.format(new Date(`${series[i].week}T00:00:00Z`))}
          </text>
        ))}

        {/* Le site est tracé en dernier (au-dessus) et un peu plus épais. */}
        {[...domains.keys()].reverse().map((i) => {
          const d = domains[i];
          if (hidden.has(d)) return null;
          const st = seriesStyle(i);
          const stroke = seoChartColor(st.colorIndex);
          const path = series.map((p, j) => `${j ? "L" : "M"}${xAt(j).toFixed(1)} ${yAt(p.values[d] ?? 0).toFixed(1)}`).join(" ");
          return (
            <g key={d}>
              <path d={path} fill="none" stroke={stroke} strokeWidth={d === self ? 2.5 : 2} strokeDasharray={st.dash} strokeLinejoin="round" strokeLinecap="round" />
              {n === 1 && <circle cx={xAt(0)} cy={yAt(series[0].values[d] ?? 0)} r={4} fill={stroke} />}
            </g>
          );
        })}

        {hover !== null && (
          <g pointerEvents="none">
            <line x1={tipX} x2={tipX} y1={M.top} y2={M.top + innerH} stroke="var(--muted-foreground)" strokeWidth={1} opacity={0.5} />
            {domains.map((d, i) =>
              hidden.has(d) ? null : <circle key={d} cx={tipX} cy={yAt(series[hover].values[d] ?? 0)} r={4} fill={seoChartColor(seriesStyle(i).colorIndex)} stroke="var(--card)" strokeWidth={2} />,
            )}
          </g>
        )}
      </svg>

      {point && hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-10 z-10 w-56 max-w-[70%] rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg"
          style={tipX > width / 2 ? { right: width - tipX + 12 } : { left: tipX + 12 }}
        >
          <p className="mb-1 text-muted-foreground">
            Semaine du {TIP.format(new Date(`${point.week}T00:00:00Z`))} · {point.keywords} mot{point.keywords > 1 ? "s" : ""}-clé{point.keywords > 1 ? "s" : ""}
          </p>
          <ul className="space-y-0.5">
            {shown
              .map((d) => ({ d, i: domains.indexOf(d), v: point.values[d] ?? 0 }))
              .sort((a, b) => b.v - a.v)
              .map(({ d, i, v }) => (
                <li key={d} className="flex items-center gap-1.5">
                  <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: seoChartColor(seriesStyle(i).colorIndex) }} aria-hidden />
                  <span className={cn("min-w-0 flex-1 truncate", d === self ? "font-medium text-foreground" : "text-muted-foreground")}>{d}</span>
                  <span className="font-semibold tabular-nums text-foreground">{percentLabel(v)}</span>
                </li>
              ))}
          </ul>
        </div>
      )}

      <div className="sr-only">
        <table>
          <caption>Part de visibilité par semaine</caption>
          <thead>
            <tr>
              <th scope="col">Semaine</th>
              {domains.map((d) => (
                <th key={d} scope="col">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibilityTableRows(series, domains).map((row) => (
              <tr key={row.week}>
                <th scope="row">{row.week}</th>
                {row.values.map((v, i) => (
                  <td key={domains[i]}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
