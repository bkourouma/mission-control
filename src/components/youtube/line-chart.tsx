"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

/**
 * Courbe commune des pages YouTube (même dessin que la fréquentation des sites) : UNE échelle, une série mise en avant
 * (couleur d'accent) et, au besoin, une série de comparaison en gris (« la normale »). Survol + clavier + tableau caché
 * pour les lecteurs d'écran. Les repères (`markers`) signalent des points remarquables (décrochages de rétention…).
 */

export interface ChartPoint {
  /** Libellé complet (info-bulle et tableau). */
  label: string;
  /** Libellé court de l'axe horizontal. */
  axis: string;
  value: number | null;
  compare?: number | null;
}

const HEIGHT = 220;
const M = { top: 12, right: 12, bottom: 26, left: 48 };
const MAIN = "var(--chart-1)";
const CONTEXT = "var(--muted-foreground)";

function niceStep(max: number): number {
  const raw = Math.max(1e-9, max) / 4;
  const exp = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((m) => m * exp >= raw) ?? 10) * exp;
}

export function LineChart({
  points,
  format,
  valueLabel,
  compareLabel,
  markers = [],
  max,
  emptyText = "Pas encore de données sur cette période.",
  caption,
}: {
  points: ChartPoint[];
  format: (v: number) => string;
  valueLabel: string;
  compareLabel?: string;
  markers?: { index: number; label: string }[];
  /** Haut de l'échelle imposé (ex. 1 pour une part du public) ; sinon calculé. */
  max?: number;
  emptyText?: string;
  caption: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    // Mesure immédiate (l'observateur ne se déclenche qu'au prochain rendu de la page, parfois tard sur mobile).
    if (el.clientWidth) setWidth(Math.max(260, el.clientWidth));
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.floor(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const n = points.length;
  const hasCompare = points.some((p) => p.compare !== undefined && p.compare !== null);
  const values = points.flatMap((p) => [p.value ?? 0, p.compare ?? 0]);
  const peak = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const step = niceStep(Math.max(max ?? 0, peak - low));
  const top = max ?? Math.max(step * 4, Math.ceil(peak / step) * step);
  const bottom = low < 0 ? Math.floor(low / step) * step : 0;
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step);

  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;
  const xAt = (i: number) => M.left + (n < 2 ? innerW / 2 : (i * innerW) / (n - 1));
  const yAt = (v: number) => M.top + innerH - ((v - bottom) / Math.max(1e-9, top - bottom)) * innerH;

  /** Tracé en segments : un trou (null) coupe la ligne au lieu de la faire plonger à zéro. */
  const path = (pick: (p: ChartPoint) => number | null | undefined) => {
    let d = "";
    let pen = false;
    points.forEach((p, i) => {
      const v = pick(p);
      if (v === null || v === undefined) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${xAt(i).toFixed(1)} ${yAt(v).toFixed(1)} `;
      pen = true;
    });
    return d;
  };

  const labelCount = n <= 8 ? n : Math.min(n, width < 480 ? 4 : 6);
  const labelAt = Array.from({ length: labelCount }, (_, i) => (labelCount === 1 ? 0 : Math.round((i * (n - 1)) / (labelCount - 1))));

  const nearest = (clientX: number, rect: DOMRect) => Math.min(n - 1, Math.max(0, Math.round(((clientX - rect.left - M.left) / innerW) * (n - 1))));
  const onMove = (e: PointerEvent<SVGSVGElement>) => setHover(nearest(e.clientX, e.currentTarget.getBoundingClientRect()));
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setHover((h) => Math.min(n - 1, Math.max(0, (h ?? n - 1) + (e.key === "ArrowRight" ? 1 : -1))));
  };

  const point = hover === null ? null : points[hover];
  const tipX = hover === null ? 0 : xAt(hover);
  const empty = !points.some((p) => p.value !== null && p.value !== 0) && !hasCompare;

  return (
    <div>
      {hasCompare && (
        <ul className="mb-2 flex flex-wrap gap-4 text-xs text-muted-foreground" aria-label="Légende">
          <li className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full" style={{ background: MAIN }} aria-hidden /> {valueLabel}
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full border-t-2 border-dashed" style={{ borderColor: CONTEXT }} aria-hidden /> {compareLabel}
          </li>
        </ul>
      )}
      <div ref={wrapRef} className="relative overflow-hidden">
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          tabIndex={0}
          aria-label={`${caption}. Flèches gauche et droite pour parcourir les valeurs.`}
          className="block touch-pan-y rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover((h) => h ?? n - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={onKey}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={yAt(t)} y2={yAt(t)} stroke="var(--border)" strokeWidth={1} />
              <text x={M.left - 8} y={yAt(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {format(t)}
              </text>
            </g>
          ))}
          {labelAt.map((i, k) => (
            <text key={i} x={xAt(i)} y={HEIGHT - 8} textAnchor={k === 0 ? "start" : k === labelAt.length - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
              {points[i]?.axis ?? ""}
            </text>
          ))}

          {markers.map((m) => (
            <line key={m.index} x1={xAt(m.index)} x2={xAt(m.index)} y1={M.top} y2={M.top + innerH} stroke="var(--high)" strokeWidth={1.5} strokeDasharray="3 3" />
          ))}
          {hasCompare && <path d={path((p) => p.compare)} fill="none" stroke={CONTEXT} strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" />}
          <path d={path((p) => p.value)} fill="none" stroke={MAIN} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

          {point && hover !== null && (
            <g pointerEvents="none">
              <line x1={tipX} x2={tipX} y1={M.top} y2={M.top + innerH} stroke="var(--muted-foreground)" strokeWidth={1} opacity={0.5} />
              {point.value !== null && <circle cx={tipX} cy={yAt(point.value)} r={4} fill={MAIN} stroke="var(--card)" strokeWidth={2} />}
              {point.compare !== null && point.compare !== undefined && <circle cx={tipX} cy={yAt(point.compare)} r={4} fill={CONTEXT} stroke="var(--card)" strokeWidth={2} />}
            </g>
          )}
        </svg>

        {point && (
          <div
            role="status"
            className="pointer-events-none absolute z-10 w-48 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg"
            style={{ top: M.top, ...(tipX > width / 2 ? { right: width - tipX + 12 } : { left: tipX + 12 }) }}
          >
            <p className="mb-1 text-muted-foreground first-letter:uppercase">{point.label}</p>
            <p className="flex items-center gap-2">
              <span className="h-0.5 w-3 rounded-full" style={{ background: MAIN }} aria-hidden />
              <span className="font-semibold tabular-nums text-foreground">{point.value === null ? "—" : format(point.value)}</span>
              <span className="text-muted-foreground">{valueLabel}</span>
            </p>
            {hasCompare && (
              <p className="flex items-center gap-2">
                <span className="h-0.5 w-3 rounded-full" style={{ background: CONTEXT }} aria-hidden />
                <span className="font-semibold tabular-nums text-foreground">{point.compare === null || point.compare === undefined ? "—" : format(point.compare)}</span>
                <span className="text-muted-foreground">{compareLabel}</span>
              </p>
            )}
            {markers.find((m) => m.index === hover) && <p className="mt-1 text-high">{markers.find((m) => m.index === hover)?.label}</p>}
          </div>
        )}

        {empty && <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-sm text-muted-foreground">{emptyText}</p>}
      </div>

      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Moment</th>
              <th scope="col">{valueLabel}</th>
              {hasCompare && <th scope="col">{compareLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {points.map((p, i) => (
              <tr key={i}>
                <th scope="row">{p.label}</th>
                <td>{p.value === null ? "—" : format(p.value)}</td>
                {hasCompare && <td>{p.compare === null || p.compare === undefined ? "—" : format(p.compare)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
