"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatCount } from "@/lib/analytics";
import { formatPosition, type KeywordPoint } from "@/lib/search";

const HEIGHT = 190;
const M = { top: 10, right: 12, bottom: 24, left: 36 };
const COLOR = "var(--chart-1)";

const DAY_MS = 86_400_000;
const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...opts });
const AXIS = fmt({ day: "numeric", month: "short" });
const TIP = fmt({ weekday: "long", day: "numeric", month: "long" });

/** Toutes les journées de la période (AAAA-MM-JJ), pour que les jours sans affichage restent des trous visibles. */
function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/**
 * Position d'UN mot-clé jour après jour. 1 = tout en haut : l'axe est inversé (monter sur le graphique = gagner des places).
 * Un jour où Google n'a affiché le mot-clé à personne n'a pas de position : la ligne s'interrompt au lieu de relier à travers le vide.
 */
export function PositionChart({ points, start, end }: { points: KeywordPoint[]; start: string; end: string }) {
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

  const days = daysBetween(start, end);
  const byDay = new Map(points.map((p) => [p.date, p]));
  const n = days.length;
  const innerW = width - M.left - M.right;
  const innerH = HEIGHT - M.top - M.bottom;

  const positions = points.map((p) => p.position);
  const lo = Math.max(1, Math.floor(Math.min(...positions, 10)) - 1);
  const hi = Math.max(lo + 2, Math.ceil(Math.max(...positions, 1)) + 1);
  const step = Math.max(1, Math.ceil((hi - lo) / 4));
  const ticks: number[] = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  const bottom = ticks[ticks.length - 1];

  const xAt = (i: number) => M.left + (n < 2 ? innerW / 2 : (i * innerW) / (n - 1));
  const yAt = (pos: number) => M.top + ((pos - lo) / (bottom - lo)) * innerH; // inversé : petite position = en haut

  let path = "";
  days.forEach((d, i) => {
    const p = byDay.get(d);
    if (!p) return;
    path += `${byDay.has(days[i - 1]) ? "L" : "M"}${xAt(i).toFixed(1)} ${yAt(p.position).toFixed(1)} `;
  });

  const labelCount = Math.min(n, width < 420 ? 3 : 5);
  const labelAt = Array.from({ length: labelCount }, (_, i) => (labelCount === 1 ? 0 : Math.round((i * (n - 1)) / (labelCount - 1))));

  const nearest = (clientX: number, rect: DOMRect) => Math.min(n - 1, Math.max(0, Math.round(((clientX - rect.left - M.left) / innerW) * (n - 1))));
  const hovered = hover === null ? null : byDay.get(days[hover]) ?? null;
  const tipX = hover === null ? 0 : xAt(hover);

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setHover((h) => Math.min(n - 1, Math.max(0, (h ?? n - 1) + (e.key === "ArrowRight" ? 1 : -1))));
  };

  return (
    <div ref={wrapRef} className="relative">
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        tabIndex={0}
        aria-label="Position du mot-clé jour par jour (1 = tout en haut). Flèches gauche et droite pour parcourir les jours."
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
              {t}
            </text>
          </g>
        ))}
        {labelAt.map((i, k) => (
          <text key={i} x={xAt(i)} y={HEIGHT - 7} textAnchor={k === 0 ? "start" : k === labelAt.length - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
            {AXIS.format(new Date(`${days[i]}T00:00:00Z`))}
          </text>
        ))}

        <path d={path} fill="none" stroke={COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {/* Un jour isolé (sans voisin) n'a pas de segment : on le marque d'un point pour qu'il ne disparaisse pas. */}
        {days.map((d, i) => {
          const p = byDay.get(d);
          if (!p || byDay.has(days[i - 1]) || byDay.has(days[i + 1])) return null;
          return <circle key={d} cx={xAt(i)} cy={yAt(p.position)} r={3} fill={COLOR} />;
        })}

        {hover !== null && (
          <g pointerEvents="none">
            <line x1={tipX} x2={tipX} y1={M.top} y2={M.top + innerH} stroke="var(--muted-foreground)" strokeWidth={1} opacity={0.5} />
            {hovered && <circle cx={tipX} cy={yAt(hovered.position)} r={4} fill={COLOR} stroke="var(--card)" strokeWidth={2} />}
          </g>
        )}
      </svg>

      {hover !== null && (
        <div
          role="status"
          className="pointer-events-none absolute top-2 z-10 w-48 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg"
          style={tipX > width / 2 ? { right: width - tipX + 12 } : { left: tipX + 12 }}
        >
          <p className="mb-1 text-muted-foreground first-letter:uppercase">{TIP.format(new Date(`${days[hover]}T00:00:00Z`))}</p>
          {hovered ? (
            <>
              <p>
                <span className="font-semibold tabular-nums text-foreground">{formatPosition(hovered.position)}</span> <span className="text-muted-foreground">position moyenne</span>
              </p>
              <p>
                <span className="font-semibold tabular-nums text-foreground">{formatCount(hovered.clicks)}</span> <span className="text-muted-foreground">clics</span> ·{" "}
                <span className="font-semibold tabular-nums text-foreground">{formatCount(hovered.impressions)}</span> <span className="text-muted-foreground">affichages</span>
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">Pas affiché dans Google ce jour-là.</p>
          )}
        </div>
      )}

      <div className="sr-only">
        <table>
          <caption>Position du mot-clé par jour</caption>
          <thead>
            <tr>
              <th scope="col">Jour</th>
              <th scope="col">Position</th>
              <th scope="col">Clics</th>
              <th scope="col">Impressions</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date}>
                <th scope="row">{p.date}</th>
                <td>{formatPosition(p.position)}</td>
                <td>{p.clicks}</td>
                <td>{p.impressions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
