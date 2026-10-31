"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { AUTOPILOT_EVENT_TYPES, EVENT_SEVERITIES, EVENT_SEVERITY_LABELS } from "@/lib/seo/autopilote/types";
import { PERIOD_IDS, PERIOD_LABELS, hasActiveFilters, typeLabel } from "./logic";
import type { JournalFilters, JournalSiteDto, PeriodId } from "./types";

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

/** Barre de filtres du journal : Site, Type, Gravité, Période (et dates personnalisées). */
export function FiltersBar({
  filters,
  sites,
  onChange,
  onReset,
}: {
  filters: JournalFilters;
  sites: JournalSiteDto[];
  onChange: (patch: Partial<JournalFilters>) => void;
  onReset: () => void;
}) {
  // Un site présent dans l'adresse mais absent de la liste (archivé, supprimé) reste visible dans la liste déroulante.
  const unknownSite = filters.site !== "" && !sites.some((s) => s.id === filters.site);
  return (
    <form role="search" aria-label="Filtres du journal des actions" onSubmit={(e) => e.preventDefault()} className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="jrn-site" label="Site">
          <NativeSelect id="jrn-site" value={filters.site} onChange={(e) => onChange({ site: e.target.value })}>
            <option value="">Tous les sites</option>
            {unknownSite && <option value={filters.site}>Site sélectionné</option>}
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="jrn-type" label="Type d'action">
          <NativeSelect id="jrn-type" value={filters.type} onChange={(e) => onChange({ type: e.target.value as JournalFilters["type"] })}>
            <option value="">Tous les types</option>
            {AUTOPILOT_EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {typeLabel(t)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="jrn-gravite" label="Gravité">
          <NativeSelect id="jrn-gravite" value={filters.gravite} onChange={(e) => onChange({ gravite: e.target.value as JournalFilters["gravite"] })}>
            <option value="">Toutes les gravités</option>
            {EVENT_SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {EVENT_SEVERITY_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="jrn-periode" label="Période">
          <NativeSelect
            id="jrn-periode"
            value={filters.periode}
            onChange={(e) => {
              const periode = e.target.value as PeriodId;
              onChange(periode === "perso" ? { periode } : { periode, du: "", au: "" });
            }}
          >
            {PERIOD_IDS.map((p) => (
              <option key={p} value={p}>
                {PERIOD_LABELS[p]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      {filters.periode === "perso" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field id="jrn-du" label="Du">
            <Input id="jrn-du" type="date" value={filters.du} max={filters.au || undefined} onChange={(e) => onChange({ du: e.target.value })} className="pointer-coarse:h-10" />
          </Field>
          <Field id="jrn-au" label="Au (inclus)">
            <Input id="jrn-au" type="date" value={filters.au} min={filters.du || undefined} onChange={(e) => onChange({ au: e.target.value })} className="pointer-coarse:h-10" />
          </Field>
        </div>
      )}
      {hasActiveFilters(filters) && (
        <Button type="button" variant="ghost" onClick={onReset}>
          Réinitialiser les filtres
        </Button>
      )}
    </form>
  );
}
