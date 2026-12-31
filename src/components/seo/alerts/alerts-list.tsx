"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { isAlertKindDisabled, type AlertStatus, type SeoAlertDto, type SiteAlertSettings } from "@/lib/seo/alerts/types";
import { AlertCard } from "./alert-card";
import type { AlertSettingsApi, AlertsListApi, AlertsScreenContext } from "./api-types";
import {
  DEFAULT_FILTER_STATE,
  PERIOD_FILTER_OPTIONS,
  SEVERITY_FILTER_OPTIONS,
  STATUS_FILTER_OPTIONS,
  countsLabel,
  emptyMessage,
  kindFilterOptions,
  matchesStatusFilter,
  pickChoice,
  statusChangeNotice,
  toAlertsFilter,
  upsertAlert,
  withOptimisticStatus,
  type AlertsFilterState,
} from "./alerts-logic";

const GENERIC_ERROR = "Les alertes n'ont pas pu être chargées. Réessayez dans un instant.";
const STATUS_ERROR = "Le changement n'a pas pu être enregistré. Réessayez dans un instant.";

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

function FilterField({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/**
 * Liste des alertes d'un site : filtres (statut, type, gravité, période), compteurs du filtre courant, cartes avec détail
 * avant / après, changement de statut optimiste et création d'une tâche. Le bandeau de démonstration est celui du conteneur.
 */
export function AlertsList({
  context,
  api,
  initialSettings = null,
}: {
  context: AlertsScreenContext;
  api: AlertsListApi & Partial<Pick<AlertSettingsApi, "getSettings">>;
  initialSettings?: SiteAlertSettings | null;
}) {
  const [filters, setFilters] = useState<AlertsFilterState>(DEFAULT_FILTER_STATE);
  const [settings, setSettings] = useState<SiteAlertSettings | null>(initialSettings);
  const [alerts, setAlerts] = useState<SeoAlertDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [now] = useState(() => new Date());
  const includeDisabledId = useId();
  // Le filtre courant, lu par les réponses tardives d'un changement de statut.
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const kindOptions = useMemo(() => kindFilterOptions(settings), [settings]);

  // Lecture non bloquante des réglages du site pour signaler les types désactivés dans le filtre.
  useEffect(() => {
    if (!api.getSettings) return;
    let current = true;
    api
      .getSettings()
      .then((s) => {
        if (current) setSettings(s);
      })
      .catch(() => {
        // La liste reste utilisable même si les réglages ne répondent pas.
      });
    return () => {
      current = false;
    };
  }, [api]);

  // Chaque changement de filtre relance la lecture ; la réponse d'un filtre périmé est ignorée.
  useEffect(() => {
    let current = true;
    setAlerts(null);
    setError(null);
    api
      .listAlerts(toAlertsFilter(filters))
      .then((list) => {
        if (current) setAlerts(list);
      })
      .catch((e: unknown) => {
        if (current && !isAbortError(e)) setError(messageOf(e, GENERIC_ERROR));
      });
    return () => {
      current = false;
    };
  }, [api, filters, reload]);

  const update = useCallback((patch: Partial<AlertsFilterState>) => setFilters((f) => ({ ...f, ...patch })), []);

  async function changeStatus(alert: SeoAlertDto, target: AlertStatus) {
    const previous = alert;
    setNotice("");
    setRowErrors((r) => ({ ...r, [alert.id]: "" }));
    setPending((p) => new Set(p).add(alert.id));
    // Mise à jour optimiste : l'alerte change de statut, ou quitte la liste si elle ne correspond plus au filtre.
    const optimistic = withOptimisticStatus(alert, target, new Date());
    setAlerts((list) => (list ? (matchesStatusFilter(optimistic, filtersRef.current.status) ? upsertAlert(list, optimistic) : list.filter((a) => a.id !== alert.id)) : list));
    try {
      const saved = await api.setAlertStatus(alert.id, target);
      setAlerts((list) => (list && matchesStatusFilter(saved, filtersRef.current.status) ? upsertAlert(list, saved) : list?.filter((a) => a.id !== alert.id) ?? list));
      setNotice(statusChangeNotice(target));
    } catch (e) {
      // Retour arrière : l'alerte retrouve son état d'avant, avec un message d'échec.
      setAlerts((list) => (list ? upsertAlert(list, previous) : list));
      setRowErrors((r) => ({ ...r, [alert.id]: messageOf(e, STATUS_ERROR) }));
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(alert.id);
        return next;
      });
    }
  }

  const loading = alerts === null && error === null;

  return (
    <div className="min-w-0 space-y-4">
      <form className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4" aria-label="Filtrer les alertes" onSubmit={(e) => e.preventDefault()}>
        <FilterField label="Statut" value={filters.status} options={STATUS_FILTER_OPTIONS} onChange={(v) => update({ status: pickChoice(v, STATUS_FILTER_OPTIONS, "all") })} />
        <FilterField label="Type" value={filters.kind} options={kindOptions} onChange={(v) => update({ kind: pickChoice(v, kindOptions, "all") })} />
        <FilterField label="Gravité" value={filters.severity} options={SEVERITY_FILTER_OPTIONS} onChange={(v) => update({ severity: pickChoice(v, SEVERITY_FILTER_OPTIONS, "all") })} />
        <FilterField label="Période" value={filters.period} options={PERIOD_FILTER_OPTIONS} onChange={(v) => update({ period: pickChoice(v, PERIOD_FILTER_OPTIONS, "30") })} />
        <div className="flex items-center gap-2.5 min-[420px]:col-span-2 lg:col-span-4">
          <Switch
            id={includeDisabledId}
            checked={Boolean(filters.includeDisabled)}
            onCheckedChange={(checked) => update({ includeDisabled: checked })}
          />
          <Label htmlFor={includeDisabledId} className="cursor-pointer text-sm font-normal text-muted-foreground">
            Afficher les types désactivés
          </Label>
        </div>
      </form>

      <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
        {alerts ? <>Sur le filtre courant : <span className="font-medium text-foreground">{countsLabel(alerts)}</span></> : "Chargement des alertes…"}
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {notice}
      </p>

      {loading && (
        <div role="status" aria-busy="true" aria-label="Chargement des alertes" className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="break-words">{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setReload((n) => n + 1)}>
            Réessayer
          </Button>
        </div>
      )}

      {alerts && alerts.length === 0 && (
        <p role="status" className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{emptyMessage(filters)}</p>
      )}

      {alerts && alerts.length > 0 && (
        <ul className="space-y-3">
          {alerts.map((alert) => (
            <li key={alert.id} className="min-w-0">
              <AlertCard
                alert={alert}
                siteId={context.siteId}
                now={now}
                pending={pending.has(alert.id)}
                disabledKind={settings ? isAlertKindDisabled(alert.kind, settings) : false}
                error={rowErrors[alert.id] || null}
                onChangeStatus={changeStatus}
                onCreateTask={(a) => api.createTaskFromAlert(a)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
