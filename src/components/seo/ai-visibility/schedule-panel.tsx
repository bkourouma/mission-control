"use client";

import { AlertTriangle, CalendarClock, Loader2, Save } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { FREQUENCY_LABELS, maxDayFor, SCHEDULE_FREQUENCIES, WEEKDAY_LABELS, type ScheduleFrequency, type ScheduleResponse } from "@/lib/seo/ai-visibility/schedule-logic";
import { formatUsd } from "./logic";
import { describeSchedule, formatDateTimeFr, formFromSchedule, isDirty, validateForm, withFrequency, type ScheduleForm } from "./schedule-panel-logic";
import { plainMessage, statusMessage } from "./masked-message";

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/visibilite-ia/planification`;

async function call(siteId: string, init?: { method: "PUT"; body: unknown }): Promise<ScheduleResponse> {
  let res: Response;
  try {
    res = await fetch(base(siteId), {
      method: init?.method ?? "GET",
      cache: "no-store",
      headers: init ? { "Content-Type": "application/json" } : undefined,
      body: init ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new Error("Connexion impossible. Vérifiez votre réseau puis réessayez.");
  }
  if (!res.ok) {
    let message = "La planification n'a pas pu être traitée. Réessayez dans un instant.";
    try {
      const b = (await res.json()) as { error?: unknown };
      if (typeof b.error === "string" && b.error) message = plainMessage(b.error) ?? message;
      else message = statusMessage(res.status, message);
    } catch {
      message = statusMessage(res.status, message); // réponse non JSON
    }
    throw new Error(message);
  }
  try {
    return (await res.json()) as ScheduleResponse;
  } catch {
    throw new Error("Réponse du serveur illisible.");
  }
}

/** Planification des relevés : fréquence, jour, coût maximal. Charge et enregistre ses propres données. */
export function SchedulePanel({ siteId }: { siteId: string }) {
  const uid = useId();
  const [data, setData] = useState<ScheduleResponse | null>(null);
  const [form, setForm] = useState<ScheduleForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const alive = useRef(true);

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    alive.current = true;
    call(siteId).then(
      (r) => {
        if (!alive.current) return;
        setData(r);
        setForm(formFromSchedule(r.schedule));
      },
      (e: unknown) => {
        if (alive.current) setLoadError(e instanceof Error ? e.message : "Chargement impossible.");
      },
    );
    return () => {
      alive.current = false;
    };
  }, [siteId, attempt]);

  async function save() {
    if (!form) return;
    setSaved(false);
    const v = validateForm(form);
    if (!v.ok) {
      setSaveError(v.message);
      return;
    }
    setSaveError(null);
    setSaving(true);
    try {
      const r = await call(siteId, { method: "PUT", body: v.body });
      if (!alive.current) return;
      setData(r);
      setForm(formFromSchedule(r.schedule));
      setSaved(true);
    } catch (e) {
      if (alive.current) setSaveError(e instanceof Error ? e.message : "Enregistrement impossible.");
    } finally {
      if (alive.current) setSaving(false);
    }
  }

  const title = (
    <h2 id={`${uid}-title`} className="flex items-center gap-2 text-base font-semibold">
      <CalendarClock className="size-4" aria-hidden /> Relevés automatiques
    </h2>
  );

  if (loadError) {
    return (
      <section aria-labelledby={`${uid}-title`} className="rounded-xl border border-border bg-card p-4">
        {title}
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{loadError}</span>
        </p>
        <Button type="button" variant="outline" className="mt-3"
          onClick={() => {
            setLoadError(null);
            setAttempt((n) => n + 1);
          }}
        >
          Réessayer
        </Button>
      </section>
    );
  }

  if (!data || !form) {
    return (
      <section aria-labelledby={`${uid}-title`} aria-busy="true" className="rounded-xl border border-border bg-card p-4">
        {title}
        <p role="status" className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Chargement de la planification…
        </p>
      </section>
    );
  }

  const s = data.schedule;
  const last = formatDateTimeFr(s.lastRunAt);
  const next = formatDateTimeFr(s.nextRunAt);
  const dirty = isDirty(form, s);
  const active = form.frequency !== "none";
  const costMissing = active && form.cost.trim() === "";
  const errId = `${uid}-error`;
  const maxDay = maxDayFor(form.frequency);

  return (
    <section aria-labelledby={`${uid}-title`} className="rounded-xl border border-border bg-card p-4">
      {title}
      <p className="mt-1 text-sm text-muted-foreground">{describeSchedule(s)}</p>

      <form
        className="mt-3 space-y-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-freq`}>Fréquence</Label>
            <NativeSelect
              id={`${uid}-freq`}
              value={form.frequency}
              disabled={saving}
              onChange={(e) => {
                setSaved(false);
                setForm(withFrequency(form, e.target.value as ScheduleFrequency));
              }}
            >
              {SCHEDULE_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {FREQUENCY_LABELS[f]}
                </option>
              ))}
            </NativeSelect>
          </div>

          {active && (
            <div className="space-y-1.5">
              <Label htmlFor={`${uid}-day`}>{form.frequency === "weekly" ? "Jour de la semaine" : "Jour du mois"}</Label>
              <NativeSelect
                id={`${uid}-day`}
                value={form.day}
                disabled={saving}
                onChange={(e) => {
                  setSaved(false);
                  setForm({ ...form, day: Number(e.target.value) });
                }}
              >
                {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    {form.frequency === "weekly" ? WEEKDAY_LABELS[d - 1] : d}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-cost`}>Coût maximal par relevé ($)</Label>
            <Input
              id={`${uid}-cost`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="Par exemple 2,00"
              value={form.cost}
              disabled={saving}
              aria-invalid={saveError !== null && costMissing}
              aria-describedby={`${uid}-hint${saveError ? ` ${errId}` : ""}`}
              onChange={(e) => {
                setSaved(false);
                setForm({ ...form, cost: e.target.value });
              }}
            />
          </div>
        </div>

        <p id={`${uid}-hint`} className="text-xs text-muted-foreground">
          Aucun relevé automatique n&apos;est lancé sans coût maximal. Le plafond mensuel d&apos;IA reste appliqué.
          {data.remainingUsd !== null ? ` Il reste ${formatUsd(data.remainingUsd)} sur le plafond de ce mois.` : ""} Les relevés partent à 6 h (heure UTC) ; si le devis dépasse le coût maximal, le relevé n&apos;est pas lancé.
        </p>

        <FieldError id={errId}>{saveError}</FieldError>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" disabled={saving || !dirty}>
            {saving ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Save aria-hidden />} Enregistrer
          </Button>
          {saved && !dirty && (
            <p role="status" className="text-sm text-muted-foreground">
              Planification enregistrée.
            </p>
          )}
        </div>
      </form>

      {!s.exists ? (
        <p className="mt-4 text-sm text-muted-foreground">Aucune planification enregistrée pour ce site.</p>
      ) : (
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="font-medium">Dernier passage</dt>
          <dd className="text-muted-foreground">{last ?? "Aucun relevé automatique pour le moment."}</dd>
          <dt className="font-medium">Prochain passage</dt>
          <dd className="text-muted-foreground">{next ?? "Aucun : la planification est désactivée."}</dd>
          <dt className="font-medium">Dernière erreur</dt>
          <dd className={s.lastError ? "text-destructive" : "text-muted-foreground"}>{plainMessage(s.lastError) ?? "Aucune."}</dd>
        </dl>
      )}
    </section>
  );
}
