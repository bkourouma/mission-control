"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Send, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { elementActions } from "@/components/element-actions";
import { isSendShortcut } from "@/components/email/inbox-filters";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useElementBusy, useMounted } from "@/components/use-element-actions";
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

/** Valide si la règle d'extraction le reprend en entier (casse, points et parenthèses finaux à part) et si c'est un email. */
function isAddress(element: string): boolean {
  const found = parseRecipients(element);
  return found.length === 1 && found[0] === element.toLowerCase().replace(/[.)]+$/, "") && z.email().safeParse(found[0]).success;
}

/**
 * Premier élément de « À » ou « Cc » que `parseRecipients` ignorerait ou déformerait, sinon null. Contrôle de
 * présentation : les adresses envoyées restent celles de `parseRecipients`.
 */
export function invalidRecipient(input: string): string | null {
  let pending: string[] = []; // mots en attente : nom affiché si « <…> » suit, adresses isolées sinon
  const words = () => pending.flatMap((token) => token.split(/[\s,;"]+/)).map((w) => w.replace(/^'+|'+$/g, "")).filter(Boolean);
  const bare = () => words().find((w) => !/^[.)]+$/.test(w) && !isAddress(w)) ?? null;
  // Un nom entre guillemets reste d'un seul tenant (« "Dupont, Jean" ») ; virgule, point-virgule et ligne séparent.
  for (const [token] of input.matchAll(/"[^"]*"|<[^<>]*>|[,;\r\n]|[^\s,;<>"]+|\S/g)) {
    if (/^[,;\r\n]$/.test(token)) {
      const bad = bare();
      if (bad) return bad;
      pending = [];
    } else if (token.length > 1 && token.startsWith("<") && token.endsWith(">")) {
      // Un « @ » dans le nom affiché est une adresse : elle serait envoyée, elle doit donc être valide.
      const inName = words().find((w) => w !== "@" && w.includes("@") && !isAddress(w));
      if (inName) return inName;
      if (!isAddress(token.slice(1, -1).trim())) return [...pending, token].join(" ");
      pending = [];
    } else pending.push(token);
  }
  return bare();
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
  const [errorUnderField, setErrorUnderField] = useState(false); // adresse mal écrite : le message va sous « À » ou « Cc »
  const setError = (message: string | null, field: "to" | "cc" | "subject" | "text" | null = null, underField = false) => {
    setErrorState(message);
    setErrorField(field);
    setErrorUnderField(underField);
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
  // Confirmation d'un envoi à plus de 3 personnes. Le nombre reste affiché pendant l'animation de fermeture.
  const [recipients, setRecipients] = useState({ open: false, people: 0 });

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

  // Verrou par message, immédiat (avant le nouveau rendu) et conservé si le formulaire est fermé puis rouvert.
  const lockKey = `reply:${email.id}`;
  const inFlight = useElementBusy(lockKey);
  const sendPending = busy || inFlight;
  const mounted = useMounted();

  const send = async (confirmed = false) => {
    if (elementActions.isRunning(lockKey)) return;
    setError(null);
    if (!bodyWithoutSignature(text)) return setError("Le message est vide : écrivez votre réponse au-dessus de la signature.", "text");
    for (const [field, value] of [["to", to], ["cc", cc]] as const) {
      const bad = invalidRecipient(value);
      if (bad) return setError(`Cette adresse n'est pas valide : « ${bad} ». Gardez seulement l'adresse, ou mettez le nom entre guillemets.`, field, true);
    }
    const parsed = replySchema.safeParse({ to: parseRecipients(to), cc: parseRecipients(cc), subject, text, includeQuote, markWaiting });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const key = issue?.path[0];
      return setError(issue?.message ?? "Formulaire incomplet.", key === "to" || key === "cc" || key === "subject" || key === "text" ? key : null);
    }
    const people = parsed.data.to.length + parsed.data.cc.length;
    if (people > 3 && !confirmed) return setRecipients({ open: true, people });
    setBusy(true);
    try {
      const res = await elementActions.run(lockKey, () =>
        api<{ simulated: boolean; savedToSent: boolean }>(`/api/emails/${email.id}/reply`, { method: "POST", body: parsed.data }),
      );
      toast.success(res.simulated ? "Réponse simulée (compte de démonstration : rien n'a été envoyé)" : "Réponse envoyée");
      void qc.invalidateQueries({ queryKey: ["emails"] });
      void qc.invalidateQueries({ queryKey: ["email", email.id] });
      void qc.invalidateQueries({ queryKey: STATS_KEY });
      if (mounted.current) onClose(); // réponse tardive : ne rien fermer d'autre
    } catch (err) {
      setError((err as Error).message);
      if (mounted.current) toast.error("L'envoi a échoué : votre texte est conservé, vous pouvez réessayer.");
      else {
        // Formulaire quitté : seule trace que la réponse n'est pas partie, elle reste affichée jusqu'à sa fermeture.
        toast.error(`L'envoi de la réponse « ${parsed.data.subject} » a échoué. Vérifiez les messages envoyés avant de la réécrire.`, {
          duration: Infinity,
          cancel: { label: "Fermer", onClick: () => {} },
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const from = email.reply.senderName ? `${email.reply.senderName} <${email.reply.accountEmail}>` : email.reply.accountEmail;

  // Un destinataire corrigé n'est plus signalé en erreur.
  const editRecipients = (field: "to" | "cc", value: string) => {
    (field === "to" ? setTo : setCc)(value);
    if (errorField === field) setError(null);
  };

  const recipientError = (field: "to" | "cc") =>
    errorUnderField && errorField === field ? (
      <FieldError id="r-error" className="col-start-2 -mt-1 min-w-0 [overflow-wrap:anywhere]">
        {error}
      </FieldError>
    ) : null;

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
          if (isSendShortcut(e, inField, confirmDiscard || recipients.open)) {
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

        <div className="grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
          <Label htmlFor="r-to" className="text-xs text-muted-foreground">
            À
          </Label>
          <div className="flex items-center gap-2">
            <Input id="r-to" data-field="to" aria-invalid={errorField === "to" || undefined} aria-describedby={errorField === "to" ? "r-error" : undefined} value={to} onChange={(e) => editRecipients("to", e.target.value)} autoComplete="off" spellCheck={false} />
            {!showCc && (
              <Button type="button" variant="ghost" onClick={() => setShowCc(true)} aria-label="Ajouter des destinataires en copie (Cc)">
                Cc
              </Button>
            )}
          </div>
          {recipientError("to")}
          {showCc && (
            <>
              <Label htmlFor="r-cc" className="text-xs text-muted-foreground">
                Cc
              </Label>
              <Input id="r-cc" data-field="cc" aria-invalid={errorField === "cc" || undefined} aria-describedby={errorField === "cc" ? "r-error" : undefined} value={cc} onChange={(e) => editRecipients("cc", e.target.value)} autoComplete="off" spellCheck={false} />
              {recipientError("cc")}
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

        {error && !errorUnderField && (
          <div ref={errorRef}>
            <FieldError id="r-error">{error}</FieldError>
          </div>
        )}

        <div className="flex items-center gap-3">
          <Button
            type="button"
            loading={sendPending}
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
            {sendPending ? "Envoi en cours…" : "Envoyer"}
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
        open={recipients.open}
        onOpenChange={(open) => !open && setRecipients((current) => ({ ...current, open: false }))}
        title={`Envoyer cette réponse à ${recipients.people} personnes ?`}
        description="Vérifiez les destinataires : un email envoyé ne peut pas être repris."
        confirmLabel="Envoyer"
        onConfirm={() => send(true)} // la promesse verrouille le dialogue ; les erreurs s'affichent dans le formulaire
      />
    </>
  );
}
