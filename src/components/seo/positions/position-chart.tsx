"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { SEO_CHART_VARS, seoChartColor } from "@/components/seo/ui/palette";
import { cn } from "@/lib/utils";
import { plotValue, positionScale, positionTickLabel, rankLabel, type PositionPoint } from "./logic";

const HEIGHT = 170;
const M = { top: 10, right: 14, bottom: 26, left: 36 };
const COLOR = seoChartColor(0);

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { ...opts });
const AXIS = fmt({ day: "numeric", month: "short" });
const TIP = fmt({ weekday: "long", day: "numeric", month: "long" });

/**
 * Place du site pour UN mot-clé, relevé après relevé. 1 = tout en haut : l'axe est inversé (monter = gagner des places).
 * Un relevé où le site n'est pas en 1re page est posé sur la ligne « 10+ » (point creux) : la courbe ne saute pas.
 * Les relevés sont espacés régulièrement (un par semaine environ), les dates figurent sur l'axe et dans l'infobulle.
 */
export function PositionChart({ points }: { points: PositionPoint[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(300);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const n = points.length;
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;
  const { top, bottom, ticks } = positionScale(points);
  const xAt = (i: number) => M.left + (n < 2 ? innerW / 2 : (i * innerW) / (n - 1));
  const yAt = (v: number) => M.top + ((v - top) / (bottom - top)) * innerH; // inversé : petite position = en haut

  const path = points.map((p, i) => `${i ? "L" : "M"}${xAt(i).toFixed(1)} ${yAt(plotValue(p)).toFixed(1)}`).join(" ");
  const labelCount = Math.min(n, width < 420 ? 3 : 5);
  const labelAt = [...new Set(Array.from({ length: labelCount }, (_, i) => (labelCount === 1 ? 0 : Math.round((i * (n - 1)) / (labelCount - 1)))))];
  const nearest = (clientX: number, rect: DOMRect) => Math.min(n - 1, Math.max(0, Math.round(((clientX - rect.left - M.left) / innerW) * (n - 1))));
  const tipX = hover === null ? 0 : xAt(hover);
  const hovered = hover === null ? null : points[hover];

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "Escape") return setHover(null);
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    setHover((h) => (e.key === "Home" ? 0 : e.key === "End" ? n - 1 : Math.min(n - 1, Math.max(0, (h ?? n - 1) + (e.key === "ArrowRight" ? 1 : -1)))));
  };

  if (n === 0) return null;

  return (
    <div ref={wrapRef} className={cn(SEO_CHART_VARS, "relative min-w-0 max-w-full")}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        tabIndex={0}
        aria-label="Place du site dans Google pour ce mot-clé, relevé après relevé (1 = tout en haut). Flèches gauche et droite pour parcourir les relevés ; le tableau qui suit donne les mêmes valeurs."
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
              {positionTickLabel(t)}
            </text>
          </g>
        ))}
        {labelAt.map((i, k) => (
          <text key={i} x={xAt(i)} y={HEIGHT - 7} textAnchor={labelAt.length === 1 ? "middle" : k === 0 ? "start" : k === labelAt.length - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
            {AXIS.format(new Date(points[i].checkedAt))}
          </text>
        ))}

        <path d={path} fill="none" stroke={COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle key={p.checkedAt} cx={xAt(i)} cy={yAt(plotValue(p))} r={3.5} fill={p.position === null ? "var(--card)" : COLOR} stroke={COLOR} strokeWidth={2} />
        ))}

        {hover !== null && (
          <g pointerEvents="none">
            <line x1={tipX} x2={tipX} y1={M.top} y2={M.top + innerH} stroke="var(--muted-foreground)" strokeWidth={1} opacity={0.5} />
            {hovered && <circle cx={tipX} cy={yAt(plotValue(hovered))} r={5} fill={hovered.position === null ? "var(--card)" : COLOR} stroke={COLOR} strokeWidth={2.5} />}
          </g>
        )}
      </svg>

      {hovered && hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-2 z-10 w-48 max-w-[70%] rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg"
          style={tipX > width / 2 ? { right: width - tipX + 12 } : { left: tipX + 12 }}
        >
          <p className="mb-1 text-muted-foreground first-letter:uppercase">Relevé du {TIP.format(new Date(hovered.checkedAt))}</p>
          <p>
            {hovered.position ? (
              <>
                <span className="font-semibold tabular-nums text-foreground">{rankLabel(hovered.position)}</span> <span className="text-muted-foreground">place du site</span>
              </>
            ) : (
              <span className="text-muted-foreground">Le site n&apos;est pas dans la 1re page.</span>
            )}
          </p>
        </div>
      )}

      <div className="sr-only">
        <table>
          <caption>Place du site pour ce mot-clé, par relevé</caption>
          <thead>
            <tr>
              <th scope="col">Relevé</th>
              <th scope="col">Place</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.checkedAt}>
                <th scope="row">{p.checkedAt.slice(0, 10)}</th>
                <td>{p.position ? rankLabel(p.position) : "hors de la 1re page"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
