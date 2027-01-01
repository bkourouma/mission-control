"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { FilterBar } from "@/components/ui/toolbar";
import {
  KIND_LABELS,
  PRIORITY_LABELS,
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  RECOMMENDATION_SOURCES,
  RECOMMENDATION_STATUSES,
  SOURCE_LABELS,
  STATUS_LABELS,
} from "@/lib/seo/superviseur/types";
import { statusSelectPatch } from "./filters-bar-logic";
import { hasActiveFilters } from "./logic";
import type { InboxFilters, SiteRefDto } from "./types";

const DEBOUNCE_MS = 300;

/** Sur ordinateur, les listes prennent leur propre ligne et passent à la ligne au lieu de défiler : toutes restent visibles. */
const WRAP_ON_DESKTOP =
  "lg:[&>[data-slot=scroll-row]]:basis-full lg:[&_[data-slot=scroll-row-content]]:w-full lg:[&_[data-slot=scroll-row-content]]:flex-wrap";

/** Une liste de filtre : pleine largeur dans le panneau du téléphone, compacte sur la rangée de l'ordinateur. */
function Choice({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <div className="w-full min-w-0 lg:w-44">
      <NativeSelect aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </NativeSelect>
    </div>
  );
}

/** Barre de filtres de la boîte de réception : recherche (anti-rebond) et listes Site, Statut, Priorité, Type d'action, Source. */
export function FiltersBar({
  filters,
  sites,
  onChange,
  onReset,
}: {
  filters: InboxFilters;
  sites: SiteRefDto[];
  onChange: (patch: Partial<InboxFilters>) => void;
  onReset: () => void;
}) {
  const [text, setText] = useState(filters.q);
  const onChangeRef = useRef(onChange);
  const lastSent = useRef(filters.q);

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  // Resynchronise la saisie quand le filtre change de l'extérieur (réinitialisation, adresse de la page).
  useEffect(() => {
    if (filters.q !== lastSent.current) {
      lastSent.current = filters.q;
      setText(filters.q);
    }
  }, [filters.q]);

  // Anti-rebond : la saisie n'est envoyée qu'après 300 ms sans frappe.
  useEffect(() => {
    if (text === lastSent.current) return;
    const timer = setTimeout(() => {
      lastSent.current = text;
      onChangeRef.current({ q: text });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const activeCount = [filters.site, filters.status, filters.priority, filters.kind, filters.source].filter(Boolean).length;

  return (
    <FilterBar
      label="Filtres des recommandations"
      collapsible
      className={WRAP_ON_DESKTOP}
      activeCount={activeCount}
      search={
        <Input type="search" aria-label="Rechercher" value={text} onChange={(e) => setText(e.target.value)} placeholder="Rechercher un titre ou un détail…" autoComplete="off" />
      }
      filters={
        <>
          <Choice label="Site" value={filters.site} onChange={(site) => onChange({ site })}>
            <option value="">Tous les sites</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.archived ? " — archivé" : ""}
              </option>
            ))}
          </Choice>
          <Choice label="Statut" value={filters.status} onChange={(v) => onChange(statusSelectPatch(v))}>
            <option value="">{"Statut : selon l'étape"}</option>
            {RECOMMENDATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </Choice>
          <Choice label="Priorité" value={filters.priority} onChange={(v) => onChange({ priority: v as InboxFilters["priority"] })}>
            <option value="">Toutes les priorités</option>
            {RECOMMENDATION_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                Priorité {PRIORITY_LABELS[p].toLowerCase()}
              </option>
            ))}
          </Choice>
          <Choice label="Type d'action" value={filters.kind} onChange={(v) => onChange({ kind: v as InboxFilters["kind"] })}>
            <option value="">Tous les types</option>
            {RECOMMENDATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </Choice>
          <Choice label="Source" value={filters.source} onChange={(v) => onChange({ source: v as InboxFilters["source"] })}>
            <option value="">Toutes les sources</option>
            {RECOMMENDATION_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABELS[s]}
              </option>
            ))}
          </Choice>
        </>
      }
      actions={
        hasActiveFilters(filters) ? (
          <Button type="button" variant="ghost" onClick={onReset}>
            Réinitialiser les filtres
          </Button>
        ) : undefined
      }
    />
  );
}
