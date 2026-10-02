"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatCount, type SeriesPoint, type Unit } from "@/lib/analytics";

const HEIGHT = 240;
const M = { top: 12, right: 12, bottom: 26, left: 40 };
const PAGEVIEWS = "var(--chart-1)"; // la série mise en avant
const VISITORS = "var(--muted-foreground)"; // la série de contexte (« accent + gris »)

/** Pas d'axe « rond » (1, 2, 5 × 10ⁿ) : les graduations tombent sur des nombres entiers lisibles. */
function niceStep(max: number): number {
  const raw = Math.max(1, max) / 4;
  const exp = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((m) => m * exp >= raw) ?? 10) * exp;
}

// Les clés d'Umami sont « heure locale + Z » : on les lit en UTC pour ne PAS les décaler une seconde fois.
const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...opts });
const AXIS_DAY = fmt({ day: "numeric", month: "short" });
const AXIS_HOUR = fmt({ hour: "numeric" });
const TIP_DAY = fmt({ weekday: "long", day: "numeric", month: "long" });
const TIP_HOUR = fmt({ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const axisLabel = (x: string, unit: Unit) => (unit === "hour" ? AXIS_HOUR : AXIS_DAY).format(new Date(x));
const tipLabel = (x: string, unit: Unit) => (unit === "hour" ? TIP_HOUR : TIP_DAY).format(new Date(x));

export function TrafficChart({ series, unit, dimmed }: { series: SeriesPoint[]; unit: Unit; dimmed?: boolean }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.floor(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const n = series.length;
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;
  const peak = Math.max(0, ...series.map((p) => Math.max(p.pageviews, p.visitors)));
  const step = niceStep(peak);
  const top = Math.max(step * 4, Math.ceil(peak / step) * step);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);

  const xAt = (i: number) => M.left + (n < 2 ? innerW / 2 : (i * innerW) / (n - 1));
  const yAt = (v: number) => M.top + innerH - (v / top) * innerH;
  const line = (pick: (p: SeriesPoint) => number) => series.map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)} ${yAt(pick(p)).toFixed(1)}`).join(" ");
  const area = n > 1 ? `${line((p) => p.pageviews)} L${xAt(n - 1).toFixed(1)} ${yAt(0)} L${xAt(0).toFixed(1)} ${yAt(0)} Z` : "";

  // Peu de créneaux (≤ 8 : une semaine) : on les nomme tous, sinon quelques repères également espacés.
  const labelCount = n <= 8 ? n : Math.min(n, width < 480 ? 4 : 6);
  const labelAt = Array.from({ length: labelCount }, (_, i) => (labelCount === 1 ? 0 : Math.round((i * (n - 1)) / (labelCount - 1))));

  const nearest = (clientX: number, rect: DOMRect) => {
    const ratio = (clientX - rect.left - M.left) / innerW;
    return Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1))));
  };
  const onMove = (e: PointerEvent<SVGSVGElement>) => setHover(nearest(e.clientX, e.currentTarget.getBoundingClientRect()));
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setHover((h) => Math.min(n - 1, Math.max(0, (h ?? n - 1) + (e.key === "ArrowRight" ? 1 : -1))));
  };

  const point = hover === null ? null : series[hover];
  const tipX = hover === null ? 0 : xAt(hover);
  const tipOnLeft = tipX > width / 2;

  return (
    <div className={dimmed ? "opacity-60 transition-opacity" : "transition-opacity"}>
      <ul className="mb-2 flex gap-4 text-xs text-muted-foreground" aria-label="Légende">
        <li className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ background: PAGEVIEWS }} aria-hidden /> Pages vues
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ background: VISITORS }} aria-hidden /> Visiteurs
        </li>
      </ul>

      <div ref={wrapRef} className="relative">
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          tabIndex={0}
          aria-label={`Pages vues et visiteurs par ${unit === "hour" ? "heure" : "jour"}. Flèches gauche et droite pour parcourir les valeurs.`}
          className="block touch-pan-y rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover((h) => h ?? n - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={onKey}
        >
          {/* Quadrillage : fines lignes pleines, discrètes */}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={yAt(t)} y2={yAt(t)} stroke="var(--border)" strokeWidth={1} />
              <text x={M.left - 8} y={yAt(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatCount(t)}
              </text>
            </g>
          ))}
          {labelAt.map((i, k) => (
            <text key={i} x={xAt(i)} y={HEIGHT - 8} textAnchor={k === 0 ? "start" : k === labelAt.length - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
              {n > 0 ? axisLabel(series[i].x, unit) : ""}
            </text>
          ))}

          {n > 1 && <path d={area} fill={PAGEVIEWS} opacity={0.1} />}
          {n > 1 && <path d={line((p) => p.pageviews)} fill="none" stroke={PAGEVIEWS} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
          {n > 1 && <path d={line((p) => p.visitors)} fill="none" stroke={VISITORS} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}

          {point && hover !== null && (
            <g pointerEvents="none">
              <line x1={tipX} x2={tipX} y1={M.top} y2={M.top + innerH} stroke="var(--muted-foreground)" strokeWidth={1} opacity={0.5} />
              {/* Points de 8 px entourés d'un anneau de la couleur du fond, pour rester lisibles là où les courbes se croisent */}
              <circle cx={tipX} cy={yAt(point.pageviews)} r={4} fill={PAGEVIEWS} stroke="var(--card)" strokeWidth={2} />
              <circle cx={tipX} cy={yAt(point.visitors)} r={4} fill={VISITORS} stroke="var(--card)" strokeWidth={2} />
            </g>
          )}
        </svg>

        {point && (
          <div
            role="status"
            className="pointer-events-none absolute z-10 w-44 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg"
            style={{ top: M.top, ...(tipOnLeft ? { right: width - tipX + 12 } : { left: tipX + 12 }) }}
          >
            <p className="mb-1 text-muted-foreground first-letter:uppercase">{tipLabel(point.x, unit)}</p>
            <p className="flex items-center gap-2">
              <span className="h-0.5 w-3 rounded-full" style={{ background: PAGEVIEWS }} aria-hidden />
              <span className="font-semibold tabular-nums text-foreground">{formatCount(point.pageviews)}</span>
              <span className="text-muted-foreground">pages vues</span>
            </p>
            <p className="flex items-center gap-2">
              <span className="h-0.5 w-3 rounded-full" style={{ background: VISITORS }} aria-hidden />
              <span className="font-semibold tabular-nums text-foreground">{formatCount(point.visitors)}</span>
              <span className="text-muted-foreground">visiteurs</span>
            </p>
          </div>
        )}

        {peak === 0 && <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-sm text-muted-foreground">Aucune visite sur cette période.</p>}
      </div>

      {/* Les mêmes chiffres, en tableau, pour les lecteurs d'écran (le survol n'est jamais la seule voie d'accès aux valeurs). */}
      <div className="sr-only">
        <table>
          <caption>Pages vues et visiteurs par {unit === "hour" ? "heure" : "jour"}</caption>
          <thead>
            <tr>
              <th scope="col">Période</th>
              <th scope="col">Pages vues</th>
              <th scope="col">Visiteurs</th>
            </tr>
          </thead>
          <tbody>
            {series.map((p) => (
              <tr key={p.x}>
                <th scope="row">{tipLabel(p.x, unit)}</th>
                <td>{p.pageviews}</td>
                <td>{p.visitors}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
