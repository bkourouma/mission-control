"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { VisibilityPoint } from "@/lib/serp";

const HEIGHT = 200;
const M = { top: 12, right: 12, bottom: 24, left: 36 };
/** Palette catégorielle validée pour le fond sombre (contrôles daltonisme passés, dans cet ordre). Le site garde le 1er slot. */
export const SERIES_COLORS = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181"];

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...opts });
const AXIS = fmt({ day: "numeric", month: "short" });
const TIP = fmt({ day: "numeric", month: "long" });
const pct = (v: number) => `${v.toFixed(1).replace(".", ",")} %`;

/**
 * Part de visibilité semaine par semaine du site et de ses principaux concurrents (0 à 100 %, une seule échelle).
 * Une couleur par domaine, fixée par l'ordre de `domains` (le site d'abord) ; légende toujours affichée, tableau pour les lecteurs d'écran.
 */
export function VisibilityChart({ series, domains, self }: { series: VisibilityPoint[]; domains: string[]; self: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.floor(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const n = series.length;
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;
  const max = Math.max(10, ...series.flatMap((p) => domains.map((d) => p.values[d] ?? 0)));
  const top = Math.min(100, Math.ceil(max / 10) * 10);
  const ticks = [0, top / 2, top];
  const xAt = (i: number) => M.left + (n < 2 ? innerW / 2 : (i * innerW) / (n - 1));
  const yAt = (v: number) => M.top + innerH - (v / top) * innerH;
  const color = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length];

  const labelCount = Math.min(n, width < 420 ? 3 : 6);
  const labelAt = [...new Set(Array.from({ length: labelCount }, (_, i) => (labelCount === 1 ? 0 : Math.round((i * (n - 1)) / (labelCount - 1)))))];
  const nearest = (clientX: number, rect: DOMRect) => Math.min(n - 1, Math.max(0, Math.round(((clientX - rect.left - M.left) / innerW) * (n - 1))));
  const tipX = hover === null ? 0 : xAt(hover);
  const point = hover === null ? null : series[hover];

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setHover((h) => Math.min(n - 1, Math.max(0, (h ?? n - 1) + (e.key === "ArrowRight" ? 1 : -1))));
  };

  return (
    <div ref={wrapRef} className="relative space-y-2">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Légende">
        {domains.map((d, i) => (
          <li key={d} className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 rounded-full" style={{ background: color(i), height: d === self ? 3 : 2 }} aria-hidden />
            <span className={d === self ? "font-medium text-foreground" : "text-muted-foreground"}>{d === self ? `${d} (ce site)` : d}</span>
          </li>
        ))}
      </ul>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        tabIndex={0}
        aria-label="Part de visibilité par semaine, du site et de ses principaux concurrents. Flèches gauche et droite pour parcourir les semaines."
        className="block touch-pan-y rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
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
          const path = series.map((p, j) => `${j ? "L" : "M"}${xAt(j).toFixed(1)} ${yAt(p.values[d] ?? 0).toFixed(1)}`).join(" ");
          return (
            <g key={d}>
              <path d={path} fill="none" stroke={color(i)} strokeWidth={d === self ? 2.5 : 2} strokeLinejoin="round" strokeLinecap="round" />
              {n === 1 && <circle cx={xAt(0)} cy={yAt(series[0].values[d] ?? 0)} r={4} fill={color(i)} />}
            </g>
          );
        })}

        {hover !== null && (
          <g pointerEvents="none">
            <line x1={tipX} x2={tipX} y1={M.top} y2={M.top + innerH} stroke="var(--muted-foreground)" strokeWidth={1} opacity={0.5} />
            {domains.map((d, i) => (
              <circle key={d} cx={tipX} cy={yAt(series[hover].values[d] ?? 0)} r={4} fill={color(i)} stroke="var(--card)" strokeWidth={2} />
            ))}
          </g>
        )}
      </svg>

      {point && hover !== null && (
        <div role="status" className="pointer-events-none absolute top-8 z-10 w-56 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg" style={tipX > width / 2 ? { right: width - tipX + 12 } : { left: tipX + 12 }}>
          <p className="mb-1 text-muted-foreground">
            Semaine du {TIP.format(new Date(`${point.week}T00:00:00Z`))} · {point.keywords} mot{point.keywords > 1 ? "s" : ""}-clé{point.keywords > 1 ? "s" : ""}
          </p>
          <ul className="space-y-0.5">
            {domains
              .map((d, i) => ({ d, i, v: point.values[d] ?? 0 }))
              .sort((a, b) => b.v - a.v)
              .map(({ d, i, v }) => (
                <li key={d} className="flex items-center gap-1.5">
                  <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: color(i) }} aria-hidden />
                  <span className={d === self ? "min-w-0 flex-1 truncate font-medium text-foreground" : "min-w-0 flex-1 truncate text-muted-foreground"}>{d}</span>
                  <span className="font-semibold tabular-nums text-foreground">{pct(v)}</span>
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
            {series.map((p) => (
              <tr key={p.week}>
                <th scope="row">{p.week}</th>
                {domains.map((d) => (
                  <td key={d}>{pct(p.values[d] ?? 0)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
