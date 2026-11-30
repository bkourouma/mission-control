"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Info, ListTodo, Mail as MailIcon, Reply, ReplyAll } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Attachments } from "@/components/email/attachments";
import { CreateTaskDialog } from "@/components/email/create-task-dialog";
import { EmailBody } from "@/components/email/email-body";
import { PriorityBadge } from "@/components/email/priority-badge";
import { QuickActions } from "@/components/email/quick-actions";
import { ReplyComposer, type ReplyMode } from "@/components/email/reply-composer";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { fullDate, initials } from "@/lib/format";
import { useEmailPatch } from "@/lib/hooks";
import type { EmailDetail } from "@/lib/types";

/** Délai avant de marquer « lu » à l'ouverture : évite de marquer un message qu'on ne fait que survoler en naviguant. */
const AUTO_READ_DELAY_MS = 1200;

export function ReadingPane({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data: email, isLoading, error } = useQuery({
    queryKey: ["email", id],
    queryFn: () => api<EmailDetail>(`/api/emails/${id}`),
    enabled: !!id,
  });

  if (!id) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
        <MailIcon className="size-8 opacity-40" aria-hidden />
        <p className="text-sm">Sélectionne un message pour le lire.</p>
        <p className="hidden text-xs lg:block">
          Raccourcis : <kbd className="rounded bg-muted px-1 font-mono">j</kbd>/<kbd className="rounded bg-muted px-1 font-mono">k</kbd> naviguer ·{" "}
          <kbd className="rounded bg-muted px-1 font-mono">r</kbd> répondre · <kbd className="rounded bg-muted px-1 font-mono">u</kbd> lu/non lu ·{" "}
          <kbd className="rounded bg-muted px-1 font-mono">e</kbd> archiver
        </p>
      </div>
    );
  }
  if (isLoading) {
    return (
      <div className="space-y-4 p-6" role="status" aria-busy="true" aria-label="Chargement du message">
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (error || !email) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
        <p role="alert" className="text-sm text-foreground/90">{error?.message ?? "Message introuvable (déjà archivé ?)."}</p>
        <Button variant="outline" size="sm" onClick={onClose} className="pointer-coarse:h-10">
          Retour à la liste
        </Button>
      </div>
    );
  }
  // `key` : changer de message remet à zéro le compositeur, les images autorisées, etc.
  return <EmailView key={email.id} email={email} onClose={onClose} />;
}

function EmailView({ email, onClose }: { email: EmailDetail; onClose: () => void }) {
  const patch = useEmailPatch();
  const mutate = patch.mutate;
  const [composing, setComposing] = useState<ReplyMode | null>(null);
  const [taskOpen, setTaskOpen] = useState(false);

  const unread = !email.isRead;
  // Le marquage automatique ne vaut qu'une fois par ouverture : dès que le message a été lu (par ce minuteur ou à la
  // main), un « Marquer comme non lu » de l'utilisateur doit rester tel quel et non être annulé 1,2 s plus tard.
  const autoReadDone = useRef(false);
  useEffect(() => {
    if (!unread) autoReadDone.current = true;
  }, [unread]);
  useEffect(() => {
    if (!unread || autoReadDone.current) return;
    const t = setTimeout(() => {
      autoReadDone.current = true;
      mutate({ id: email.id, patch: { isRead: true } });
    }, AUTO_READ_DELAY_MS);
    return () => clearTimeout(t);
  }, [unread, email.id, mutate]);

  // Raccourci « r » : répondre.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement;
      if (ev.key !== "r" || ev.metaKey || ev.ctrlKey || ev.altKey || t.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      ev.preventDefault();
      setComposing((m) => m ?? "reply");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sender = email.fromName ?? email.fromAddress;
  const me = email.reply.accountEmail.toLowerCase();
  const hasOthers = email.to.some((a) => a.toLowerCase() !== me);

  return (
    <article className="flex h-full min-h-0 flex-col">
      <header className="space-y-3 border-b border-border p-4 md:p-5">
        <div className="flex items-start gap-2">
          <Button variant="ghost" size="icon-sm" className="-ml-1 pointer-coarse:size-10 lg:hidden" onClick={onClose} aria-label="Retour à la liste">
            <ArrowLeft />
          </Button>
          <h2 className="min-w-0 flex-1 text-lg leading-snug font-semibold text-balance">{email.subject}</h2>
          <PriorityBadge priority={email.priority} showAll className="mt-1" />
        </div>

        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white/95" style={{ backgroundColor: email.accountColor }} aria-hidden>
            {initials(sender)}
          </span>
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium">
              {sender}
              {email.fromName && <span className="ml-1.5 font-normal text-muted-foreground">&lt;{email.fromAddress}&gt;</span>}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              à {email.to.length ? email.to.join(", ") : "—"} · {fullDate(email.receivedAt)}
            </p>
          </div>
          <span className="hidden shrink-0 items-center gap-1.5 rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground sm:flex">
            <span className="size-2 rounded-full" style={{ backgroundColor: email.accountColor }} aria-hidden />
            {email.accountLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setComposing("reply")} className="pointer-coarse:h-10">
            <Reply data-icon="inline-start" /> Répondre
          </Button>
          {hasOthers && (
            <Button size="sm" variant="outline" onClick={() => setComposing("replyAll")} className="pointer-coarse:h-10">
              <ReplyAll data-icon="inline-start" /> <span className="hidden sm:inline">Répondre à tous</span>
              <span className="sm:hidden">Tous</span>
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setTaskOpen(true)} className="pointer-coarse:h-10">
            <ListTodo data-icon="inline-start" /> <span className="hidden sm:inline">Créer une tâche</span>
            <span className="sm:hidden">Tâche</span>
          </Button>
          <QuickActions email={email} onArchived={onClose} className="rounded-lg border border-border bg-muted/40 p-0.5" />
          {email.webUrl && (
            <Button variant="ghost" size="sm" nativeButton={false} className="pointer-coarse:h-10" aria-label="Ouvrir dans Gmail (nouvel onglet)" render={<a href={email.webUrl} target="_blank" rel="noopener noreferrer" />}>
              <ExternalLink data-icon="inline-start" /> <span className="hidden md:inline">Ouvrir dans Gmail</span>
            </Button>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Pourquoi cette priorité ? — transparence de l'analyse */}
        <div className="mx-4 mt-4 rounded-lg border border-border bg-muted/30 p-3 text-xs md:mx-5">
          <p className="flex items-center gap-1.5 font-medium text-foreground/90">
            <Info className="size-3.5 shrink-0 text-primary" aria-hidden /> Résumé : <span className="font-normal text-muted-foreground">{email.summary}</span>
          </p>
          <p className="mt-1.5 text-muted-foreground">
            Score d&apos;urgence <span className="font-semibold tabular-nums text-foreground">{email.urgencyScore}/100</span>
            {email.urgencyReasons.length > 0 && <> — {email.urgencyReasons.join(" · ")}</>}
          </p>
        </div>

        <div className="space-y-5 px-4 py-5 md:px-5">
          <EmailBody html={email.bodyHtml} text={email.bodyText} />
          <Attachments emailId={email.id} items={email.attachments} />
        </div>

        {composing &&
          (email.reply.canReply ? (
            <ReplyComposer email={email} mode={composing} onClose={() => setComposing(null)} />
          ) : (
            <div role="alert" className="mx-4 mb-6 rounded-xl border border-high/40 bg-high/10 p-4 text-sm md:mx-5">
              <p className="font-medium text-high">Impossible de répondre depuis ce compte</p>
              <p className="mt-1 text-foreground/90">{email.reply.blockedReason}</p>
              <div className="mt-3 flex gap-2">
                <Link href="/accounts" className="inline-flex items-center rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background pointer-coarse:min-h-10 pointer-coarse:px-4">
                  Ouvrir les comptes
                </Link>
                <Button size="sm" variant="ghost" onClick={() => setComposing(null)} className="pointer-coarse:h-10">
                  Fermer
                </Button>
              </div>
            </div>
          ))}
      </div>

      {taskOpen && <CreateTaskDialog email={email} open onOpenChange={setTaskOpen} />}
    </article>
  );
}
