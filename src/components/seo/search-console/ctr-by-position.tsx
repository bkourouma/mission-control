"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { niceScale } from "@/components/seo/ui/chart-math";
import { formatCount, formatPercent } from "@/components/seo/ui/format";
import { SEO_CHART_VARS, seoChartColor } from "@/components/seo/ui/palette";
import type { GscCtrPoint } from "@/lib/seo/gsc-queries-types";
import { cn } from "@/lib/utils";
import { CTR_POSITIONS, denseCtrPoints, positionLabel } from "./logic";

const M = { top: 10, right: 8, bottom: 26, left: 44 };
const HEIGHT = 220;

/** Colonnes « CTR par position de 1 à 20 et plus », survol, toucher et clavier ; mêmes chiffres en tableau pour lecteurs d'écran. */
export function CtrByPosition({ points }: { points: GscCtrPoint[] }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const data = useMemo(() => denseCtrPoints(points), [points]);
  const maxCtr = Math.max(0, ...data.map((p) => p.ctr));
  const scale = niceScale(0, maxCtr, 4, { includeZero: true });
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;
  const slot = innerW / CTR_POSITIONS;
  const barW = Math.max(4, slot * 0.7);
  const yAt = (v: number) => M.top + (1 - (v - scale.min) / (scale.max - scale.min || 1)) * innerH;
  const noData = data.every((p) => p.impressions === 0);
  const labelEvery = slot < 20 ? 5 : 1;

  const move = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left - M.left) / slot);
    setActive(i >= 0 && i < CTR_POSITIONS ? i : null);
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "Escape") return setActive(null);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "Home" ? -Infinity : e.key === "End" ? Infinity : 0;
    if (!step) return;
    e.preventDefault();
    setActive((a) => Math.min(CTR_POSITIONS - 1, Math.max(0, Number.isFinite(step) ? (a ?? 0) + step : step < 0 ? 0 : CTR_POSITIONS - 1)));
  };

  const current = active !== null ? data[active] : null;

  return (
    <div className={cn(SEO_CHART_VARS, "min-w-0")}>
      <div ref={wrapRef} className="relative">
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          tabIndex={noData ? -1 : 0}
          aria-label="CTR moyen selon la position dans Google, de la position 1 à 20 et plus. Flèches gauche et droite pour parcourir les positions."
          className="block max-w-full touch-pan-y rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          onPointerMove={move}
          onPointerDown={move}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive((a) => a ?? 0)}
          onBlur={() => setActive(null)}
          onKeyDown={onKey}
        >
          {scale.ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={yAt(t)} y2={yAt(t)} stroke="var(--border)" strokeWidth={1} />
              <text x={M.left - 8} y={yAt(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatPercent(t, scale.step < 0.01 ? 1 : 0)}
              </text>
            </g>
          ))}
          {data.map((p, i) => {
            const x = M.left + i * slot + (slot - barW) / 2;
            const y = yAt(p.ctr);
            const on = active === i;
            return (
              <g key={p.position}>
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={Math.max(0, M.top + innerH - y)}
                  rx={2}
                  fill={seoChartColor(p.position === 1 ? 2 : 0)}
                  opacity={active === null || on ? 1 : 0.55}
                />
                {(p.position === 1 || p.position === CTR_POSITIONS || p.position % labelEvery === 0) && (
                  <text x={x + barW / 2} y={HEIGHT - 8} textAnchor="middle" className={cn("text-[11px]", on ? "fill-foreground font-medium" : "fill-muted-foreground")}>
                    {p.position === CTR_POSITIONS ? "20+" : p.position}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {noData && <p className="pointer-events-none absolute inset-x-0 top-1/3 px-4 text-center text-sm text-muted-foreground">Pas assez de données sur cette période.</p>}
      </div>

      <p role="status" aria-live="polite" className="mt-1 min-h-10 text-xs text-muted-foreground">
        {current ? (
          <>
            <span className="font-medium text-foreground">Position {positionLabel(current.position)}</span>
            {" : CTR "}
            <span className="tabular-nums text-foreground">{formatPercent(current.ctr, 1)}</span>
            {" · "}
            <span className="tabular-nums">{formatCount(current.impressions)} impressions</span>
            {" · "}
            <span className="tabular-nums">{formatCount(current.clicks)} clics</span>
          </>
        ) : (
          "Survolez, touchez une colonne ou utilisez les flèches du clavier pour lire les valeurs."
        )}
      </p>

      {!noData && (
        <div className="sr-only">
          <table>
            <caption>CTR par position</caption>
            <thead>
              <tr>
                <th scope="col">Position</th>
                <th scope="col">CTR</th>
                <th scope="col">Impressions</th>
                <th scope="col">Clics</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.position}>
                  <th scope="row">{positionLabel(p.position)}</th>
                  <td>{formatPercent(p.ctr, 1)}</td>
                  <td>{formatCount(p.impressions)}</td>
                  <td>{formatCount(p.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
