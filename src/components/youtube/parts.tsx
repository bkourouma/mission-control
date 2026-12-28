"use client";

import { AlertTriangle, CheckCircle2, Rocket, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress as ProgressBar } from "@/components/ui/progress";
import { ScrollRow } from "@/components/ui/scroll-row";
import { cn } from "@/lib/utils";
import { FORMAT_LABEL, formatBig, formatRatio, LAUNCH_LABEL, YT_RANGE_LABEL, YT_RANGES, type Finding, type OutlierTier, type VideoFormat, type YtRange } from "@/lib/youtube/core";
import { TIER_LABEL, type LaunchState } from "@/lib/youtube/dto";

export function YtRangeTabs({ basePath, range }: { basePath: string; range: YtRange }) {
  return (
    <ScrollRow className="w-fit">
      <nav aria-label="Période" className="inline-flex min-w-max gap-0.5 rounded-lg border bg-surface-sunken p-0.5">
        {YT_RANGES.map((r) => (
          <Link
            key={r}
            href={`${basePath}?range=${r}`}
            replace
            scroll={false}
            aria-current={r === range ? "true" : undefined}
            className={cn(
              "inline-flex min-h-8 items-center justify-center rounded-md border border-transparent px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              r === range && "border-border-strong bg-surface-raised text-foreground shadow-xs",
            )}
          >
            {YT_RANGE_LABEL[r]}
          </Link>
        ))}
      </nav>
    </ScrollRow>
  );
}

/** Mot accordé au nombre affiché (en français, 0 et 1 restent au singulier). */
export const plural = (n: number, one: string, many = `${one}s`) => (Math.abs(n) > 1 ? many : one);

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

const TIER_VARIANT: Record<OutlierTier, "success" | "secondary" | "warning"> = {
  top: "success",
  good: "success",
  normal: "secondary",
  weak: "warning",
};

/** Score « outlier » : ×2 = deux fois les vues habituelles de la chaîne pour ce format. Toujours chiffre + mot, jamais la couleur seule. */
export function OutlierBadge({ score, tier }: { score: number | null; tier: OutlierTier | null }) {
  if (score === null || tier === null) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <Badge variant={TIER_VARIANT[tier]} className="tabular-nums" title={`${TIER_LABEL[tier]} : ${formatRatio(score)} les vues habituelles de la chaîne pour ce format`}>
      {formatRatio(score)}
      <span className="sr-only">{TIER_LABEL[tier]}</span>
    </Badge>
  );
}

export function LaunchBadge({ launch }: { launch: LaunchState | null }) {
  if (!launch) return null;
  if (!launch.verdict || launch.ratio === null) {
    return <Badge variant="secondary">En lancement · {launch.ageHours} h</Badge>;
  }
  const up = launch.verdict === "rocket" || launch.verdict === "above";
  const down = launch.verdict === "below" || launch.verdict === "stalled";
  const Icon = launch.verdict === "rocket" ? Rocket : up ? TrendingUp : down ? TrendingDown : CheckCircle2;
  return (
    <Badge variant={up ? "success" : down ? "warning" : "secondary"} className="h-auto min-h-5 max-w-full whitespace-normal">
      <Icon aria-hidden />
      {launch.checkpoint} h : {LAUNCH_LABEL[launch.verdict]} ({formatRatio(launch.ratio)})
    </Badge>
  );
}

export function FormatBadge({ format }: { format: VideoFormat }) {
  return <Badge variant="outline">{FORMAT_LABEL[format]}</Badge>;
}

export function Section({ title, hint, action, children, className }: { title: string; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card role="region" aria-label={title} className={cn("min-w-0 overflow-visible", className)}>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
        {hint && <CardDescription className="type-caption max-w-[75ch]">{hint}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="min-w-0">{children}</CardContent>
    </Card>
  );
}

const FINDING_STYLE: Record<Finding["level"], { variant: "warning" | "info" | "success"; badge: "urgent" | "warning" | "success"; label: string }> = {
  bad: { variant: "warning", badge: "urgent", label: "À corriger" },
  warn: { variant: "info", badge: "warning", label: "À surveiller" },
  good: { variant: "success", badge: "success", label: "Point fort" },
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
            <li key={i}>
              <Alert variant={s.variant} role="none" icon={s.variant === "info" ? <AlertTriangle /> : undefined} className="p-3">
                <Badge variant={s.badge} className="mb-1">
                  {s.label}
                </Badge>
                <p className="text-sm font-medium">{f.title}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">{f.advice}</p>
              </Alert>
            </li>
          );
        })}
    </ul>
  );
}

/** Barre de progression d'un objectif (abonnés, heures…). */
export function Progress({ label, current, target, format = formatBig }: { label: string; current: number; target: number; format?: (n: number) => string }) {
  const done = current >= target;
  return <ProgressBar label={label} value={Math.min(current, target)} max={target} tone={done ? "success" : "default"} valueText={`${format(current)} / ${format(target)}${done ? " · atteint" : ""}`} />;
}
