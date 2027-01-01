"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Panel } from "@/components/seo/rank/panel";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ALERT_SWITCH_TEXTS, type AlertSwitchKey, type SiteAlertSettings } from "@/lib/seo/alerts/types";
import { cn } from "@/lib/utils";
import type { AlertEmailSettings } from "@/lib/seo/alerts/email-logic";
import type { AlertSettingsApi } from "./api-types";
import { diffEmail, emailToForm, type EmailForm } from "./email-form-logic";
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
const EMAIL_LOAD_ERROR = "Les réglages des alertes par e-mail n'ont pas pu être chargés. Réessayez dans un instant.";
const EMAIL_SAVE_ERROR = "Les réglages des alertes par e-mail n'ont pas pu être enregistrés. Réessayez dans un instant.";
const SAVE_ERROR = "Les réglages n'ont pas pu être enregistrés. Réessayez dans un instant.";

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
      <FieldError id={`${id}-e`}>{error}</FieldError>
    </div>
  );
}

export function AlertSettingsForm({ saved, api, onSaved }: { saved: SiteAlertSettings; api: AlertSettingsApi; onSaved: (s: SiteAlertSettings) => void }) {
  const [form, setForm] = useState<SettingsForm>(() => settingsToForm(saved));
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const lock = useActionLock();
  const tagId = useId();
  const diff = useMemo(() => diffSettings(saved, form), [saved, form]);
  const off = !form.enabled;

  const set = <K extends keyof SettingsForm>(key: K, value: SettingsForm[K]) => {
    setNotice("");
    setError("");
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function save() {
    if (!diff.canSave || saving || !lock.acquire()) return;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const result = await api.saveSettings(diff.update);
      onSaved(result);
      setForm(settingsToForm(result));
      setNotice("Réglages enregistrés.");
    } catch (e) {
      if (!isAbortError(e)) setError(messageEchec(e, SAVE_ERROR));
    } finally {
      lock.release();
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
      <Alert variant="info" role="none" title="Ce que font ces réglages">
        Ils choisissent les alertes créées pour ce site. Ces alertes peuvent vous être envoyées par WhatsApp et, si vous l&apos;activez plus bas, par e-mail.
        Vos changements ne prennent effet qu&apos;après « Enregistrer ».{off ? " Les réglages grisés se modifient quand « Alertes de ce site » est activé." : ""}
      </Alert>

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
            <FieldError id={`${tagId}-e`}>{diff.errors.priorityTag}</FieldError>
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
        <Button type="submit" loading={saving} disabled={!diff.canSave} className="sm:w-auto">
          {saving ? "Enregistrement…" : "Enregistrer"}
        </Button>
        <div className="min-w-0 text-sm" role="status" aria-live="polite">
          {notice ? <span className="text-success">{notice}</span> : !diff.changed ? <span className="text-muted-foreground">Aucune modification.</span> : null}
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

/** Alertes par e-mail du site : case, adresse du destinataire (validée avant l'envoi), notes sur l'expéditeur et les heures calmes. */
export function AlertEmailForm({ saved, api, onSaved }: { saved: AlertEmailSettings; api: AlertSettingsApi; onSaved: (s: AlertEmailSettings) => void }) {
  const [form, setForm] = useState<EmailForm>(() => emailToForm(saved));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const lock = useActionLock();
  const addressId = useId();
  const diff = useMemo(() => diffEmail(saved, form), [saved, form]);
  // Le message près du champ n'apparaît qu'après une première saisie, un enregistrement tenté ou une activation.
  const fieldError = diff.error && (touched || form.enabled) ? diff.error : null;

  const set = (patch: Partial<EmailForm>) => {
    setNotice("");
    setError("");
    setForm((f) => ({ ...f, ...patch }));
  };

  async function save() {
    setTouched(true);
    if (!diff.canSave || !diff.update || saving || !lock.acquire()) return;
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const result = await api.saveEmailSettings(diff.update);
      onSaved(result);
      setForm(emailToForm(result));
      setTouched(false);
      setNotice("Réglages e-mail enregistrés.");
    } catch (e) {
      if (!isAbortError(e)) setError(messageEchec(e, EMAIL_SAVE_ERROR));
    } finally {
      lock.release();
      setSaving(false);
    }
  }

  return (
    <form
      noValidate
      className="min-w-0 space-y-4"
      aria-label="Alertes par e-mail du site"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Panel title="Alertes par e-mail" description="Recevez aussi par e-mail les alertes de ce site. Cette option est désactivée par défaut.">
        <div className="divide-y divide-border">
          <SwitchRow
            label="Recevoir aussi les alertes par e-mail"
            description="Un seul e-mail par passage, qui regroupe les alertes récentes (cinq détaillées au plus, les autres résumées en une ligne)."
            checked={form.enabled}
            onChange={(v) => set({ enabled: v })}
          />
          <div className="min-w-0 space-y-2 py-3">
            <Label htmlFor={addressId}>Adresse du destinataire</Label>
            <Input
              id={addressId}
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={254}
              placeholder="nom@exemple.com"
              value={form.to}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={`${addressId}-h${fieldError ? ` ${addressId}-e` : ""}`}
              className="sm:max-w-md"
              onChange={(e) => set({ to: e.target.value })}
              onBlur={() => setTouched(true)}
            />
            <p id={`${addressId}-h`} className="text-sm text-muted-foreground">
              Une seule adresse. Sans adresse valide, aucun e-mail n&apos;est envoyé, même si la case est cochée.
            </p>
            <FieldError id={`${addressId}-e`}>{fieldError}</FieldError>
          </div>
          <div className="min-w-0 space-y-1 py-3 text-sm text-muted-foreground">
            <p>Les e-mails partent du compte expéditeur utilisé pour les rapports de ce site. Sans rapport configuré, aucun e-mail n&apos;est envoyé.</p>
            <p>
              Les e-mails suivent les mêmes réglages que WhatsApp : l&apos;interrupteur « Alertes de ce site », les types d&apos;alertes cochés plus haut et
              le réglage « Alertes SEO » de la page Alertes. Les hausses inhabituelles du trafic ne sont jamais envoyées : elles restent visibles dans la
              liste des alertes.
            </p>
            <p>À l&apos;activation, le premier e-mail reprend aussi les alertes encore ouvertes des 12 dernières heures.</p>
            <p>Comme pour WhatsApp, rien n&apos;est envoyé pendant les heures calmes : les alertes attendent la fin de la plage, puis partent dans un seul message.</p>
          </div>
        </div>
      </Panel>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button type="submit" variant="outline" loading={saving} disabled={!diff.canSave} className="sm:w-auto">
          {saving ? "Enregistrement…" : "Enregistrer l'e-mail"}
        </Button>
        <div className="min-w-0 text-sm" role="status" aria-live="polite">
          {notice ? <span className="text-success">{notice}</span> : !diff.changed ? <span className="text-muted-foreground">Aucune modification.</span> : null}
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

/** Charge les réglages d'e-mail du site (états chargement et erreur) puis affiche le formulaire. */
export function AlertEmailSection({ api }: { api: AlertSettingsApi }) {
  const [saved, setSaved] = useState<AlertEmailSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    api
      .getEmailSettings()
      .then((s) => {
        if (current) setSaved(s);
      })
      .catch((e: unknown) => {
        if (current && !isAbortError(e)) setError(messageEchec(e, EMAIL_LOAD_ERROR));
      });
    return () => {
      current = false;
    };
  }, [api, reload]);

  if (error) {
    return (
      <ErrorState
        title="Les réglages des e-mails n'ont pas pu être chargés"
        description={error}
        onRetry={() => {
          setError(null);
          setReload((n) => n + 1);
        }}
      />
    );
  }

  if (!saved) {
    return (
      <div role="status" aria-busy="true" aria-label="Chargement des réglages des alertes par e-mail" className="space-y-3">
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }
  return <AlertEmailForm saved={saved} api={api} onSaved={setSaved} />;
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
        if (current && !isAbortError(e)) setError(messageEchec(e, LOAD_ERROR));
      });
    return () => {
      current = false;
    };
  }, [api, reload]);

  if (error) {
    return (
      <ErrorState
        title="Les réglages n'ont pas pu être chargés"
        description={error}
        onRetry={() => {
          setError(null);
          setReload((n) => n + 1);
        }}
      />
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

  return (
    <div className="min-w-0 space-y-4">
      <AlertSettingsForm saved={saved} api={api} onSaved={setSaved} />
      <AlertEmailSection api={api} />
    </div>
  );
}
