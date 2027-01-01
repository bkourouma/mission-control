"use client"; // L'info-bulle d'aide garde un état (ouverture au toucher). Toutes les props restent passables depuis le serveur.

import { CircleQuestionMark, Minus, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Tendance fournie par l'appelant : aucun calcul n'est fait ici. */
export type StatTrend = {
  direction: "up" | "down" | "flat";
  /** Précision affichée après « Hausse / Baisse / Stable » (ex. « +12 % vs mois dernier »). */
  label?: string;
};

const TRENDS = {
  up: { icon: TrendingUp, word: "Hausse" },
  down: { icon: TrendingDown, word: "Baisse" },
  flat: { icon: Minus, word: "Stable" },
} as const;

/** Bouton « ? » : survol, focus clavier, clic ou toucher ; Échap ou clic ailleurs pour fermer. */
function Help({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        type="button"
        closeOnClick={false}
        onClick={() => setOpen(true)}
        aria-label={`Aide : ${label}`}
        aria-describedby={id}
        className="relative z-10 -my-1 inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:-my-3 pointer-coarse:size-11"
      >
        <CircleQuestionMark className="size-4" aria-hidden />
      </TooltipTrigger>
      <span id={id} className="sr-only">
        {text}
      </span>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

/** Chiffre clé : libellé, valeur, tendance, aide, lien facultatif (toute la carte devient cliquable). */
export function StatCard({
  label,
  value,
  trend,
  lowerIsBetter = false,
  help,
  hint,
  icon,
  href,
  loading = false,
  className,
}: {
  label: string;
  /** Valeur déjà mise en forme. */
  value: ReactNode;
  trend?: StatTrend;
  /** Une baisse est une bonne nouvelle (position, taux d'erreur, délai…). */
  lowerIsBetter?: boolean;
  help?: string;
  hint?: ReactNode;
  icon?: ReactNode;
  href?: string;
  loading?: boolean;
  className?: string;
}) {
  const box = cn(
    "relative flex min-w-0 flex-col gap-1.5 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-xs",
    href && "transition-colors hover:bg-muted/40 has-[a:focus-visible]:ring-3 has-[a:focus-visible]:ring-ring/50",
    className,
  );

  if (loading) {
    return (
      <div data-slot="stat-card" className={box} role="status" aria-busy="true" aria-label={`${label} : chargement`}>
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-28" />
        <Skeleton className="h-4 w-32" />
      </div>
    );
  }

  const Trend = trend ? TRENDS[trend.direction] : null;
  const good = trend && trend.direction !== "flat" ? (trend.direction === "down") === lowerIsBetter : null;

  return (
    <div data-slot="stat-card" className={box}>
      <div className="flex min-w-0 items-start gap-2">
        {icon && (
          <span aria-hidden className="flex shrink-0 text-muted-foreground [&_svg:not([class*='size-'])]:size-4">
            {icon}
          </span>
        )}
        <p className="type-caption min-w-0 flex-1 text-muted-foreground">
          {href ? (
            <Link href={href} className="outline-none after:absolute after:inset-0 after:rounded-xl">
              {label}
            </Link>
          ) : (
            label
          )}
        </p>
        {help && <Help label={label} text={help} />}
      </div>
      <p className="type-metric break-words tabular-nums">{value}</p>
      {trend && Trend && (
        <p
          data-tone={good === null ? "neutral" : good ? "good" : "bad"}
          className={cn("type-caption flex items-start gap-1", good === null ? "text-muted-foreground" : good ? "text-success" : "text-destructive")}
        >
          <Trend.icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {Trend.word}
            {trend.label ? ` : ${trend.label}` : ""}
            {good !== null && <span className="sr-only">{good ? " (bonne nouvelle)" : " (à surveiller)"}</span>}
          </span>
        </p>
      )}
      {hint && <div className="type-caption text-muted-foreground">{hint}</div>}
    </div>
  );
}
