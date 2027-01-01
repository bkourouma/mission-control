"use client";

import { MessageSquare, Plus, Send } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { compte } from "@/components/crm/crm-format";
import { DIALOG_BODY, DIALOG_FORM, DIALOG_SHELL } from "@/components/crm/event-ui";
import { Field } from "@/components/crm/parts";
import { BODY_MAX, insertToken, sendCounts, SUBJECT_MAX } from "@/components/crm/send-logic";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import {
  AUDIENCE_LABEL,
  AUDIENCE_STATUSES,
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
      <DialogContent className={`${DIALOG_SHELL} sm:max-w-2xl`}>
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
  // Dernier champ de texte utilisé : c'est là qu'une variable s'insère.
  const lastField = useRef<"subject" | "body">("body");
  // Tant qu'un champ n'a pas eu le focus, son curseur ne veut rien dire : on insère à la fin.
  const focused = useRef({ subject: false, body: false });
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  // Comptes email configurés dans Mission Control
  const emailAccounts = (stats?.accounts ?? []).filter((a) => a.enabled);
  const [chosenAccount, setAccountId] = useState("");
  // Les comptes peuvent arriver après l'ouverture : sans choix explicite, on prend le premier, celui que la liste affiche.
  const accountId = chosenAccount || emailAccounts[0]?.id || "";

  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [lastResult, setLastResult] = useState<SendResultDto | null>(null);

  const onKindChange = (k: MessageKindKey) => {
    setKind(k);
    setAudience(DEFAULT_AUDIENCE[k]);
    setSubject(DEFAULT_TEMPLATES[k].subject);
    setBody(DEFAULT_TEMPLATES[k].body);
  };

  const insertVar = (name: string) => {
    const target = lastField.current;
    const el = target === "subject" ? subjectRef.current : bodyRef.current;
    if (!el) return;
    const token = `{{${name}}}`;
    const max = target === "subject" ? SUBJECT_MAX : BODY_MAX;
    const next = insertToken({ value: el.value, token, focused: focused.current[target], selectionStart: el.selectionStart, selectionEnd: el.selectionEnd, maxLength: max });
    if (!next) {
      const where = target === "subject" ? "L'objet" : "Le message";
      toast.error(`${where} ne peut pas dépasser ${max.toLocaleString("fr-FR")} caractères : raccourcissez-le avant d'insérer cette information.`);
      return;
    }
    (target === "subject" ? setSubject : setBody)(next.value);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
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
        if (res.sent > 0) parts.push(compte(res.sent, "e-mail envoyé", "e-mails envoyés"));
        if (res.simulated > 0) parts.push(compte(res.simulated, "e-mail simulé", "e-mails simulés"));
        if (res.failed > 0) parts.push(compte(res.failed, "échec", "échecs"));
        if (res.skippedAlready > 0) parts.push(compte(res.skippedAlready, "déjà contacté", "déjà contactés"));
        if (res.skippedNoEmail > 0) parts.push(`${res.skippedNoEmail} sans e-mail`);
        if (res.remaining > 0) parts.push(`${compte(res.remaining, "restant", "restants")} : relancez l'envoi`);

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

  // Récapitulatif à l'écran : mêmes exclusions que l'envoi (désinscrits, sans adresse). Le serveur reste seul juge
  // (il ignore aussi ceux qui ont déjà reçu ce message).
  const restricted = Boolean(initialGuestIds && initialGuestIds.length > 0);
  const inAudience = guests.filter((g) => AUDIENCE_STATUSES[audience].includes(g.status) && (!restricted || initialGuestIds!.includes(g.id)));
  const reachable = inAudience.filter((g) => !g.optedOut && (channel === "EMAIL" ? g.email : g.phone));
  const unreachable = inAudience.length - reachable.length;
  const counts = sendCounts(reachable.length);

  const missingLink = kind === "INVITATION" && !body.includes("{{lien}}");
  const blocked = (channel === "EMAIL" && !accountId) || !subject.trim() || !body.trim();
  const channelLabel = channel === "EMAIL" ? "e-mail" : "WhatsApp";

  return (
    // Pas d'envoi par la touche Entrée : l'envoi réel demande un clic sur son bouton.
    <form onSubmit={(e) => e.preventDefault()} className={DIALOG_FORM}>
      <DialogHeader>
        <DialogTitle className="break-words">Envoyer un message — {event.title}</DialogTitle>
        <DialogDescription>Invitations avec un lien de réponse personnel, rappels ou remerciements.</DialogDescription>
      </DialogHeader>

      <div className={DIALOG_BODY}>
        <Step n={1} title="Destinataires">
          <div className="grid gap-3 sm:grid-cols-3">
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
              <NativeSelect id="msg-audience" value={audience} onChange={(e) => setAudience(e.target.value as AudienceKey)} disabled={restricted}>
                {AUDIENCES.map((a) => (
                  <option key={a} value={a}>
                    {AUDIENCE_LABEL[a]}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Canal d'envoi" htmlFor="msg-channel">
              <NativeSelect id="msg-channel" value={channel} onChange={(e) => setChannel(e.target.value as "EMAIL" | "WHATSAPP")}>
                <option value="EMAIL">E-mail</option>
                <option value="WHATSAPP">WhatsApp</option>
              </NativeSelect>
            </Field>
          </div>

          {channel === "EMAIL" ? (
            emailAccounts.length === 0 ? (
              <Alert variant="warning" title="Aucun compte e-mail pour envoyer">
                <Link href="/accounts" className="underline">Ajoutez-en un dans « Comptes »</Link>, puis revenez ici.
              </Alert>
            ) : (
              <Field label="Compte expéditeur" htmlFor="msg-account">
                <NativeSelect id="msg-account" value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
                  {emailAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.label} ({acc.email})
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )
          ) : (
            <p className="type-caption flex items-start gap-2 text-muted-foreground">
              <MessageSquare className="size-4 shrink-0" aria-hidden />
              L&apos;envoi passe par votre passerelle WhatsApp, réglée sur le serveur.
            </p>
          )}
        </Step>

        <Step n={2} title="Message">
          <Field label="Objet du message" htmlFor="msg-subject">
            <Input id="msg-subject" ref={subjectRef} value={subject} onFocus={() => {
              lastField.current = "subject";
              focused.current.subject = true;
            }} onChange={(e) => setSubject(e.target.value)} required maxLength={SUBJECT_MAX} />
          </Field>

          <Field label="Corps du message" htmlFor="msg-body">
            <Textarea
              id="msg-body"
              ref={bodyRef}
              value={body}
              onFocus={() => {
                lastField.current = "body";
                focused.current.body = true;
              }}
              onChange={(e) => setBody(e.target.value)}
              required
              rows={9}
              aria-invalid={missingLink ? true : undefined}
              aria-describedby={missingLink ? "msg-body-error msg-vars" : "msg-vars"}
            />
            {missingLink && (
              <p id="msg-body-error" role="alert" className="type-caption text-destructive">
                Il manque <code className="font-semibold">{"{{lien}}"}</code> : sans lui, l&apos;invité ne peut pas répondre. Ajoutez « Lien de réponse personnel » ci-dessous.
              </p>
            )}
          </Field>

          <div className="space-y-1.5">
            <p id="msg-vars" className="type-caption text-muted-foreground">
              Insérer une information personnalisée (remplacée pour chaque invité) :
            </p>
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_VARIABLES.map((v) => (
                <Button key={v.name} type="button" size="xs" variant="secondary" onClick={() => insertVar(v.name)} title={`Insérer {{${v.name}}}`}>
                  <Plus data-icon="inline-start" /> {v.label}
                </Button>
              ))}
            </div>
          </div>
        </Step>

        <Step n={3} title="Vérifier avant d'envoyer">
          <dl className="grid gap-x-4 gap-y-1 rounded-lg bg-surface-sunken p-3 text-sm grid-cols-[minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1fr)]">
            <dt className="text-muted-foreground">Qui</dt>
            <dd>
              {AUDIENCE_LABEL[audience]}
              {restricted ? " (invités choisis)" : ""}
            </dd>
            <dt className="text-muted-foreground">Combien</dt>
            <dd>
              <strong>{reachable.length}</strong> {counts.summary}
              {unreachable > 0 ? ` · ${unreachable} sans ${channel === "EMAIL" ? "e-mail" : "numéro"} ou ${unreachable > 1 ? "désinscrits" : "désinscrit"}` : ""}
              <span className="type-caption block text-muted-foreground">
                Ceux qui ont déjà reçu ce message sont ignorés.{counts.capped ? " Relancez l'envoi ensuite pour les suivants." : ""}
              </span>
            </dd>
            <dt className="text-muted-foreground">Comment</dt>
            <dd className="break-all">
              {channel === "EMAIL" ? `E-mail depuis ${emailAccounts.find((a) => a.id === accountId)?.email ?? "—"}` : "WhatsApp"}
            </dd>
            <dt className="text-muted-foreground">Quoi</dt>
            <dd className="[overflow-wrap:anywhere]">
              {MESSAGE_KIND_LABEL[kind]} : « {subject} »
            </dd>
          </dl>
          {event.status === "CANCELLED" && (kind === "INVITATION" || kind === "REMINDER") && (
            <Alert variant="warning">Cet événement est annulé : aucune invitation ni rappel ne peut partir.</Alert>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => void doSend(true)} disabled={busy || blocked} loading={testing}>
            {testing ? "Envoi du test..." : "M’envoyer un test"}
          </Button>
        </Step>

        {lastResult && (
          <div role="status" aria-live="polite" className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-xs">
            <p className="font-semibold">Dernier résultat d&apos;envoi :</p>
            <div className="flex flex-wrap gap-3">
              <span>Envoyés : {lastResult.sent}</span>
              <span>Simulés : {lastResult.simulated}</span>
              <span>Échecs : {lastResult.failed}</span>
              <span>Ignorés (déjà envoyés) : {lastResult.skippedAlready}</span>
              <span>Sans e-mail : {lastResult.skippedNoEmail}</span>
            </div>
            {lastResult.firstError && <p className="mt-1 break-words text-destructive">Erreur : {lastResult.firstError}</p>}
          </div>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy || testing}>
          Fermer
        </Button>
        <Button type="button" onClick={() => void doSend(false)} disabled={testing || blocked || missingLink} loading={busy} className="h-auto min-h-8 py-1.5 whitespace-normal pointer-coarse:min-h-11">
          <Send data-icon="inline-start" />
          {busy ? "Envoi en cours..." : `Envoyer par ${channelLabel} (${counts.button})`}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="type-card-title flex items-center gap-2">
        <span aria-hidden className="flex size-6 items-center justify-center rounded-full bg-muted text-xs tabular-nums">
          {n}
        </span>
        {title}
      </h3>
      {children}
    </section>
  );
}
