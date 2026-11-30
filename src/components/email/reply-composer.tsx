"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Send, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api-client";
import { bodyWithoutSignature, parseRecipients, replySubject, unparsedRecipients, withSignature } from "@/lib/email/reply-text";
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

  // Fermer avec du texte saisi : on demande confirmation (un tap raté ne doit pas effacer une réponse).
  const close = () => {
    if (busy) return;
    if (bodyWithoutSignature(text) && !window.confirm("Abandonner cette réponse ? Le texte saisi sera perdu.")) return;
    onClose();
  };

  // Une erreur de validation amène le focus sur le champ en cause (clavier, lecteur d'écran, mobile).
  useEffect(() => {
    if (!error) return;
    const target = errorField ? root.current?.querySelector<HTMLElement>(`[data-field="${errorField}"]`) : null;
    if (target) target.focus();
    else errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [error, errorField]);

  const send = async () => {
    if (busy) return; // Ctrl+Entrée répété pendant l'envoi ne doit pas partir deux fois
    setError(null);
    if (!bodyWithoutSignature(text)) return setError("Le message est vide : écris ta réponse au-dessus de la signature.", "text");
    // Une saisie sans adresse serait sinon ignorée en silence (« Indique au moins un destinataire », ou une copie perdue).
    const badTo = unparsedRecipients(to)[0];
    if (badTo) return setError(`Adresse de destinataire invalide : « ${badTo} ».`, "to");
    const badCc = unparsedRecipients(cc)[0];
    if (badCc) return setError(`Adresse en copie invalide : « ${badCc} ».`, "cc");
    const parsed = replySchema.safeParse({ to: parseRecipients(to), cc: parseRecipients(cc), subject, text, includeQuote, markWaiting });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const key = issue?.path[0];
      return setError(issue?.message ?? "Formulaire incomplet.", key === "to" || key === "cc" || key === "subject" || key === "text" ? key : null);
    }
    const people = parsed.data.to.length + parsed.data.cc.length;
    if (people > 3 && !window.confirm(`Envoyer cette réponse à ${people} personnes ?`)) return;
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
      toast.error("L'envoi a échoué : ton texte est conservé, tu peux réessayer.");
    } finally {
      setBusy(false);
    }
  };

  const from = email.reply.senderName ? `${email.reply.senderName} <${email.reply.accountEmail}>` : email.reply.accountEmail;

  return (
    <form
      ref={root}
      aria-label="Répondre"
      className="mx-4 mb-6 space-y-3 rounded-xl border border-primary/30 bg-card p-4 shadow-lg md:mx-5"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          void send();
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
        <Button type="button" variant="ghost" size="icon-sm" onClick={close} aria-label="Fermer sans envoyer" className="pointer-coarse:size-10">
          <X />
        </Button>
      </header>

      <div className="grid grid-cols-[3.5rem_1fr] items-center gap-x-2 gap-y-2">
        <Label htmlFor="r-to" className="text-xs text-muted-foreground">
          À
        </Label>
        <div className="flex items-center gap-2">
          <Input id="r-to" data-field="to" aria-invalid={errorField === "to" || undefined} aria-describedby={errorField === "to" ? "r-error" : undefined} value={to} onChange={(e) => setTo(e.target.value)} autoComplete="off" spellCheck={false} className="pointer-coarse:h-10" />
          {!showCc && (
            <button type="button" onClick={() => setShowCc(true)} aria-label="Ajouter des destinataires en copie (Cc)" className="shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline pointer-coarse:px-3 pointer-coarse:py-2.5">
              Cc
            </button>
          )}
        </div>
        {showCc && (
          <>
            <Label htmlFor="r-cc" className="text-xs text-muted-foreground">
              Cc
            </Label>
            <Input id="r-cc" data-field="cc" aria-invalid={errorField === "cc" || undefined} aria-describedby={errorField === "cc" ? "r-error" : undefined} value={cc} onChange={(e) => setCc(e.target.value)} autoComplete="off" spellCheck={false} className="pointer-coarse:h-10" />
          </>
        )}
        <Label htmlFor="r-subject" className="text-xs text-muted-foreground">
          Objet
        </Label>
        <Input id="r-subject" data-field="subject" aria-invalid={errorField === "subject" || undefined} aria-describedby={errorField === "subject" ? "r-error" : undefined} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={300} className="pointer-coarse:h-10" />
      </div>

      <Textarea
        ref={area}
        data-field="text"
        aria-invalid={errorField === "text" || undefined}
        aria-describedby={errorField === "text" ? "r-error" : undefined}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={9}
        aria-label="Ton message"
        placeholder="Écris ta réponse ici…"
        className="min-h-40 font-[inherit] text-[14px] leading-relaxed"
      />

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
        <label className="flex items-center gap-2 pointer-coarse:py-1.5">
          <input type="checkbox" checked={includeQuote} onChange={(e) => setIncludeQuote(e.target.checked)} className="size-4 accent-[var(--primary)] pointer-coarse:size-5" />
          Citer le message d&apos;origine
        </label>
        <label className="flex items-center gap-2 pointer-coarse:py-1.5">
          <input type="checkbox" checked={markWaiting} onChange={(e) => setMarkWaiting(e.target.checked)} className="size-4 accent-[var(--primary)] pointer-coarse:size-5" />
          Marquer « En attente » après l&apos;envoi
        </label>
      </div>

      {error && (
        <p ref={errorRef} id="r-error" role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25">
          {error}
        </p>
      )}

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy} aria-busy={busy} className="pointer-coarse:h-10">
          {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Send data-icon="inline-start" />}
          {busy ? "Envoi…" : "Envoyer"}
        </Button>
        <Button type="button" variant="ghost" onClick={close} disabled={busy} className="pointer-coarse:h-10">
          Annuler
        </Button>
        <span className="ml-auto hidden text-xs text-muted-foreground sm:block">Ctrl + Entrée pour envoyer</span>
      </div>
    </form>
  );
}
