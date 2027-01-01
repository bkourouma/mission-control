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
import { ScrollRow } from "@/components/ui/scroll-row";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { FilterBar } from "@/components/ui/toolbar";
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

function BarView({ context, onChange, disabled }: { context: RankContext; onChange?: (patch: Patch) => void; disabled?: boolean }) {
  const { settings, options } = context;
  const locationLabel = selectedLocationLabel(context);
  const singleLocation = options.locations.length <= 1;

  const filters = (
    <>
      <SegmentedControl
        label="Appareil"
        size="sm"
        value={settings.device}
        disabled={disabled}
        onValueChange={(d) => onChange?.({ device: d })}
        options={options.devices.map((d: RankDevice) => ({
          value: d,
          label: deviceHasNoData(context, d) ? `${RANK_DEVICE_LABELS[d]} (pas de relevé)` : RANK_DEVICE_LABELS[d],
        }))}
      />
      {singleLocation ? (
        <span className="text-sm">
          <span className="text-muted-foreground">Lieu : </span>
          {locationLabel ?? options.locations[0]?.label ?? "Lieu du site"}
        </span>
      ) : (
        <NativeSelect
          aria-label="Lieu"
          value={settings.locationCode}
          disabled={disabled}
          onChange={(e) => onChange?.({ locationCode: Number(e.target.value) })}
          className="w-full lg:w-44"
        >
          {options.locations.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </NativeSelect>
      )}
      <PeriodPicker allowedKeys={["7d", "28d", "3m", "12m", "all"]} />
    </>
  );

  return (
    <section aria-label="Réglages des positions" className="flex min-w-0 flex-col gap-2">
      <FilterBar
        collapsible
        label="Réglages des positions"
        filters={filters}
        // Les réglages passent à la ligne au lieu de défiler : la case de comparaison reste visible à 1200 px.
        className="[&>[data-slot=scroll-row]>div>[data-slot=scroll-row-content]]:w-full [&>[data-slot=scroll-row]>div>[data-slot=scroll-row-content]]:flex-wrap"
      />

      {options.tags.length > 0 && (
        <ScrollRow contentClassName="items-center gap-1.5">
          <span id="rank-tags-label" className="shrink-0 text-xs text-muted-foreground">
            Étiquettes{settings.tags.length === 0 ? " (toutes affichées)" : ""} :
          </span>
          <ul aria-labelledby="rank-tags-label" className="flex gap-1.5">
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
                      "rounded-full border px-3 py-1 text-xs whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                      active ? "border-primary bg-primary/12 font-medium text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {active && <span aria-hidden>✓ </span>}
                    {tag}
                  </button>
                </li>
              );
            })}
          </ul>
        </ScrollRow>
      )}

      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
        <span className="sr-only">Série affichée :</span>
        <DeviceBadge device={settings.device} />
        <span>
          {seriesFreshnessLine(context)}
          {locationLabel ? ` Lieu : ${locationLabel}.` : ""}
        </span>
      </p>
    </section>
  );
}
