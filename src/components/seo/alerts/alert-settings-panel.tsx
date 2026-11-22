"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Panel } from "@/components/seo/rank/panel";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ALERT_SWITCH_TEXTS, type AlertSwitchKey, type SiteAlertSettings } from "@/lib/seo/alerts/types";
import { cn } from "@/lib/utils";
import type { AlertSettingsApi } from "./api-types";
import {
  RULE_SWITCH_KEYS,
  SETTINGS_NUMBER_META,
  SETTINGS_THRESHOLDS_BY_SWITCH,
  diffSettings,
  settingsToForm,
  type SettingsForm,
  type SettingsNumberField,
} from "./settings-logic";

const LOAD_ERROR = "Les réglages des alertes n'ont pas pu être chargés. Réessayez dans un instant.";
const SAVE_ERROR = "Les réglages n'ont pas pu être enregistrés. Réessayez dans un instant.";

const messageOf = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** Un interrupteur avec son libellé, sa description et, dessous, ses éventuels seuils. */
function SwitchRow({
  label,
  description,
  checked,
  disabled,
  onChange,
  children,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("min-w-0 space-y-3 py-3", disabled && "opacity-60")}>
      <div className="flex items-start gap-3">
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} aria-describedby={description ? `${id}-d` : undefined} className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={id} className="leading-snug break-words">
            {label}
          </Label>
          {description && (
            <p id={`${id}-d`} className="text-sm break-words text-muted-foreground">
              {description}
            </p>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

/** Seuil numérique : libellé, unité, bornes du contrat et message d'erreur près du champ. */
function NumberField({ field, value, error, disabled, onChange }: { field: SettingsNumberField; value: string; error?: string; disabled?: boolean; onChange: (v: string) => void }) {
  const id = useId();
  const meta = SETTINGS_NUMBER_META[field];
  const bounds = `Entre ${meta.min.toLocaleString("fr-FR")} et ${meta.max.toLocaleString("fr-FR")} ${meta.unit}.`;
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{meta.label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-h${error ? ` ${id}-e` : ""}`}
          className="w-28"
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="text-sm text-muted-foreground">{meta.unit}</span>
      </div>
      <p id={`${id}-h`} className="text-xs text-muted-foreground">
        {meta.hint} {bounds}
      </p>
      {error && (
        <p id={`${id}-e`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function AlertSettingsForm({ saved, api, onSaved }: { saved: SiteAlertSettings; api: AlertSettingsApi; onSaved: (s: SiteAlertSettings) => void }) {
  const [form, setForm] = useState<SettingsForm>(() => settingsToForm(saved));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const tagId = useId();
  const diff = useMemo(() => diffSettings(saved, form), [saved, form]);
  const off = !form.enabled;

  const set = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => {
    setNotice("");
    setError("");
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function save() {
    if (!diff.canSave || saving) return;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const result = await api.saveSettings(diff.update);
      onSaved(result);
      setForm(settingsToForm(result));
      setNotice("Réglages enregistrés.");
    } catch (e) {
      if (!isAbortError(e)) setError(messageOf(e, SAVE_ERROR));
    } finally {
      setSaving(false);
    }
  }

  const switchRow = (key: AlertSwitchKey) => {
    const text = ALERT_SWITCH_TEXTS[key];
    const thresholds = SETTINGS_THRESHOLDS_BY_SWITCH[key];
    return (
      <SwitchRow key={key} label={text.label} description={text.description} checked={form[key]} disabled={off} onChange={(v) => set(key, v)}>
        {thresholds && (
          <div className="grid grid-cols-1 gap-3 pl-0 sm:grid-cols-2 sm:pl-12">
            {thresholds.map((f) => (
              <NumberField key={f} field={f} value={form[f]} error={diff.errors[f]} disabled={off} onChange={(v) => set(f, v)} />
            ))}
          </div>
        )}
      </SwitchRow>
    );
  };

  return (
    <form
      className="min-w-0 space-y-4"
      aria-label="Réglages des alertes du site"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Panel title="Activation" description="Choisissez les alertes que ce site peut déclencher. Les valeurs des autres réglages sont conservées quand vous coupez ce bouton.">
        <div className="divide-y divide-border">
          <SwitchRow label="Alertes de ce site" description={form.enabled ? "Les alertes sont actives." : "Les alertes sont coupées : aucune alerte n'est créée ni envoyée pour ce site."} checked={form.enabled} onChange={(v) => set("enabled", v)} />
        </div>
      </Panel>

      <Panel title="Types d'alertes" description="Un interrupteur par règle, avec ses seuils.">
        <div className="divide-y divide-border">
          {RULE_SWITCH_KEYS.map(switchRow)}
          <div className={cn("min-w-0 space-y-2 py-3", off && "opacity-60")}>
            <Label htmlFor={tagId}>Étiquette prioritaire</Label>
            <Input
              id={tagId}
              type="text"
              autoComplete="off"
              maxLength={40}
              value={form.priorityTag}
              disabled={off}
              aria-invalid={diff.errors.priorityTag ? true : undefined}
              aria-describedby={`${tagId}-h${diff.errors.priorityTag ? ` ${tagId}-e` : ""}`}
              className="sm:max-w-xs"
              onChange={(e) => set("priorityTag", e.target.value.toLowerCase())}
            />
            <p id={`${tagId}-h`} className="text-sm text-muted-foreground">
              Les mots-clés portant cette étiquette sont les mots-clés prioritaires. À défaut, ce sont les 10 premiers du relevé précédent.
            </p>
            {diff.errors.priorityTag && (
              <p id={`${tagId}-e`} role="alert" className="text-sm text-destructive">
                {diff.errors.priorityTag}
              </p>
            )}
          </div>
        </div>
      </Panel>

      <Panel title="Rappels des tâches" description="Les échéances du plan d'actions de ce site.">
        <SwitchRow
          label={ALERT_SWITCH_TEXTS.taskReminders.label}
          description={ALERT_SWITCH_TEXTS.taskReminders.description}
          checked={form.taskReminders}
          disabled={off}
          onChange={(v) => set("taskReminders", v)}
        />
      </Panel>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button type="submit" disabled={!diff.canSave || saving} className="sm:w-auto">
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
        <div className="min-w-0 text-sm" role="status" aria-live="polite">
          {notice ? <span className="text-ok">{notice}</span> : !diff.changed ? <span className="text-muted-foreground">Aucune modification.</span> : null}
        </div>
        {error && (
          <p role="alert" className="min-w-0 text-sm break-words text-destructive">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}

/** Réglages d'alertes d'un site : interrupteur général, un interrupteur et ses seuils par règle, étiquette prioritaire, rappels. */
export function AlertSettingsPanel({ api }: { api: AlertSettingsApi }) {
  const [saved, setSaved] = useState<SiteAlertSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    api
      .getSettings()
      .then((s) => {
        if (current) setSaved(s);
      })
      .catch((e: unknown) => {
        if (current && !isAbortError(e)) setError(messageOf(e, LOAD_ERROR));
      });
    return () => {
      current = false;
    };
  }, [api, reload]);

  if (error) {
    return (
      <div role="alert" className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
        <p className="break-words">{error}</p>
        <Button type="button" variant="outline" onClick={() => {
            setError(null);
            setReload((n) => n + 1);
          }}>
          Réessayer
        </Button>
      </div>
    );
  }

  if (!saved) {
    return (
      <div role="status" aria-busy="true" aria-label="Chargement des réglages des alertes" className="space-y-3">
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-20 w-full rounded-xl" />
      </div>
    );
  }

  return <AlertSettingsForm saved={saved} api={api} onSaved={setSaved} />;
}
