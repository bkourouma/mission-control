"use client";

/**
 * Barre de réglages commune des écrans Positions : appareil, lieu, étiquettes, période.
 * Tout vit dans l'adresse (`?appareil=…&lieu=…&etiquettes=…&periode=…&comparer=…`) : adresse partageable, bouton
 * « précédent » du navigateur ; la page serveur relit les mêmes paramètres via `loadRankContext`.
 * Les valeurs affichées viennent du contexte déjà résolu par le serveur (jamais d'un second calcul côté navigateur).
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback } from "react";
import { PeriodPicker } from "@/components/seo/ui/period-picker";
import { NativeSelect } from "@/components/ui/native-select";
import { withRankSettings } from "@/lib/seo/rank-settings";
import type { RankContext, RankSettingsInput } from "@/lib/seo/rank-metrics-types";
import { RANK_DEVICE_LABELS, type RankDevice } from "@/lib/seo/rank-types";
import { cn } from "@/lib/utils";
import { DeviceBadge } from "./cells";
import { deviceHasNoData, selectedLocationLabel, seriesFreshnessLine, toggleTag } from "./logic";

type Patch = Partial<Pick<RankSettingsInput, "device" | "locationCode" | "tags">>;

export function RankSettingsBar({ context }: { context: RankContext }) {
  return (
    <Suspense fallback={<BarView context={context} disabled />}>
      <ConnectedBar context={context} />
    </Suspense>
  );
}

function ConnectedBar({ context }: { context: RankContext }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const apply = useCallback(
    (patch: Patch) => {
      const query = withRankSettings(searchParams, patch).toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );
  return <BarView context={context} onChange={apply} />;
}

const CHIP =
  "shrink-0 rounded-md px-3 py-1 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none pointer-coarse:min-h-10 pointer-coarse:py-2";

function BarView({ context, onChange, disabled }: { context: RankContext; onChange?: (patch: Patch) => void; disabled?: boolean }) {
  const { settings, options } = context;
  const locationLabel = selectedLocationLabel(context);
  const singleLocation = options.locations.length <= 1;

  return (
    // suppressHydrationWarning : voir PositionsTabs (aria-hidden posé par une fiche modale avant la fin de l'hydratation de la frontière Suspense).
    <section aria-label="Réglages des positions" suppressHydrationWarning className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-3">
      <div className="flex min-w-0 flex-col gap-3 md:flex-row md:flex-wrap md:items-end md:gap-x-6">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span id="rank-device-label" className="text-xs text-muted-foreground">
              Appareil
            </span>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              Série affichée :<DeviceBadge device={settings.device} />
            </span>
          </span>
          <div role="group" aria-labelledby="rank-device-label" className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1">
            {options.devices.map((d: RankDevice) => {
              const active = d === settings.device;
              const empty = deviceHasNoData(context, d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={active}
                  disabled={disabled}
                  onClick={() => onChange?.({ device: d })}
                  className={cn(CHIP, active && "bg-card font-medium text-foreground shadow-sm")}
                >
                  {RANK_DEVICE_LABELS[d]}
                  {empty && <span className="ml-1 text-[11px] font-normal opacity-80">(pas de relevé)</span>}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          {singleLocation ? (
            <>
              <span className="text-xs text-muted-foreground">Lieu</span>
              <span className="py-1 text-sm">{locationLabel ?? options.locations[0]?.label ?? "Lieu du site"}</span>
            </>
          ) : (
            <>
              <label htmlFor="rank-location" className="text-xs text-muted-foreground">
                Lieu
              </label>
              <NativeSelect
                id="rank-location"
                value={settings.locationCode}
                disabled={disabled}
                onChange={(e) => onChange?.({ locationCode: Number(e.target.value) })}
                className="w-full md:w-56"
              >
                {options.locations.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </NativeSelect>
            </>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-xs text-muted-foreground">Période</span>
          <PeriodPicker allowedKeys={["7d", "28d", "3m", "12m", "all"]} />
        </div>
      </div>

      {options.tags.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <span id="rank-tags-label" className="text-xs text-muted-foreground">
            Étiquettes{settings.tags.length === 0 ? " (toutes affichées)" : ""}
          </span>
          <ul aria-labelledby="rank-tags-label" className="flex max-w-full gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin] sm:flex-wrap sm:overflow-visible">
            {options.tags.map((tag) => {
              const active = settings.tags.includes(tag);
              return (
                <li key={tag} className="shrink-0">
                  <button
                    type="button"
                    aria-pressed={active}
                    disabled={disabled}
                    onClick={() => onChange?.({ tags: toggleTag(settings.tags, tag) })}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10",
                      active ? "border-primary bg-primary/15 font-medium text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {active && <span aria-hidden>✓ </span>}
                    {tag}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        {seriesFreshnessLine(context)}
        {locationLabel ? ` Lieu : ${locationLabel}.` : ""}
      </p>
    </section>
  );
}
