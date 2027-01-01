"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { TrendSeries } from "@/lib/seo/types";
import { cn } from "@/lib/utils";
import { allIntegers, alignPrevious, areaPath, axisMargin, linePath, nearestIndex, niceScale, placeMarkers, seriesExtent, tickCountForWidth, tickIndices, type ChartMarker, type XY } from "./chart-math";
import { relativeChange } from "./delta";
import { DeltaBadge } from "./delta-badge";
import { DASH, formatCount, formatLongDate, formatShortDate } from "./format";
import { CORRELATION_NOTICE } from "@/lib/seo/annotations/types";

const M = { top: 12, right: 12, bottom: 26 };
import { SEO_CHART_VARS, seoChartColor } from "./palette";
const MAX_SERIES = 4;

/** Une série prête à tracer : valeurs courantes et précédentes alignées sur l'axe des dates commun. */
interface Prepared {
  id: string;
  label: string;
  color: string;
  values: Array<number | null>;
  previous: Array<number | null> | null;
  previousDates: Array<string | null>;
}

/**
 * Courbes de tendance multi-séries (jusqu'à 4), avec comparaison pointillée à la période précédente,
 * infobulle (souris, toucher, flèches du clavier), légende cliquable et tableau pour lecteurs d'écran.
 */
export function TrendChart({
  series,
  formatValue = (v) => formatCount(v),
  height = 260,
  showPrevious = true,
  invertY = false,
  emptyLabel = "Aucune donnée sur cette période.",
  dimmed,
  markers,
  markerSnapDays,
  stepLabel = "par jour",
  className,
}: {
  series: TrendSeries[];
  formatValue?: (v: number) => string;
  height?: number;
  showPrevious?: boolean;
  invertY?: boolean;
  emptyLabel?: string;
  dimmed?: boolean;
  /** Repères de réalisation (traits verticaux discrets) ; ceux hors de la fenêtre affichée sont ignorés. */
  markers?: ChartMarker[];
  /** Courbe à pas de plusieurs jours (hebdomadaire : 6) : un repère est rattaché au point précédent s'il tombe dans ces jours. */
  markerSnapDays?: number;
  /** Pas des points, lu par les lecteurs d'écran (« par jour » par défaut ; « par mois » pour un relevé mensuel). */
  stepLabel?: string;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hoverRaw, setHover] = useState<number | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.floor(entry.contentRect.width))));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Axe des dates commun (union triée) ; chaque série est ramenée dessus, la période précédente l'est par rang.
  const { dates, prepared } = useMemo(() => {
    const used = series.slice(0, MAX_SERIES);
    const dateSet = new Set<string>();
    for (const s of used) for (const p of s.points) dateSet.add(p.date);
    const dates = [...dateSet].sort();
    const prepared: Prepared[] = used.map((s, i) => {
      const byDate = new Map(s.points.map((p) => [p.date, p.value] as const));
      const values = dates.map((d) => {
        const v = byDate.get(d);
        return typeof v === "number" && Number.isFinite(v) ? v : null;
      });
      // Rang = position du point dans la série elle-même, pas dans l'axe commun.
      const rank = s.points.map((p) => p.date);
      const prevAligned = s.previous ? alignPrevious(s.previous, rank.length) : null;
      const previous = prevAligned ? dates.map(() => null as number | null) : null;
      const previousDates = dates.map(() => null as string | null);
      if (prevAligned && previous)
        rank.forEach((d, r) => {
          const idx = dates.indexOf(d);
          const pv = prevAligned[r];
          if (idx >= 0 && pv && Number.isFinite(pv.value)) {
            previous[idx] = pv.value;
            previousDates[idx] = pv.date;
          }
        });
      return { id: s.id, label: s.label, color: s.color ?? seoChartColor(i), values, previous, previousDates };
    });
    return { dates, prepared };
  }, [series]);

  const placed = useMemo(() => placeMarkers(dates, markers ?? [], { snapWindowDays: markerSnapDays }), [dates, markers, markerSnapDays]);
  const placedByIndex = useMemo(() => new Map(placed.map((p) => [p.index, p.labels] as const)), [placed]);
  const n = dates.length;
  const hover = hoverRaw !== null && hoverRaw < n ? hoverRaw : null;
  const visible = prepared.filter((s) => !hidden.has(s.id));
  const withPrevious = showPrevious !== false;

  const innerH = height - M.top - M.bottom;
  const ext = seriesExtent(visible.flatMap((s) => (withPrevious && s.previous ? [s.values, s.previous] : [s.values])));
  const hasData = ext !== null;
  // Comptes (valeurs entières) et petit maximum : graduations entières (0, 1, 2, 3), jamais 0,5 ni 1,5.
  const integerAxis = !invertY && (ext?.max ?? 1) < 4 && allIntegers(visible.flatMap((s) => (withPrevious && s.previous ? [...s.values, ...s.previous] : s.values)));
  const scale = niceScale(ext?.min ?? 0, ext?.max ?? 1, 4, { includeZero: !invertY, integer: integerAxis });
  // La marge gauche suit la graduation la plus large, pour qu'aucune ne soit coupée.
  const left = axisMargin(ext === null ? [] : scale.ticks.map((t) => formatValue(t)));
  const innerW = width - left - M.right;
  const xAt = (i: number) => left + (n < 2 ? innerW / 2 : (i * innerW) / (n - 1));
  const yAt = (v: number) => {
    const t = (v - scale.min) / (scale.max - scale.min || 1);
    return M.top + (invertY ? t : 1 - t) * innerH;
  };
  const toXY = (vals: Array<number | null>): XY[] => vals.map((v, i) => ({ x: xAt(i), y: v === null ? null : yAt(v) }));
  const baseY = M.top + innerH;

  const labelAt = tickIndices(n, tickCountForWidth(innerW));

  const move = (e: PointerEvent<SVGSVGElement>) => {
    if (n === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setHover(nearestIndex(e.clientX - rect.left - left, innerW, n));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (n === 0) return;
    if (e.key === "Escape") return setHover(null);
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "Home" ? -Infinity : e.key === "End" ? Infinity : 0;
    if (!step) return;
    e.preventDefault();
    setHover((h) => Math.min(n - 1, Math.max(0, Number.isFinite(step) ? (h ?? n - 1) + step : step < 0 ? 0 : n - 1)));
  };

  const toggle = (id: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (prepared.length - next.size > 1) next.add(id); // on garde toujours au moins une courbe affichée
      return next;
    });

  const tipX = hover === null ? 0 : xAt(hover);
  const tipW = Math.min(224, width - 8);
  const tipLeft = Math.min(width - tipW - 4, Math.max(4, tipX > width / 2 ? tipX - 12 - tipW : tipX + 12));
  const noData = n === 0 || !hasData;

  return (
    <div className={cn(SEO_CHART_VARS, "transition-opacity", dimmed && "opacity-60", className)}>
      {prepared.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-x-1 gap-y-1 text-xs" aria-label="Légende (cliquer pour masquer ou afficher une courbe)">
          {prepared.map((s) => {
            const off = hidden.has(s.id);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  aria-pressed={!off}
                  onClick={() => toggle(s.id)}
                  className={cn(
                    "flex min-h-8 items-center gap-1.5 rounded-md px-2 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                    off ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  <span className="h-0.5 w-4 rounded-full" style={{ background: off ? "var(--border-strong)" : s.color }} aria-hidden />
                  <span className={cn(off && "line-through")}>{s.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div ref={wrapRef} className="relative">
        <svg
          width={width}
          height={height}
          role="img"
          tabIndex={noData ? -1 : 0}
          aria-label={`${prepared.map((s) => s.label).join(", ") || "Tendance"} ${stepLabel}. Flèches gauche et droite pour parcourir les valeurs, Début et Fin pour aller aux extrémités.`}
          className="block max-w-full touch-pan-y rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerMove={move}
          onPointerDown={move}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover((h) => h ?? (n > 0 ? n - 1 : null))}
          onBlur={() => setHover(null)}
          onKeyDown={onKey}
        >
          {/* Quadrillage discret et axe Y à valeurs rondes */}
          {(noData ? [] : scale.ticks).map((t) => (
            <g key={t}>
              <line x1={left} x2={width - M.right} y1={yAt(t)} y2={yAt(t)} stroke="var(--border)" strokeWidth={1} />
              <text x={left - 8} y={yAt(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatValue(t)}
              </text>
            </g>
          ))}
          {!noData && <line x1={left} x2={width - M.right} y1={baseY} y2={baseY} stroke="var(--border-strong)" strokeWidth={1} />}
          {labelAt.map((i, k) => (
            <text
              key={i}
              x={xAt(i)}
              y={height - 8}
              textAnchor={k === 0 ? "start" : k === labelAt.length - 1 ? "end" : "middle"}
              className="fill-muted-foreground text-[11px]"
            >
              {formatShortDate(dates[i])}
            </text>
          ))}

          {!noData && placed.length > 0 && (
            <g aria-hidden pointerEvents="none">
              {placed.map((p) => (
                <g key={p.index}>
                  <line x1={xAt(p.index)} x2={xAt(p.index)} y1={M.top} y2={baseY} stroke="var(--muted-foreground)" strokeOpacity={0.45} strokeWidth={1} strokeDasharray="2 3" />
                  <path
                    d={`M${xAt(p.index).toFixed(1)} ${baseY - 4} L${(xAt(p.index) + 4).toFixed(1)} ${baseY} L${xAt(p.index).toFixed(1)} ${baseY + 4} L${(xAt(p.index) - 4).toFixed(1)} ${baseY} Z`}
                    fill="var(--muted-foreground)"
                    fillOpacity={0.7}
                  />
                </g>
              ))}
            </g>
          )}
          {!noData && withPrevious &&
            visible.map(
              (s) =>
                s.previous && (
                  <path key={`${s.id}-prev`} d={linePath(toXY(s.previous))} fill="none" stroke={s.color} strokeOpacity={0.6} strokeWidth={1.5} strokeDasharray="4 4" strokeLinecap="round" strokeLinejoin="round" />
                ),
            )}
          {!noData && visible.length === 1 && n > 1 && <path d={areaPath(toXY(visible[0].values), baseY)} fill={visible[0].color} opacity={0.08} />}
          {!noData &&
            visible.map((s) => <path key={s.id} d={linePath(toXY(s.values))} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}

          {hover !== null && !noData && (
            <g pointerEvents="none">
              <line x1={tipX} x2={tipX} y1={M.top} y2={baseY} stroke="var(--muted-foreground)" strokeWidth={1} opacity={0.5} />
              {visible.map((s) => {
                const v = s.values[hover];
                return v === null ? null : <circle key={s.id} cx={tipX} cy={yAt(v)} r={4} fill={s.color} stroke="var(--card)" strokeWidth={2} />;
              })}
            </g>
          )}
        </svg>

        {hover !== null && !noData && (
          <div
            aria-hidden
            className="pointer-events-none absolute z-10 rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground tabular-nums shadow-lg"
            style={{ top: M.top, width: tipW, left: tipLeft }}
          >
            <p className="mb-1.5 text-muted-foreground first-letter:uppercase">{formatLongDate(dates[hover])}</p>
            <ul className="space-y-1.5">
              {visible.map((s) => {
                const v = s.values[hover];
                const pv = s.previous ? s.previous[hover] : null;
                const showCompare = withPrevious && pv !== null;
                return (
                  <li key={s.id}>
                    <p className="flex items-center gap-2">
                      <span className="h-0.5 w-3 shrink-0 rounded-full" style={{ background: s.color }} aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.label}</span>
                      <span className="font-semibold tabular-nums text-foreground">{v === null ? DASH : formatValue(v)}</span>
                    </p>
                    {showCompare && (
                      <p className="mt-0.5 flex items-center gap-2 pl-5 text-muted-foreground">
                        <span className="min-w-0 flex-1 truncate">
                          {s.previousDates[hover] ? formatShortDate(s.previousDates[hover] as string) : "Période préc."}
                          {" : "}
                          <span className="tabular-nums">{formatValue(pv)}</span>
                        </span>
                        <DeltaBadge change={v === null ? null : relativeChange(v, pv)} invert={invertY} className="px-1 py-0" />
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            {(placedByIndex.get(hover)?.length ?? 0) > 0 && (
              <div className="mt-2 border-t border-border pt-1.5">
                <p className="mb-1 font-medium text-foreground">Événements</p>
                <ul className="space-y-1">
                  {(placedByIndex.get(hover) ?? []).map((label, k) => (
                    <li key={k} className="flex items-center gap-2" title={label}>
                      <span className="size-1.5 shrink-0 rotate-45 bg-muted-foreground" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {noData && <p className="pointer-events-none absolute inset-x-0 top-1/3 px-4 text-center text-sm text-muted-foreground">{emptyLabel}</p>}
      </div>

      {!noData && placed.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{CORRELATION_NOTICE}</p>}

      {/* Les mêmes chiffres, en tableau, pour les lecteurs d'écran (le survol n'est jamais la seule voie d'accès aux valeurs). */}
      {!noData && (
        <div className="sr-only">
          <table>
            <caption>{`${prepared.map((s) => s.label).join(", ")} ${stepLabel}`}</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                {prepared.map((s) => (
                  <th key={s.id} scope="col">
                    {s.label}
                  </th>
                ))}
                {withPrevious &&
                  prepared
                    .filter((s) => s.previous)
                    .map((s) => (
                      <th key={`${s.id}-p`} scope="col">
                        {s.label} (période précédente)
                      </th>
                    ))}
                {placed.length > 0 && <th scope="col">Réalisations</th>}
              </tr>
            </thead>
            <tbody>
              {dates.map((d, i) => (
                <tr key={d}>
                  <th scope="row">{formatLongDate(d)}</th>
                  {prepared.map((s) => (
                    <td key={s.id}>{s.values[i] === null ? DASH : formatValue(s.values[i] as number)}</td>
                  ))}
                  {withPrevious &&
                    prepared
                      .filter((s) => s.previous)
                      .map((s) => (
                        <td key={`${s.id}-p`}>{s.previous?.[i] == null ? DASH : formatValue(s.previous[i] as number)}</td>
                      ))}
                  {placed.length > 0 && <td>{placedByIndex.get(i)?.join(" ; ") ?? DASH}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
