"use client";

import { Check, Copy, Loader2, Mail, MessageSquare, Send, Sparkles } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Field } from "@/components/crm/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import {
  AUDIENCE_LABEL,
  AUDIENCES,
  DEFAULT_AUDIENCE,
  DEFAULT_TEMPLATES,
  MESSAGE_KIND_LABEL,
  MESSAGE_KINDS,
  TEMPLATE_VARIABLES,
  type AudienceKey,
  type MessageKindKey,
} from "@/lib/crm/core";
import type { EventDto, GuestDto, SendResultDto } from "@/lib/crm/dto";
import { useInvalidateCrm } from "@/lib/crm-hooks";
import { useStats } from "@/lib/hooks";

export function SendDialog({
  open,
  onOpenChange,
  event,
  guests = [],
  initialKind = "INVITATION",
  initialGuestIds,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  event: EventDto;
  guests?: GuestDto[];
  initialKind?: MessageKindKey;
  initialGuestIds?: string[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {open && (
          <SendForm
            event={event}
            guests={guests}
            initialKind={initialKind}
            initialGuestIds={initialGuestIds}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SendForm({
  event,
  guests,
  initialKind,
  initialGuestIds,
  onClose,
}: {
  event: EventDto;
  guests: GuestDto[];
  initialKind: MessageKindKey;
  initialGuestIds?: string[];
  onClose: () => void;
}) {
  const { data: stats } = useStats();
  const invalidate = useInvalidateCrm();
  const [kind, setKind] = useState<MessageKindKey>(initialKind);
  const [channel, setChannel] = useState<"EMAIL" | "WHATSAPP">("EMAIL");
  const [audience, setAudience] = useState<AudienceKey>(DEFAULT_AUDIENCE[initialKind]);
  const [subject, setSubject] = useState(DEFAULT_TEMPLATES[initialKind].subject);
  const [body, setBody] = useState(DEFAULT_TEMPLATES[initialKind].body);
  const [copiedVar, setCopiedVar] = useState<string | null>(null);

  // Comptes email configurés dans Mission Control
  const emailAccounts = (stats?.accounts ?? []).filter((a) => a.enabled);
  const [accountId, setAccountId] = useState(() => emailAccounts[0]?.id ?? "");

  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [lastResult, setLastResult] = useState<SendResultDto | null>(null);

  const onKindChange = (k: MessageKindKey) => {
    setKind(k);
    setAudience(DEFAULT_AUDIENCE[k]);
    setSubject(DEFAULT_TEMPLATES[k].subject);
    setBody(DEFAULT_TEMPLATES[k].body);
  };

  const copyVar = (vName: string) => {
    navigator.clipboard
      .writeText(`{{${vName}}}`)
      .then(() => {
        setCopiedVar(vName);
        toast.success(`{{${vName}}} copié`);
        setTimeout(() => setCopiedVar(null), 1500);
      })
      .catch(() => toast.error("Copie impossible : sélectionnez la variable à la main."));
  };

  const doSend = async (isTest: boolean) => {
    if (channel === "EMAIL" && !accountId) {
      toast.error("Veuillez sélectionner un compte e-mail expéditeur");
      return;
    }
    if (isTest) setTesting(true);
    else setBusy(true);

    try {
      const payload = {
        kind,
        channel,
        audience,
        accountId: channel === "EMAIL" ? accountId : undefined,
        subject,
        body,
        guestIds: initialGuestIds && initialGuestIds.length > 0 ? initialGuestIds : undefined,
        test: isTest,
      };

      const res = await api<SendResultDto>(`/api/events/${event.id}/send`, {
        method: "POST",
        body: payload,
      });

      setLastResult(res);
      invalidate();

      if (isTest) {
        if (res.firstError) toast.error(`Échec du test : ${res.firstError}`);
        else toast.success("E-mail de test envoyé à votre compte !");
      } else {
        const parts: string[] = [];
        if (res.sent > 0) parts.push(`${res.sent} e-mail(s) envoyé(s)`);
        if (res.simulated > 0) parts.push(`${res.simulated} e-mail(s) simulé(s)`);
        if (res.failed > 0) parts.push(`${res.failed} échec(s)`);
        if (res.skippedAlready > 0) parts.push(`${res.skippedAlready} déjà contacté(s)`);
        if (res.skippedNoEmail > 0) parts.push(`${res.skippedNoEmail} sans e-mail`);

        toast.info(parts.join(" · ") || "Envoi terminé");
        if (res.sent > 0 || res.simulated > 0) {
          onClose();
        }
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      setTesting(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void doSend(false);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Mail className="size-5 text-primary" />
          Envoyer un message — {event.title}
        </DialogTitle>
        <DialogDescription>
          Envoi d&apos;invitations personnalisées avec lien individuel de RSVP, rappels ou remerciements.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Canal d'envoi" htmlFor="msg-channel">
          <NativeSelect id="msg-channel" value={channel} onChange={(e) => setChannel(e.target.value as "EMAIL" | "WHATSAPP")}>
            <option value="EMAIL">E-mail</option>
            <option value="WHATSAPP">WhatsApp (Passerelle)</option>
          </NativeSelect>
        </Field>

        <Field label="Type de message" htmlFor="msg-kind">
          <NativeSelect id="msg-kind" value={kind} onChange={(e) => onKindChange(e.target.value as MessageKindKey)}>
            {MESSAGE_KINDS.map((k) => (
              <option key={k} value={k}>
                {MESSAGE_KIND_LABEL[k]}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field label="Cible des destinataires" htmlFor="msg-audience">
          <NativeSelect
            id="msg-audience"
            value={audience}
            onChange={(e) => setAudience(e.target.value as AudienceKey)}
            disabled={Boolean(initialGuestIds && initialGuestIds.length > 0)}
          >
            {AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {AUDIENCE_LABEL[a]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>

      {channel === "EMAIL" ? (
        <Field label="Compte expéditeur (Mission Control)" htmlFor="msg-account">
          {emailAccounts.length === 0 ? (
            <p role="alert" className="text-xs text-destructive">
              Aucun compte e-mail configuré dans Mission Control. Rendez-vous dans la section &quot;Comptes&quot; pour en ajouter un.
            </p>
          ) : (
            <NativeSelect id="msg-account" value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
              {emailAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.label} ({acc.email})
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      ) : (
        <div className="rounded-lg border border-border bg-muted/30 p-2.5 text-xs text-muted-foreground flex items-center gap-2">
          <MessageSquare className="size-4 text-ok shrink-0" />
          <span>Envoi direct via votre passerelle WhatsApp (Evolution API, Twilio, Baileys ou script OpenClaw configuré dans .env).</span>
        </div>
      )}

      <Field label="Objet du message" htmlFor="msg-subject">
        <Input id="msg-subject" value={subject} onChange={(e) => setSubject(e.target.value)} required maxLength={200} />
      </Field>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <label htmlFor="msg-body" className="text-sm font-medium">
            Corps du message
          </label>
          <span className="text-xs text-muted-foreground flex items-center gap-1">
            <Sparkles className="size-3 text-primary" /> Variables dynamiques
          </span>
        </div>

        <div className="mb-2 flex flex-wrap gap-1">
          {TEMPLATE_VARIABLES.map((v) => (
            <button
              key={v.name}
              type="button"
              onClick={() => copyVar(v.name)}
              className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground outline-none hover:bg-muted/80 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-9 pointer-coarse:px-3"
              title={`Clique pour copier {{${v.name}}}`}
              aria-label={`Copier la variable ${v.name}`}
            >
              {copiedVar === v.name ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
              {v.name}
            </button>
          ))}
        </div>

        <Textarea
          id="msg-body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          required
          rows={10}
          className="font-mono text-xs sm:text-sm"
          aria-invalid={kind === "INVITATION" && !body.includes("{{lien}}") ? true : undefined}
          aria-describedby={kind === "INVITATION" && !body.includes("{{lien}}") ? "msg-body-error" : undefined}
        />
        {kind === "INVITATION" && !body.includes("{{lien}}") && (
          <p id="msg-body-error" role="alert" className="mt-1 text-xs text-destructive">
            Attention : la variable <code className="font-bold">{"{{lien}}"}</code> est requise dans une invitation pour que le prospect puisse répondre.
          </p>
        )}
      </div>

      {lastResult && (
        <div role="status" aria-live="polite" className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1">
          <p className="font-semibold">Dernier résultat d&apos;envoi :</p>
          <div className="flex flex-wrap gap-3">
            <span>Envoyés : {lastResult.sent}</span>
            <span>Simulés : {lastResult.simulated}</span>
            <span>Échecs : {lastResult.failed}</span>
            <span>Ignorés (déjà envoyés) : {lastResult.skippedAlready}</span>
            <span>Sans e-mail : {lastResult.skippedNoEmail}</span>
          </div>
          {lastResult.firstError && (
            <p className="text-destructive font-mono text-[11px] mt-1">Erreur : {lastResult.firstError}</p>
          )}
        </div>
      )}

      <DialogFooter className="gap-2 sm:gap-0 pointer-coarse:flex-col">
        <Button
          type="button"
          variant="outline"
          onClick={() => void doSend(true)}
          disabled={busy || testing || (channel === "EMAIL" && !accountId) || !subject.trim() || !body.trim()}
        >
          {testing && <Loader2 className="animate-spin" data-icon="inline-start" />}
          {testing ? "Envoi du test..." : "M\u2019envoyer un test"}
        </Button>

        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy || testing}>
            Fermer
          </Button>
          <Button
            type="submit"
            disabled={busy || testing || (channel === "EMAIL" && !accountId) || !subject.trim() || !body.trim() || (kind === "INVITATION" && !body.includes("{{lien}}"))}
          >
            {busy ? (
              <>
                <Loader2 className="animate-spin" data-icon="inline-start" />
                Envoi en cours...
              </>
            ) : (
              <>
                <Send data-icon="inline-start" />
                Lancer l&apos;envoi
              </>
            )}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}
