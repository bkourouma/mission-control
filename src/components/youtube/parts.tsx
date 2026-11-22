"use client";

import { AlertTriangle, CheckCircle2, Rocket, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { FORMAT_LABEL, formatBig, formatRatio, LAUNCH_LABEL, YT_RANGE_LABEL, YT_RANGES, type Finding, type OutlierTier, type VideoFormat, type YtRange } from "@/lib/youtube/core";
import { TIER_LABEL, type LaunchState } from "@/lib/youtube/dto";

export function YtRangeTabs({ basePath, range }: { basePath: string; range: YtRange }) {
  return (
    <nav aria-label="Période" className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1">
      {YT_RANGES.map((r) => (
        <Link
          key={r}
          href={`${basePath}?range=${r}`}
          replace
          scroll={false}
          aria-current={r === range ? "true" : undefined}
          className={cn("rounded-md px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground pointer-coarse:min-h-10 pointer-coarse:py-2.5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50", r === range && "bg-card font-medium text-foreground shadow-sm")}
        >
          {YT_RANGE_LABEL[r]}
        </Link>
      ))}
    </nav>
  );
}

export function ChannelAvatar({ src, title, size = "md" }: { src: string | null; title: string; size?: "sm" | "md" | "lg" }) {
  const cls = size === "lg" ? "size-14" : size === "sm" ? "size-7" : "size-10";
  if (!src) {
    return (
      <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full bg-muted font-semibold text-muted-foreground", cls)}>
        {title.slice(0, 1).toUpperCase()}
      </span>
    );
  }
  // Images servies par YouTube (yt3.ggpht.com…) : pas d'optimisation Next nécessaire pour une vignette de 88 px.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" referrerPolicy="no-referrer" className={cn("shrink-0 rounded-full bg-muted object-cover", cls)} />;
}

export function Thumb({ src, className }: { src: string | null; className?: string }) {
  if (!src) return <span aria-hidden className={cn("block aspect-video shrink-0 rounded-md bg-muted", className)} />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" className={cn("aspect-video shrink-0 rounded-md bg-muted object-cover", className)} />;
}

const TIER_STYLE: Record<OutlierTier, string> = {
  top: "bg-ok/15 text-ok",
  good: "bg-ok/10 text-ok",
  normal: "bg-muted text-muted-foreground",
  weak: "bg-high/10 text-high",
};

/** Score « outlier » : ×2 = deux fois les vues habituelles de la chaîne pour ce format. Toujours chiffre + mot, jamais la couleur seule. */
export function OutlierBadge({ score, tier }: { score: number | null; tier: OutlierTier | null }) {
  if (score === null || tier === null) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums", TIER_STYLE[tier])} title={`${TIER_LABEL[tier]} : ${formatRatio(score)} les vues habituelles de la chaîne pour ce format`}>
      {formatRatio(score)}
      <span className="sr-only">{TIER_LABEL[tier]}</span>
    </span>
  );
}

export function LaunchBadge({ launch }: { launch: LaunchState | null }) {
  if (!launch) return null;
  if (!launch.verdict || launch.ratio === null) {
    return <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">En lancement · {launch.ageHours} h</span>;
  }
  const up = launch.verdict === "rocket" || launch.verdict === "above";
  const down = launch.verdict === "below" || launch.verdict === "stalled";
  const Icon = launch.verdict === "rocket" ? Rocket : up ? TrendingUp : down ? TrendingDown : CheckCircle2;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium", up ? "bg-ok/15 text-ok" : down ? "bg-high/15 text-high" : "bg-muted text-muted-foreground")}>
      <Icon className="size-3" aria-hidden />
      {launch.checkpoint} h : {LAUNCH_LABEL[launch.verdict]} ({formatRatio(launch.ratio)})
    </span>
  );
}

export function FormatBadge({ format }: { format: VideoFormat }) {
  return <span className="rounded border border-border px-1 py-px text-[10px] uppercase tracking-wide text-muted-foreground">{FORMAT_LABEL[format]}</span>;
}

export function Section({ title, hint, action, children, className }: { title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-border bg-card", className)}>
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

const FINDING_STYLE: Record<Finding["level"], { icon: typeof AlertTriangle; cls: string; label: string }> = {
  bad: { icon: AlertTriangle, cls: "border-high/40 bg-high/5", label: "À corriger" },
  warn: { icon: AlertTriangle, cls: "border-border bg-muted/40", label: "À surveiller" },
  good: { icon: CheckCircle2, cls: "border-ok/40 bg-ok/5", label: "Point fort" },
};

export function FindingList({ findings, empty }: { findings: Finding[]; empty: string }) {
  if (!findings.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  const order = { bad: 0, warn: 1, good: 2 } as const;
  return (
    <ul className="space-y-2">
      {[...findings]
        .sort((a, b) => order[a.level] - order[b.level])
        .map((f, i) => {
          const s = FINDING_STYLE[f.level];
          return (
            <li key={i} className={cn("flex gap-3 rounded-lg border p-3", s.cls)}>
              <s.icon className={cn("mt-0.5 size-4 shrink-0", f.level === "good" ? "text-ok" : f.level === "bad" ? "text-high" : "text-muted-foreground")} aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  <span className="sr-only">{s.label} : </span>
                  {f.title}
                </p>
                <p className="mt-0.5 text-sm text-muted-foreground">{f.advice}</p>
              </div>
            </li>
          );
        })}
    </ul>
  );
}

/** Barre de progression d'un objectif (abonnés, heures…). */
export function Progress({ label, current, target, format = formatBig }: { label: string; current: number; target: number; format?: (n: number) => string }) {
  const ratio = Math.min(1, target > 0 ? current / target : 0);
  const done = current >= target;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">
          <span className={cn("font-medium", done ? "text-ok" : "text-foreground")}>{format(current)}</span> / {format(target)}
          {done && <CheckCircle2 className="ml-1 inline size-3.5 text-ok" aria-label="atteint" />}
        </span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={target} aria-valuenow={Math.min(current, target)} aria-label={label}>
        <div className={cn("h-full rounded-full", done ? "bg-ok" : "bg-primary")} style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}

/** Message de retour après la connexion Google (?connected=… / ?error=…), lu dans l'adresse. */
export function Notice({ tone, children }: { tone: "ok" | "error" | "info"; children: ReactNode }) {
  return (
    <p role={tone === "error" ? "alert" : "status"} className={cn("rounded-xl border p-3 text-sm", tone === "ok" ? "border-ok/40 bg-ok/5" : tone === "error" ? "border-high/40 bg-high/5" : "border-border bg-muted/40 text-muted-foreground")}>
      {children}
    </p>
  );
}
