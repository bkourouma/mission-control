"use client";

/**
 * Sélecteur de période (7 j · 28 j · 3 mois · 12 mois · Tout) et case « Comparer à la période précédente ».
 *
 * L'ÉTAT VIT DANS L'URL (`?periode=…&comparer=…`) : adresse partageable, boutons précédent/suivant du navigateur,
 * et la page serveur relit les mêmes paramètres avec `resolvePeriodFromSearch`. Les autres paramètres de l'URL sont
 * conservés ; les valeurs par défaut sont retirées de l'URL (la page doit donc utiliser les mêmes défauts que le sélecteur).
 *
 * Suspense : `useSearchParams` impose une frontière Suspense sur une page pré-rendue. Elle est fournie ICI
 * (le composant exporté enveloppe sa version interne), les pages n'ont rien à ajouter.
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback } from "react";
import { PERIOD_KEYS, type PeriodKey } from "@/lib/seo/types";
import { DEFAULT_COMPARE, DEFAULT_PERIOD, PERIOD_LABELS, parsePeriodParams, withPeriodParams } from "@/lib/seo/period";
import { cn } from "@/lib/utils";

export interface PeriodPickerProps {
  /** Période quand l'URL n'en précise pas (défaut : 28 j). Doit être la même que celle utilisée par la page serveur. */
  defaultPeriod?: PeriodKey;
  /** Comparaison quand l'URL n'en précise pas (défaut : activée). */
  defaultCompare?: boolean;
  /** Périodes proposées (défaut : toutes). */
  allowedKeys?: readonly PeriodKey[];
  /** Affiche la case de comparaison (défaut : oui). */
  showCompare?: boolean;
  className?: string;
}

export function PeriodPicker(props: PeriodPickerProps) {
  return (
    <Suspense fallback={<PickerView {...props} keyValue={props.defaultPeriod ?? DEFAULT_PERIOD} compare={props.defaultCompare ?? DEFAULT_COMPARE} disabled />}>
      <PeriodPickerConnected {...props} />
    </Suspense>
  );
}

function PeriodPickerConnected(props: PeriodPickerProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const defaults = { key: props.defaultPeriod ?? DEFAULT_PERIOD, compare: props.defaultCompare ?? DEFAULT_COMPARE };
  const state = parsePeriodParams(searchParams, defaults);

  const update = useCallback(
    (next: { key: PeriodKey; compare: boolean }) => {
      const params = withPeriodParams(searchParams, next, defaults);
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `defaults` est recréé à chaque rendu, ses deux champs sont les vraies dépendances
    [router, pathname, searchParams, defaults.key, defaults.compare],
  );

  return (
    <PickerView
      {...props}
      keyValue={state.key}
      compare={state.compare}
      onKey={(key) => update({ key, compare: state.compare })}
      onCompare={(compare) => update({ key: state.key, compare })}
    />
  );
}

function PickerView({
  keyValue,
  compare,
  onKey,
  onCompare,
  disabled,
  allowedKeys,
  showCompare = true,
  className,
}: PeriodPickerProps & {
  keyValue: PeriodKey;
  compare: boolean;
  onKey?: (key: PeriodKey) => void;
  onCompare?: (compare: boolean) => void;
  disabled?: boolean;
}) {
  const keys = PERIOD_KEYS.filter((k) => !allowedKeys || allowedKeys.includes(k));
  return (
    // suppressHydrationWarning : voir PositionsTabs (aria-hidden posé par une fiche modale avant la fin de l'hydratation de la frontière Suspense).
    <div suppressHydrationWarning className={cn("flex min-w-0 max-w-full flex-wrap items-center gap-x-4 gap-y-2", className)}>
      <div
        role="group"
        aria-label="Période"
        className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {keys.map((k) => {
          const active = k === keyValue;
          return (
            <button
              key={k}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onKey?.(k)}
              className={cn(
                "shrink-0 rounded-md px-3 py-1 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none pointer-coarse:py-2",
                active && "bg-card font-medium text-foreground shadow-sm",
              )}
            >
              {PERIOD_LABELS[k]}
            </button>
          );
        })}
      </div>
      {showCompare && keyValue !== "all" ? (
        <label className="-my-1 flex min-h-10 cursor-pointer items-center gap-2 py-1 pr-2 text-xs text-muted-foreground select-none">
          <input
            type="checkbox"
            checked={compare}
            disabled={disabled}
            onChange={(e) => onCompare?.(e.target.checked)}
            className="size-4 shrink-0 cursor-pointer rounded-[4px] accent-primary focus-visible:ring-2 focus-visible:ring-ring/60"
          />
          Comparer à la période précédente
        </label>
      ) : null}
    </div>
  );
}
