"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Info, ListTodo, Mail as MailIcon, Reply, ReplyAll } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Attachments } from "@/components/email/attachments";
import { CreateTaskDialog } from "@/components/email/create-task-dialog";
import { EmailBody } from "@/components/email/email-body";
import { shortcutBlocked } from "@/components/email/inbox-filters";
import { ShortcutList } from "@/components/email/keyboard-shortcuts";
import { PriorityBadge } from "@/components/email/priority-badge";
import { QuickActions } from "@/components/email/quick-actions";
import { ReplyComposer, type ReplyMode } from "@/components/email/reply-composer";
import { Alert } from "@/components/ui/alert";
import { Avatar } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { fullDate } from "@/lib/format";
import { useEmailPatch } from "@/lib/hooks";
import type { EmailDetail } from "@/lib/types";

/** Délai avant de marquer « lu » à l'ouverture : évite de marquer un message qu'on ne fait que survoler en naviguant. */
const AUTO_READ_DELAY_MS = 1200;

export function ReadingPane({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data: email, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["email", id],
    queryFn: () => api<EmailDetail>(`/api/emails/${id}`),
    enabled: !!id,
  });

  if (!id) {
    return (
      <div className="flex h-full flex-col items-center justify-center overflow-y-auto p-8">
        <EmptyState icon={<MailIcon />} title="Sélectionnez un message" description="Son contenu s'affichera ici.">
          <ShortcutList className="mt-4 hidden lg:grid" />
        </EmptyState>
      </div>
    );
  }
  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl space-y-5 p-4 md:p-6" role="status" aria-busy="true" aria-label="Chargement du message">
        <Skeleton className="h-6 w-3/4" />
        <div className="flex items-center gap-3">
          <Skeleton className="size-10 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-8 w-28" />
        </div>
        <Skeleton className="h-64 w-full rounded-lg" />
      </div>
    );
  }
  if (error || !email) {
    return (
      <ErrorState
        className="m-4"
        title="Impossible d'ouvrir ce message"
        description={error?.message ?? "Message introuvable (déjà archivé ?)."}
        onRetry={() => void refetch()}
        retrying={isFetching}
        action={
          <Button variant="ghost" onClick={onClose}>
            Retour à la liste
          </Button>
        }
      />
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
  useEffect(() => {
    if (!unread) return;
    const t = setTimeout(() => mutate({ id: email.id, patch: { isRead: true } }), AUTO_READ_DELAY_MS);
    return () => clearTimeout(t);
  }, [unread, email.id, mutate]);

  // Raccourci « r » : répondre.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement;
      if (ev.key !== "r" || ev.metaKey || ev.ctrlKey || ev.altKey || shortcutBlocked(t, document)) return;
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
    <article className="h-full overflow-y-auto">
      {/* Téléphone / tablette : retour toujours à portée de pouce, même en bas d'un long message. */}
      <div className="sticky top-0 z-10 border-b border-border bg-background px-2 py-1 lg:hidden">
        <Button variant="ghost" className="pointer-coarse:h-11" onClick={onClose}>
          <ArrowLeft data-icon="inline-start" aria-hidden /> Retour à la liste
        </Button>
      </div>

      <div className="mx-auto max-w-3xl">
        <header className="space-y-4 p-4 md:p-6">
          <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
            <h2 className="type-section-title min-w-0 flex-1 basis-64 text-balance break-words">{email.subject}</h2>
            <PriorityBadge priority={email.priority} showAll className="mt-0.5" />
          </div>

          <div className="flex items-start gap-3">
            <Avatar name={sender} decorative />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold break-words">
                {sender}
                {email.fromName && <span className="ml-1.5 font-normal break-all text-muted-foreground">&lt;{email.fromAddress}&gt;</span>}
              </p>
              <p className="type-caption break-words text-muted-foreground">à {email.to.length ? email.to.join(", ") : "—"}</p>
              <p className="type-caption flex flex-wrap items-center gap-x-3 text-muted-foreground">
                <time dateTime={email.receivedAt}>{fullDate(email.receivedAt)}</time>
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: email.accountColor }} aria-hidden />
                  <span className="min-w-0 break-all">{email.accountLabel}</span>
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant={composing ? "outline" : "default"} onClick={() => setComposing("reply")} aria-keyshortcuts="r">
              <Reply data-icon="inline-start" aria-hidden /> Répondre
            </Button>
            {hasOthers && (
              <Button variant="outline" onClick={() => setComposing("replyAll")}>
                <ReplyAll data-icon="inline-start" aria-hidden /> Répondre à tous
              </Button>
            )}
            <Button variant="outline" onClick={() => setTaskOpen(true)}>
              <ListTodo data-icon="inline-start" aria-hidden /> Créer une tâche
            </Button>
            <QuickActions email={email} onArchived={onClose} className="rounded-lg border border-border bg-surface-sunken p-0.5" />
            {email.webUrl && (
              <a href={email.webUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "ghost" })}>
                <ExternalLink data-icon="inline-start" aria-hidden /> Ouvrir dans Gmail
                <span className="sr-only"> (nouvel onglet)</span>
              </a>
            )}
          </div>
        </header>

        {/* Pourquoi cette priorité ? — transparence de l'analyse */}
        <div className="mx-4 rounded-lg bg-surface-sunken p-3 md:mx-6">
          <p className="type-body flex gap-2">
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 break-words">
              <span className="font-semibold">Résumé : </span>
              {email.summary}
            </span>
          </p>
          <p className="type-caption mt-1.5 pl-6 text-muted-foreground">
            Score d&apos;urgence <span className="font-semibold tabular-nums text-foreground">{email.urgencyScore}/100</span>
            {email.urgencyReasons.length > 0 && <> — {email.urgencyReasons.join(" · ")}</>}
          </p>
        </div>

        <div className="space-y-5 px-4 py-5 md:px-6">
          <EmailBody html={email.bodyHtml} text={email.bodyText} />
          <Attachments emailId={email.id} items={email.attachments} />
        </div>

        {composing &&
          (email.reply.canReply ? (
            <ReplyComposer email={email} mode={composing} onClose={() => setComposing(null)} />
          ) : (
            <Alert
              variant="warning"
              title="Impossible de répondre depuis ce compte"
              className="mx-4 mb-6 md:mx-6"
              action={
                <>
                  <Link href="/accounts" className={buttonVariants({ size: "sm" })}>
                    Ouvrir les comptes
                  </Link>
                  <Button size="sm" variant="ghost" onClick={() => setComposing(null)}>
                    Fermer
                  </Button>
                </>
              }
            >
              {email.reply.blockedReason}
            </Alert>
          ))}
      </div>

      {taskOpen && <CreateTaskDialog email={email} open onOpenChange={setTaskOpen} />}
    </article>
  );
}
