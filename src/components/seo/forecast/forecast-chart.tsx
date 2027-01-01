"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { areaPath, linePath, niceScale, tickIndices, type XY } from "@/components/seo/ui/chart-math";
import { formatCount, formatShortDate } from "@/components/seo/ui/format";
import { SEO_CHART_VARS, seoChartColor } from "@/components/seo/ui/palette";
import type { ForecastOk } from "./logic";

/** Largeur de dessin avant mesure (rendu serveur). */
const DEFAULT_W = 640;
const M = { top: 12, right: 12, bottom: 26, left: 44 };

/**
 * Historique (trait plein) + prévision (trait pointillé) + bande d'intervalle à 80 % (couleur distincte).
 * Clavier : flèches gauche/droite, Début et Fin parcourent les semaines ; la valeur est lue dans une zone annoncée.
 */
export function ForecastChart({ data, summary }: { data: ForecastOk; summary: string }) {
  const hist = data.history;
  const fc = data.forecast;
  const n = hist.length + fc.length;
  const [sel, setSel] = useState<number | null>(null);
  // Le dessin suit la largeur réelle : le texte des axes garde sa taille, lisible sur téléphone.
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(DEFAULT_W);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setW(Math.max(260, Math.round(entry.contentRect.width)));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const H = W < 480 ? 220 : 260;

  const max = Math.max(...hist.map((h) => h.clicks), ...fc.map((f) => f.high), 1);
  const scale = niceScale(0, max, 4, { includeZero: true });
  const innerW = W - M.left - M.right;
  const innerH = H - M.top - M.bottom;
  const xAt = (i: number) => M.left + (n < 2 ? innerW / 2 : (i * innerW) / (n - 1));
  const yAt = (v: number) => M.top + (1 - (v - scale.min) / (scale.max - scale.min || 1)) * innerH;
  const baseY = M.top + innerH;

  const histXY: XY[] = hist.map((h, i) => ({ x: xAt(i), y: yAt(h.clicks) }));
  // La prévision part du dernier point observé pour que le trait soit continu.
  const lastHist = histXY[histXY.length - 1];
  const fcXY: XY[] = [lastHist, ...fc.map((f, i) => ({ x: xAt(hist.length + i), y: yAt(f.value) }))];
  const highXY = [lastHist, ...fc.map((f, i) => ({ x: xAt(hist.length + i), y: yAt(f.high) }))];
  const lowXY = [lastHist, ...fc.map((f, i) => ({ x: xAt(hist.length + i), y: yAt(f.low) }))];
  const band =
    highXY.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${(p.y as number).toFixed(1)}`).join(" ") +
    [...lowXY]
      .reverse()
      .map((p) => `L${p.x.toFixed(1)} ${(p.y as number).toFixed(1)}`)
      .join(" ") +
    "Z";

  const dates = [...hist.map((h) => h.weekStart), ...fc.map((f) => f.weekStart)];
  const labelAt = tickIndices(n, W < 480 ? 3 : 5);
  const cHist = seoChartColor(0);
  const cFc = seoChartColor(2);

  const readout = (i: number): string => {
    if (i < hist.length) return `Semaine du ${formatShortDate(dates[i])} : ${formatCount(hist[i].clicks)} clics (observé).`;
    const f = fc[i - hist.length];
    return `Semaine du ${formatShortDate(dates[i])} : environ ${formatCount(f.value)} clics, entre ${formatCount(f.low)} et ${formatCount(f.high)} (estimation).`;
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "Home" ? -Infinity : e.key === "End" ? Infinity : 0;
    if (e.key === "Escape") return setSel(null);
    if (!step) return;
    e.preventDefault();
    setSel((s) => Math.min(n - 1, Math.max(0, Number.isFinite(step) ? (s ?? hist.length - 1) + step : step < 0 ? 0 : n - 1)));
  };

  return (
    <div ref={boxRef} className={SEO_CHART_VARS}>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Légende">
        <li className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ background: cHist }} aria-hidden />
          Clics observés
        </li>
        <li className="flex items-center gap-1.5">
          <span className="w-4 border-t-2 border-dashed" style={{ borderColor: cFc }} aria-hidden />
          Estimation
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-3 w-4 rounded-sm opacity-30" style={{ background: cFc }} aria-hidden />
          Fourchette probable (environ 80 %)
        </li>
      </ul>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full max-w-full rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        // « group » et non « img » : le graphique se parcourt au clavier (focalisable), un rôle « img » masquerait cette interaction.
        role="group"
        aria-roledescription="graphique"
        tabIndex={0}
        aria-label={`Clics hebdomadaires observés et estimés. ${summary} Flèches gauche et droite pour parcourir les semaines.`}
        onKeyDown={onKey}
        onBlur={() => setSel(null)}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - r.left) / r.width) * W - M.left;
          setSel(Math.min(n - 1, Math.max(0, Math.round((x / innerW) * (n - 1)))));
        }}
        onPointerLeave={() => setSel(null)}
      >
        {scale.ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={W - M.right} y1={yAt(t)} y2={yAt(t)} stroke="var(--border)" strokeWidth={1} />
            <text x={M.left - 8} y={yAt(t)} dy="0.32em" textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
              {formatCount(t)}
            </text>
          </g>
        ))}
        {labelAt.map((i) => (
          // Le dernier repère s'aligne sur sa fin : centré, il dépasserait la marge droite et serait coupé.
          <text key={i} x={xAt(i)} y={H - 6} textAnchor={i === n - 1 ? "end" : "middle"} className="fill-muted-foreground text-[11px]">
            {formatShortDate(dates[i])}
          </text>
        ))}
        <path d={band} fill={cFc} opacity={0.18} />
        <path d={areaPath(histXY, baseY)} fill={cHist} opacity={0.08} />
        <path d={linePath(histXY)} fill="none" stroke={cHist} strokeWidth={2} strokeLinejoin="round" />
        <path d={linePath(fcXY)} fill="none" stroke={cFc} strokeWidth={2} strokeDasharray="6 4" strokeLinejoin="round" />
        <line x1={xAt(hist.length - 1)} x2={xAt(hist.length - 1)} y1={M.top} y2={baseY} stroke="var(--border)" strokeDasharray="2 3" />
        {sel !== null && (
          <circle cx={xAt(sel)} cy={yAt(sel < hist.length ? hist[sel].clicks : fc[sel - hist.length].value)} r={4} fill={sel < hist.length ? cHist : cFc} stroke="var(--background)" strokeWidth={2} />
        )}
      </svg>
      <p className="mt-2 min-h-5 text-xs text-muted-foreground" aria-live="polite">
        {sel !== null ? readout(sel) : "Survolez la courbe ou utilisez les flèches du clavier pour lire une semaine."}
      </p>
    </div>
  );
}
