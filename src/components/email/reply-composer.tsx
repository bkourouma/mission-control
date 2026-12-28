"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Send, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { isSendShortcut } from "@/components/email/inbox-filters";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { bodyWithoutSignature, parseRecipients, replySubject, withSignature } from "@/lib/email/reply-text";
import { replySchema } from "@/lib/schemas";
import { STATS_KEY } from "@/lib/hooks";
import type { EmailDetail } from "@/lib/types";

export type ReplyMode = "reply" | "replyAll";

function initialRecipients(email: EmailDetail, mode: ReplyMode) {
  const me = email.reply.accountEmail.toLowerCase();
  const to = [email.fromAddress.toLowerCase()];
  const cc = mode === "replyAll" ? email.to.map((a) => a.toLowerCase()).filter((a) => a !== me && !to.includes(a)) : [];
  return { to, cc };
}

/**
 * Compositeur de réponse. La signature du compte est préremplie sous le curseur (modifiable, ou supprimable
 * pour ce message seulement) ; la citation du message d'origine est ajoutée par le serveur si la case est cochée.
 */
export function ReplyComposer({ email, mode, onClose }: { email: EmailDetail; mode: ReplyMode; onClose: () => void }) {
  const qc = useQueryClient();
  const initial = initialRecipients(email, mode);
  const [to, setTo] = useState(initial.to.join(", "));
  const [cc, setCc] = useState(initial.cc.join(", "));
  const [showCc, setShowCc] = useState(initial.cc.length > 0);
  const [subject, setSubject] = useState(replySubject(email.subject));
  const [text, setText] = useState(() => withSignature("", email.reply.signature));
  const [includeQuote, setIncludeQuote] = useState(true);
  const [markWaiting, setMarkWaiting] = useState(email.workflow === "NEEDS_ACTION");
  const [busy, setBusy] = useState(false);
  const [error, setErrorState] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<"to" | "cc" | "subject" | "text" | null>(null);
  const setError = (message: string | null, field: "to" | "cc" | "subject" | "text" | null = null) => {
    setErrorState(message);
    setErrorField(field);
  };
  const errorRef = useRef<HTMLParagraphElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLFormElement>(null);

  // Curseur tout en haut, avant la signature ; le compositeur est amené à l'écran.
  useEffect(() => {
    area.current?.focus();
    area.current?.setSelectionRange(0, 0);
    root.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [recipients, setRecipients] = useState<number | null>(null); // confirmation d'un envoi à plus de 3 personnes

  // Fermer avec du texte saisi : on demande confirmation (un tap raté ne doit pas effacer une réponse).
  const close = () => {
    if (busy) return;
    if (!bodyWithoutSignature(text)) return onClose();
    area.current?.focus(); // « Continuer à écrire » rend le focus à l'élément actif avant le dialogue : le texte
    setConfirmDiscard(true);
  };

  // Une erreur de validation amène le focus sur le champ en cause (clavier, lecteur d'écran, mobile).
  useEffect(() => {
    if (!error) return;
    const target = errorField ? root.current?.querySelector<HTMLElement>(`[data-field="${errorField}"]`) : null;
    if (target) target.focus();
    else errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [error, errorField]);

  // Verrou immédiat : deux gestes rapprochés arrivent avant le nouveau rendu, `busy` serait encore faux.
  const sending = useRef(false);

  const send = async (confirmed = false) => {
    if (sending.current) return;
    setError(null);
    if (!bodyWithoutSignature(text)) return setError("Le message est vide : écrivez votre réponse au-dessus de la signature.", "text");
    const parsed = replySchema.safeParse({ to: parseRecipients(to), cc: parseRecipients(cc), subject, text, includeQuote, markWaiting });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const key = issue?.path[0];
      return setError(issue?.message ?? "Formulaire incomplet.", key === "to" || key === "cc" || key === "subject" || key === "text" ? key : null);
    }
    const people = parsed.data.to.length + parsed.data.cc.length;
    if (people > 3 && !confirmed) return setRecipients(people);
    sending.current = true;
    setBusy(true);
    try {
      const res = await api<{ simulated: boolean; savedToSent: boolean }>(`/api/emails/${email.id}/reply`, { method: "POST", body: parsed.data });
      toast.success(res.simulated ? "Réponse simulée (compte de démonstration : rien n'a été envoyé)" : "Réponse envoyée");
      void qc.invalidateQueries({ queryKey: ["emails"] });
      void qc.invalidateQueries({ queryKey: ["email", email.id] });
      void qc.invalidateQueries({ queryKey: STATS_KEY });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      toast.error("L'envoi a échoué : votre texte est conservé, vous pouvez réessayer.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const from = email.reply.senderName ? `${email.reply.senderName} <${email.reply.accountEmail}>` : email.reply.accountEmail;

  // Aucun bouton de soumission dans le formulaire : sinon Entrée (champ, ou case à cocher Base UI qui clique ce bouton)
  // enverrait l'email. On n'envoie que par le bouton « Envoyer » ou Ctrl/Cmd+Entrée depuis un champ ou ce bouton.
  // Les dialogues sont hors du <form> : une touche frappée dedans ne doit jamais atteindre le raccourci d'envoi.
  return (
    <>
      <form
        ref={root}
        data-reply-composer // boutons compris : j, k, Échap… ne doivent pas faire perdre le brouillon
        data-reply-draft={bodyWithoutSignature(text) ? true : undefined} // idem quand le focus a quitté le formulaire
        aria-label="Répondre"
        className="mx-4 mb-6 space-y-3 rounded-xl border border-border-strong bg-card p-4 shadow-md md:mx-6"
        onSubmit={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          const target = e.target as Element;
          const inField = e.currentTarget.contains(target) && target.hasAttribute("data-field");
          if (isSendShortcut(e, inField, confirmDiscard || recipients !== null)) {
            e.preventDefault();
            if (!e.repeat) void send();
          }
        }}
      >
        <header className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">{mode === "replyAll" ? "Répondre à tous" : "Répondre"}</h3>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            depuis {from} ·{" "}
            <Link href="/accounts" className="underline-offset-2 hover:text-foreground hover:underline">
              modifier la signature
            </Link>
          </span>
          <Button type="button" variant="ghost" size="icon-sm" onClick={close} aria-label="Fermer sans envoyer" className="pointer-coarse:size-11">
            <X />
          </Button>
        </header>

        <div className="grid grid-cols-[3.5rem_1fr] items-center gap-x-2 gap-y-2">
          <Label htmlFor="r-to" className="text-xs text-muted-foreground">
            À
          </Label>
          <div className="flex items-center gap-2">
            <Input id="r-to" data-field="to" aria-invalid={errorField === "to" || undefined} aria-describedby={errorField === "to" ? "r-error" : undefined} value={to} onChange={(e) => setTo(e.target.value)} autoComplete="off" spellCheck={false} />
            {!showCc && (
              <Button type="button" variant="ghost" onClick={() => setShowCc(true)} aria-label="Ajouter des destinataires en copie (Cc)">
                Cc
              </Button>
            )}
          </div>
          {showCc && (
            <>
              <Label htmlFor="r-cc" className="text-xs text-muted-foreground">
                Cc
              </Label>
              <Input id="r-cc" data-field="cc" aria-invalid={errorField === "cc" || undefined} aria-describedby={errorField === "cc" ? "r-error" : undefined} value={cc} onChange={(e) => setCc(e.target.value)} autoComplete="off" spellCheck={false} />
            </>
          )}
          <Label htmlFor="r-subject" className="text-xs text-muted-foreground">
            Objet
          </Label>
          <Input id="r-subject" data-field="subject" aria-invalid={errorField === "subject" || undefined} aria-describedby={errorField === "subject" ? "r-error" : undefined} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={300} />
        </div>

        <Textarea
          ref={area}
          data-field="text"
          aria-invalid={errorField === "text" || undefined}
          aria-describedby={errorField === "text" ? "r-error" : undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={9}
          aria-label="Votre message"
          placeholder="Écrivez votre réponse ici…"
          className="min-h-40 font-[inherit] text-[14px] leading-relaxed"
        />

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Label className="pointer-coarse:min-h-11">
            <Checkbox checked={includeQuote} onCheckedChange={setIncludeQuote} />
            Citer le message d&apos;origine
          </Label>
          <Label className="pointer-coarse:min-h-11">
            <Checkbox checked={markWaiting} onCheckedChange={setMarkWaiting} />
            Marquer « En attente » après l&apos;envoi
          </Label>
        </div>

        {error && (
          <div ref={errorRef}>
            <FieldError id="r-error">{error}</FieldError>
          </div>
        )}

        <div className="flex items-center gap-3">
          <Button
            type="button"
            loading={busy}
            onClick={() => void send()}
            onKeyDown={(e) => {
              if (e.repeat) return e.preventDefault(); // touche maintenue : un seul envoi
              // Le navigateur n'active pas un bouton sur Ctrl/Cmd+Entrée : le raccourci annoncé vaut aussi ici.
              if (isSendShortcut(e, true, false)) {
                e.preventDefault();
                void send();
              }
            }}
          >
            <Send data-icon="inline-start" aria-hidden />
            {busy ? "Envoi…" : "Envoyer"}
          </Button>
          <Button type="button" variant="ghost" onClick={close} disabled={busy}>
            Annuler
          </Button>
          <span className="type-caption ml-auto hidden text-muted-foreground pointer-fine:sm:block">
            <Kbd>Ctrl</Kbd> <Kbd>Entrée</Kbd> pour envoyer
          </span>
        </div>
      </form>
      <ConfirmDialog
        destructive
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Abandonner cette réponse ?"
        description="Le texte saisi sera perdu."
        cancelLabel="Continuer à écrire"
        confirmLabel="Abandonner la réponse"
        onConfirm={onClose}
      />
      <ConfirmDialog
        open={recipients !== null}
        onOpenChange={(open) => !open && setRecipients(null)}
        title={`Envoyer cette réponse à ${recipients} personnes ?`}
        description="Vérifiez les destinataires : un email envoyé ne peut pas être repris."
        confirmLabel="Envoyer"
        onConfirm={() => send(true)} // la promesse verrouille le dialogue ; les erreurs s'affichent dans le formulaire
      />
    </>
  );
}
