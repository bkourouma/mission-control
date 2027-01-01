"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";
import { useActionLock } from "@/components/seo/actions/action-lock";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Panel } from "@/components/seo/rank/panel";
import { isAbortError } from "@/components/seo/writing/service-error";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_REPORT_RECIPIENTS,
  PERIOD_PRESETS,
  PERIOD_PRESET_LABELS,
  REPORT_SCHEDULES,
  REPORT_SCHEDULE_LABELS,
  type PeriodPreset,
  type ReportSchedule,
  type SeoReportDto,
} from "@/lib/seo/reports/types";
import type { ReportsCrudApi, SenderAccount } from "./api-types";
import {
  addRecipients,
  changePeriod,
  changeSchedule,
  draftFromReport,
  isDirty,
  nextProductionText,
  removeRecipient,
  sendEffect,
  senderOptionLabel,
  sendWarnings,
  validateUpdate,
} from "./send-settings-logic";

type Senders = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; accounts: SenderAccount[] };

/** Réglages d'envoi d'un rapport : rythme, période, destinataires, compte expéditeur, envoi automatique. */
export function SendSettings({ report, api, onSaved }: { report: SeoReportDto; api: ReportsCrudApi; onSaved?: (report: SeoReportDto) => void }) {
  const ids = { schedule: useId(), period: useId(), recipients: useId(), recipientsHelp: useId(), sender: useId(), auto: useId(), autoHelp: useId() };
  // Référence enregistrée : mise à jour après chaque enregistrement pour que « rien n'a changé » reste juste.
  const [saved, setSaved] = useState(report);
  const [draft, setDraft] = useState(() => draftFromReport(report));
  const [pending, setPending] = useState("");
  const [addErrors, setAddErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [senders, setSenders] = useState<Senders>({ state: "loading" });
  const [now] = useState(() => new Date());
  const lock = useActionLock();

  useEffect(() => {
    let active = true;
    api
      .listSenderAccounts()
      .then((accounts) => {
        if (active) setSenders({ state: "ready", accounts });
      })
      .catch((e: unknown) => {
        if (!active || isAbortError(e)) return;
        setSenders({ state: "error", message: messageEchec(e, "Les comptes e-mail n'ont pas pu être chargés.") });
      });
    return () => {
      active = false;
    };
  }, [api]);

  const dirty = isDirty(saved, draft) || pending.trim() !== "";
  const warnings = sendWarnings(draft);
  const nextText = useMemo(() => nextProductionText(draft.schedule, now), [draft.schedule, now]);
  const accounts = senders.state === "ready" ? senders.accounts : [];
  const unknownSender = draft.senderAccountId !== null && senders.state === "ready" && !accounts.some((a) => a.id === draft.senderAccountId);

  const sender = accounts.find((a) => a.id === draft.senderAccountId);
  const effect = sendEffect(draft, sender ? senderOptionLabel(sender) : unknownSender ? "compte indisponible" : null);

  function touch() {
    setDone(false);
    setError(null);
  }

  function addPending() {
    touch();
    const result = addRecipients(draft.recipients, pending);
    setDraft((d) => ({ ...d, recipients: result.recipients }));
    setAddErrors(result.errors);
    // Les adresses valides sont devenues des pastilles : on ne garde dans la zone que ce qui reste à corriger.
    if (result.errors.length === 0) setPending("");
  }

  async function save() {
    touch();
    // Une saisie non validée par « Ajouter » est prise en compte ; une adresse invalide bloque l'enregistrement.
    let candidate = draft;
    if (pending.trim() !== "") {
      const result = addRecipients(draft.recipients, pending);
      setAddErrors(result.errors);
      if (result.errors.length) {
        setDraft((d) => ({ ...d, recipients: result.recipients }));
        return;
      }
      candidate = { ...draft, recipients: result.recipients };
      setDraft(candidate);
      setPending("");
    }
    const check = validateUpdate(candidate);
    if (!check.ok) {
      setError(check.message);
      return;
    }
    if (!lock.acquire()) return;
    setBusy(true);
    try {
      const updated = await api.updateReport(saved.id, check.update);
      setSaved(updated);
      setDraft((d) => ({ ...draftFromReport(updated), periodTouched: d.periodTouched }));
      setDone(true);
      onSaved?.(updated);
    } catch (e) {
      setError(messageEchec(e, "Les réglages n'ont pas pu être enregistrés."));
    } finally {
      lock.release();
      setBusy(false);
    }
  }

  return (
    <Panel title="Réglages d'envoi" description="Quand le rapport est produit, à qui il est envoyé et depuis quel compte.">
      <form
        className="space-y-5"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty && !busy) void save();
        }}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={ids.schedule}>Rythme</Label>
            <NativeSelect
              id={ids.schedule}
              value={draft.schedule}
              onChange={(e) => {
                touch();
                setDraft((d) => changeSchedule(d, e.target.value as ReportSchedule));
              }}
            >
              {REPORT_SCHEDULES.map((s) => (
                <option key={s} value={s}>
                  {REPORT_SCHEDULE_LABELS[s]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={ids.period}>Période du rapport</Label>
            <NativeSelect
              id={ids.period}
              value={draft.periodPreset}
              onChange={(e) => {
                touch();
                setDraft((d) => changePeriod(d, e.target.value as PeriodPreset));
              }}
            >
              {PERIOD_PRESETS.map((p) => (
                <option key={p} value={p}>
                  {PERIOD_PRESET_LABELS[p]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">{nextText}</p>

        <div className="space-y-2">
          <Label htmlFor={ids.recipients}>Destinataires</Label>
          <Textarea
            id={ids.recipients}
            value={pending}
            rows={3}
            placeholder="prenom@exemple.fr"
            aria-describedby={ids.recipientsHelp}
            onChange={(e) => {
              touch();
              setPending(e.target.value);
            }}
          />
          <p id={ids.recipientsHelp} className="text-xs text-muted-foreground">
            Une adresse par ligne ou séparées par des virgules. {draft.recipients.length} sur {MAX_REPORT_RECIPIENTS} destinataires.
          </p>
          <Button type="button" variant="outline" size="sm" disabled={pending.trim() === ""} onClick={addPending}>
            Ajouter les adresses
          </Button>
          {addErrors.length > 0 && (
            <ul role="alert" className="space-y-1 text-sm text-destructive">
              {addErrors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
          {draft.recipients.length > 0 ? (
            <ul aria-label="Destinataires du rapport" className="flex flex-wrap gap-2">
              {draft.recipients.map((address) => (
                <li key={address} className="flex max-w-full items-center gap-1 rounded-full border border-border bg-muted py-0.5 pr-0.5 pl-3 text-sm">
                  <span className="min-w-0 break-all">{address}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Retirer ${address}`}
                    onClick={() => {
                      touch();
                      setDraft((d) => ({ ...d, recipients: removeRecipient(d.recipients, address) }));
                    }}
                  >
                    <span aria-hidden="true">×</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Aucun destinataire pour l&apos;instant.</p>
          )}
        </div>

        <div className="space-y-1.5 md:max-w-md">
          <Label htmlFor={ids.sender}>Compte expéditeur</Label>
          <NativeSelect
            id={ids.sender}
            value={draft.senderAccountId ?? ""}
            disabled={senders.state === "loading"}
            onChange={(e) => {
              touch();
              setDraft((d) => ({ ...d, senderAccountId: e.target.value || null }));
            }}
          >
            <option value="">Aucun compte choisi</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {senderOptionLabel(a)}
              </option>
            ))}
            {unknownSender && <option value={draft.senderAccountId ?? ""}>Compte indisponible</option>}
          </NativeSelect>
          {senders.state === "loading" && <p className="text-xs text-muted-foreground">Chargement des comptes…</p>}
          {senders.state === "error" && (
            <p role="alert" className="text-sm text-destructive">
              {senders.message}
            </p>
          )}
          {senders.state === "ready" && accounts.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Aucun compte e-mail n&apos;est activé. Ajoutez-en un depuis la page{" "}
              <Link href="/accounts" className="underline underline-offset-4 hover:text-foreground">
                Comptes
              </Link>{" "}
              pour pouvoir envoyer vos rapports.
            </p>
          )}
        </div>

        <div className="flex items-start gap-3">
          <Switch
            id={ids.auto}
            checked={draft.autoSend}
            aria-describedby={ids.autoHelp}
            onCheckedChange={(checked) => {
              touch();
              setDraft((d) => ({ ...d, autoSend: checked }));
            }}
          />
          <div className="min-w-0 space-y-1">
            <Label htmlFor={ids.auto}>Envoi automatique</Label>
            <p id={ids.autoHelp} className="text-sm text-muted-foreground">
              {draft.autoSend ? "Activé : le rapport part dès qu'il est produit." : "Désactivé : le rapport reste en brouillon jusqu'à un envoi manuel."}
            </p>
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="space-y-2">
            {warnings.map((w) => (
              <div key={w} role="note">
                <Alert variant="warning" role="none">
                  <strong className="font-medium">Attention : </strong>
                  {w}
                </Alert>
              </div>
            ))}
          </div>
        )}

        <Alert variant="info" role="none" title="Ce qui sera envoyé">
          <ul className="space-y-1">
            {effect.map((line) => (
              <li key={line} className="break-words">
                {line}
              </li>
            ))}
          </ul>
          {dirty && <p className="mt-2 font-medium">Prend effet après « Enregistrer les réglages ».</p>}
        </Alert>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="text-sm text-success">
            Réglages enregistrés.
          </p>
        )}
        <Button type="submit" disabled={!dirty || busy}>
          {busy ? "Enregistrement…" : "Enregistrer les réglages"}
        </Button>
      </form>
    </Panel>
  );
}
