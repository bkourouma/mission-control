"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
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

  return (
    <form role="search" aria-label="Filtres des recommandations" onSubmit={(e) => e.preventDefault()} className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field id="sup-q" label="Rechercher">
          <Input id="sup-q" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Titre ou détail…" autoComplete="off" className="pointer-coarse:h-10" />
        </Field>
        <Field id="sup-site" label="Site">
          <NativeSelect id="sup-site" value={filters.site} onChange={(e) => onChange({ site: e.target.value })}>
            <option value="">Tous les sites</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.archived ? " — archivé" : ""}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="sup-status" label="Statut">
          <NativeSelect id="sup-status" value={filters.status} onChange={(e) => onChange(statusSelectPatch(e.target.value))}>
            <option value="">{"Selon l'étape choisie"}</option>
            {RECOMMENDATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="sup-priority" label="Priorité">
          <NativeSelect id="sup-priority" value={filters.priority} onChange={(e) => onChange({ priority: e.target.value as InboxFilters["priority"] })}>
            <option value="">Toutes</option>
            {RECOMMENDATION_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS[p]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="sup-kind" label="Type d'action">
          <NativeSelect id="sup-kind" value={filters.kind} onChange={(e) => onChange({ kind: e.target.value as InboxFilters["kind"] })}>
            <option value="">Tous les types</option>
            {RECOMMENDATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="sup-source" label="Source">
          <NativeSelect id="sup-source" value={filters.source} onChange={(e) => onChange({ source: e.target.value as InboxFilters["source"] })}>
            <option value="">Toutes les sources</option>
            {RECOMMENDATION_SOURCES.map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      {hasActiveFilters(filters) && (
        <Button type="button" variant="ghost" onClick={onReset}>
          Réinitialiser les filtres
        </Button>
      )}
    </form>
  );
}
