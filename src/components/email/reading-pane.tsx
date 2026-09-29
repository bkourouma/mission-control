"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Info, Mail as MailIcon, Paperclip } from "lucide-react";
import { Fragment, useEffect } from "react";
import { PriorityBadge } from "@/components/email/priority-badge";
import { QuickActions } from "@/components/email/quick-actions";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { fullDate, initials } from "@/lib/format";
import { useEmailPatch } from "@/lib/hooks";
import type { EmailDetail } from "@/lib/types";

const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g;

/** Texte brut → fragments React avec liens cliquables (http/https uniquement). Rien n'est injecté en HTML. */
function Linkified({ text }: { text: string }) {
  return (
    <>
      {text.split(URL_RE).map((part, i) =>
        i % 2 === 1 ? (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-primary underline underline-offset-2 hover:text-primary/80">
            {part}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** Délai avant de marquer « lu » à l'ouverture : évite de marquer un message qu'on ne fait que survoler en naviguant. */
const AUTO_READ_DELAY_MS = 1200;

export function ReadingPane({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { data: email, isLoading, error } = useQuery({
    queryKey: ["email", id],
    queryFn: () => api<EmailDetail>(`/api/emails/${id}`),
    enabled: !!id,
  });
  const patch = useEmailPatch();
  const mutate = patch.mutate;

  const unreadId = email && !email.isRead ? email.id : null;
  useEffect(() => {
    if (!unreadId) return;
    const t = setTimeout(() => mutate({ id: unreadId, patch: { isRead: true } }), AUTO_READ_DELAY_MS);
    return () => clearTimeout(t);
  }, [unreadId, mutate]);

  if (!id) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
        <MailIcon className="size-8 opacity-40" />
        <p className="text-sm">Sélectionne un message pour le lire.</p>
        <p className="text-xs">
          Raccourcis : <kbd className="rounded bg-muted px-1 font-mono">j</kbd>/<kbd className="rounded bg-muted px-1 font-mono">k</kbd> naviguer ·{" "}
          <kbd className="rounded bg-muted px-1 font-mono">u</kbd> lu/non lu · <kbd className="rounded bg-muted px-1 font-mono">e</kbd> archiver
        </p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="space-y-4 p-6">
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (error || !email) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
        <p className="text-sm">{error?.message ?? "Message introuvable (déjà archivé ?)."}</p>
        <Button variant="outline" size="sm" onClick={onClose}>
          Retour à la liste
        </Button>
      </div>
    );
  }

  const sender = email.fromName ?? email.fromAddress;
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
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white/95"
            style={{ backgroundColor: email.accountColor }}
            aria-hidden
          >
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
            <span className="size-2 rounded-full" style={{ backgroundColor: email.accountColor }} />
            {email.accountLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <QuickActions email={email} onArchived={onClose} className="rounded-lg border border-border bg-muted/40 p-0.5" />
          {email.webUrl && (
            <Button variant="outline" size="sm" nativeButton={false} render={<a href={email.webUrl} target="_blank" rel="noopener noreferrer" />}>
              <ExternalLink data-icon="inline-start" /> Ouvrir dans Gmail
            </Button>
          )}
          {email.hasAttachments && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Paperclip className="size-3.5" /> Pièce jointe (à ouvrir chez le fournisseur)
            </span>
          )}
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Pourquoi cette priorité ? — transparence de l'analyse */}
        <div className="mx-4 mt-4 rounded-lg border border-border bg-muted/30 p-3 text-xs md:mx-5">
          <p className="flex items-center gap-1.5 font-medium text-foreground/90">
            <Info className="size-3.5 text-primary" /> Résumé : <span className="font-normal text-muted-foreground">{email.summary}</span>
          </p>
          <p className="mt-1.5 text-muted-foreground">
            Score d&apos;urgence <span className="font-semibold tabular-nums text-foreground">{email.urgencyScore}/100</span>
            {email.urgencyReasons.length > 0 && <> — {email.urgencyReasons.join(" · ")}</>}
          </p>
        </div>

        <div className="mx-auto max-w-[68ch] px-4 py-5 text-[14px] leading-relaxed break-words whitespace-pre-wrap md:px-5">
          {email.bodyText ? <Linkified text={email.bodyText} /> : <span className="text-muted-foreground italic">Ce message n&apos;a pas de contenu texte.</span>}
        </div>
      </div>
    </article>
  );
}
